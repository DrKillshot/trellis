import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { extractGraph } from "../shared/graph"
import { matchesAny } from "../shared/globs"
import { locate, makeAnchor, parseDiff, snippet, type DiffFile } from "../shared/diffparse"
import type { Decision, ReviewComment, ReviewFile, ReviewView } from "../shared/types"
import type { Hub, SessionState } from "./hub"
import { readJson, writeJson } from "./store"
import { projectDir, sessionDir } from "./paths"

const MAX_PATCH = 400_000

/** Not project source: tool folders, dependencies, build output, lock files, logs. Left out of the agent's changes. */
export const NOT_SOURCE = [".git", ".design", ".idea", ".vscode", ".claude", ".trellis", ".gradle", "**/node_modules/**", "**/dist/**", "**/build/**", "**/target/**", "**/out/**", "**/coverage/**", "**/__pycache__/**", "**/.next/**", "**/*.lock", "**/package-lock.json", "**/bun.lockb", "**/*.log", "**/.DS_Store", "**/*.map", "**/*.min.js"]

async function git(cwd: string, args: string[], env: Record<string, string> = {}): Promise<{ ok: boolean; out: string }> {
  try {
    const p = Bun.spawn(["git", "-c", "core.quotepath=off", ...args], { cwd, stdout: "pipe", stderr: "ignore", env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", ...env } })
    const out = await new Response(p.stdout).text()
    return { ok: (await p.exited) === 0, out }
  } catch {
    return { ok: false, out: "" }
  }
}

/**
 * A tree object for "the working directory right now", untracked files included and ignored ones left out.
 * It uses a throwaway index, so the engineer's own staging area is never touched.
 */
export async function snapshotTree(cwd: string): Promise<string | null> {
  if (!existsSync(cwd)) return null
  const top = await git(cwd, ["rev-parse", "--show-toplevel"])
  if (!top.ok) return null
  const real = await git(cwd, ["rev-parse", "--git-path", "index"])
  const dir = mkdtempSync(join(tmpdir(), "trellis-idx-"))
  const idx = join(dir, "index")
  try {
    const src = join(cwd, real.out.trim())
    if (real.ok && existsSync(src)) copyFileSync(src, idx)
    const env = { GIT_INDEX_FILE: idx }
    if (!(await git(cwd, ["add", "-A", "--", "."], env)).ok) return null
    const t = await git(cwd, ["write-tree"], env)
    return t.ok ? t.out.trim() : null
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export async function changedNames(cwd: string, from: string, to: string): Promise<string[]> {
  const r = await git(cwd, ["diff", "--name-only", "--relative", from, to, "--", "."])
  return r.ok ? r.out.split("\n").filter(Boolean) : []
}

export async function diffFiles(cwd: string, from: string, to: string): Promise<DiffFile[]> {
  const r = await git(cwd, ["diff", "--no-color", "--no-ext-diff", "--relative", "-M", "--unified=3", from, to, "--", "."])
  if (!r.ok) return []
  // Split per file so one huge file cannot flood the browser.
  const parts = r.out.split(/^(?=diff --git )/m).filter(Boolean)
  return parts.flatMap((part) => {
    if (part.length > MAX_PATCH) {
      const f = parseDiff(part.slice(0, part.indexOf("\n@@") > 0 ? part.indexOf("\n@@") : 400))[0]
      return f ? [{ ...f, tooLarge: true, hunks: [], added: 0, removed: 0 }] : []
    }
    return parseDiff(part)
  })
}

interface ReviewState {
  base: string | null
  /** Tree at the moment the last review was sent. */
  lastReview: string | null
  comments: ReviewComment[]
  /** path -> fingerprint of the diff when it was marked viewed. A new edit un-views the file. */
  viewed: Record<string, string>
  /** Files the agent itself changed (Edit/Write, or a command that changed the tree). The rest of the disk is not its work. */
  touched?: string[]
}

const sig = (f: DiffFile) => Bun.hash(JSON.stringify([f.status, f.oldPath, f.hunks])).toString(36)
const cid = () => "c_" + crypto.randomUUID().slice(0, 8)

export class ReviewService {
  constructor(private hub: Hub) {}
  private file = (s: SessionState) => join(sessionDir(s.meta.projectId, s.meta.id), "review.json")
  private cache = new Map<string, ReviewState>()
  private ignoreFile = (s: SessionState) => join(projectDir(s.meta.projectId), "review-ignore.json")
  /** Hide (or show again) a folder or glob for every session of this project. */
  async setIgnored(sessionId: string, pattern: string, on: boolean) {
    const s = await this.hub.load(sessionId)
    const cur = await readJson<string[]>(this.ignoreFile(s), [])
    const next = on ? [...new Set([...cur, pattern])] : cur.filter((x) => x !== pattern)
    await writeJson(this.ignoreFile(s), next)
    this.dirty(s)
  }

  private async state(s: SessionState): Promise<ReviewState> {
    const hit = this.cache.get(s.meta.id)
    if (hit) return hit
    let st = await readJson<ReviewState | null>(this.file(s), null)
    if (!st) {
      // Sessions from before reviews existed: start from now. Anything already on disk is not the agent's.
      st = { base: await snapshotTree(s.projectPath), lastReview: null, comments: [], viewed: {} }
      await writeJson(this.file(s), st)
    }
    this.cache.set(s.meta.id, st)
    return st
  }
  private async save(s: SessionState, st: ReviewState) {
    this.cache.set(s.meta.id, st)
    await writeJson(this.file(s), st)
    this.hub.emit("review", { sessionId: s.meta.id })
  }
  /** Take the baseline: everything the agent changes from here on is up for review. */
  async resetBase(s: SessionState) {
    const st = await this.state(s)
    st.base = await snapshotTree(s.projectPath)
    st.lastReview = null
    st.viewed = {}
    await this.save(s, st)
  }
  async initBase(s: SessionState) {
    await writeJson(this.file(s), { base: await snapshotTree(s.projectPath), lastReview: null, comments: [], viewed: {} } satisfies ReviewState)
  }
  /** Remember files the agent changed. */
  async touch(s: SessionState, files: string[]) {
    if (!files.length) return
    const st = await this.state(s)
    const set = new Set(st.touched ?? [])
    const before = set.size
    for (const f of files) set.add(f.replace(/\\/g, "/").replace(/^\.\//, ""))
    if (set.size === before) return
    st.touched = [...set]
    await this.save(s, st)
  }
  /** Tell open Changes tabs that files may have moved. */
  dirty(s: SessionState) {
    this.hub.emit("review", { sessionId: s.meta.id })
  }
  async pendingCount(s: SessionState) {
    return (await this.state(s)).comments.filter((c) => c.status === "pending").length
  }

  async get(sessionId: string, since: "all" | "review" = "all", scope: "agent" | "all" = "agent"): Promise<ReviewView> {
    const s = await this.hub.load(sessionId)
    const st = await this.state(s)
    const cur = await snapshotTree(s.projectPath)
    const ignored = await readJson<string[]>(this.ignoreFile(s), [])
    const empty: ReviewView = { git: false, since, hasLastReview: !!st.lastReview, files: [], boxes: [], comments: st.comments, pending: 0, ignored, hidden: 0, scope, others: 0 }
    if (!cur) return empty
    const from = since === "review" && st.lastReview ? st.lastReview : st.base
    const every = from ? await diffFiles(s.projectPath, from, cur) : []
    // What the agent edited: recorded as it happens, plus every edit in the transcript (covers sessions from before recording).
    const touched = new Set(st.touched ?? [])
    for (const it of s.transcript) if (it.kind === "tool" && it.file && ["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(it.name) && it.status !== "error") touched.add(it.file)
    const mine = scope === "all" ? every : every.filter((f) => !matchesAny(NOT_SOURCE, f.path) && (touched.has(f.path) || (f.oldPath ? touched.has(f.oldPath) : false)))
    const all = mine.filter((f) => !matchesAny(ignored, f.path))
    const others = every.length - mine.length
    // Comments always follow the whole change, even while the list shows only the latest round.
    const whole = since === "all" || !st.base ? all : await diffFiles(s.projectPath, st.base, cur)
    const nodes = extractGraph(s.elements).nodes
    const files: ReviewFile[] = all.map((f) => ({ ...f, viewed: st.viewed[f.path] === sig(f), nodeIds: nodes.filter((n) => n.paths.length && matchesAny(n.paths, f.path)).map((n) => n.id) }))
    let moved = false
    for (const c of st.comments) {
      const f = whole.find((x) => x.path === c.file)
      const n = locate(f, c.side, c.line, c.anchor)
      const outdated = n === null
      if (n !== null && n !== c.line) {
        c.line = n
        moved = true
      }
      if (!!c.outdated !== outdated) {
        c.outdated = outdated
        moved = true
      }
    }
    if (moved) await writeJson(this.file(s), st)
    return { git: true, since, hasLastReview: !!st.lastReview, files, boxes: nodes.map((n) => ({ id: n.id, label: n.label })), comments: st.comments, pending: st.comments.filter((c) => c.status === "pending").length, ignored, hidden: mine.length - all.length, scope, others }
  }

  async addComment(sessionId: string, p: { file: string; line: number; side: "new" | "old"; text: string; decisionId?: string }) {
    const s = await this.hub.load(sessionId)
    const st = await this.state(s)
    const text = String(p.text ?? "").trim()
    if (!text) throw new Error("Write a comment first")
    const cur = await snapshotTree(s.projectPath)
    const files = st.base && cur ? await diffFiles(s.projectPath, st.base, cur) : []
    const f = files.find((x) => x.path === p.file)
    const anchor = f ? makeAnchor(f, p.side, p.line) : null
    if (!anchor) throw new Error("That line has changed. Refresh and try again.")
    const c: ReviewComment = { id: cid(), file: p.file, line: p.line, side: p.side, anchor, text, status: "pending", decisionId: p.decisionId || undefined, thread: [], createdAt: Date.now() }
    st.comments.push(c)
    await this.save(s, st)
    return c
  }
  async editComment(sessionId: string, id: string, patch: { text?: string; decisionId?: string | null }) {
    const s = await this.hub.load(sessionId)
    const st = await this.state(s)
    const c = st.comments.find((x) => x.id === id)
    if (!c) throw new Error("That comment is gone")
    if (c.status !== "pending") throw new Error("This one was already sent. Reply to it instead.")
    if (typeof patch.text === "string" && patch.text.trim()) c.text = patch.text.trim()
    if (patch.decisionId !== undefined) c.decisionId = patch.decisionId || undefined
    await this.save(s, st)
  }
  async deleteComment(sessionId: string, id: string) {
    const s = await this.hub.load(sessionId)
    const st = await this.state(s)
    st.comments = st.comments.filter((x) => x.id !== id)
    await this.save(s, st)
  }
  /** A follow-up on a thread. It goes out with the next review. */
  async replyComment(sessionId: string, id: string, text: string) {
    const s = await this.hub.load(sessionId)
    const st = await this.state(s)
    const c = st.comments.find((x) => x.id === id)
    if (!c || !text.trim()) throw new Error("Nothing to reply to")
    c.thread.push({ who: "you", text: text.trim(), at: Date.now() })
    c.status = "pending"
    await this.save(s, st)
  }
  async setViewed(sessionId: string, path: string, viewed: boolean) {
    const s = await this.hub.load(sessionId)
    const st = await this.state(s)
    if (!viewed) delete st.viewed[path]
    else {
      const cur = await snapshotTree(s.projectPath)
      const f = st.base && cur ? (await diffFiles(s.projectPath, st.base, cur)).find((x) => x.path === path) : undefined
      if (f) st.viewed[path] = sig(f)
    }
    await this.save(s, st)
  }

  /** The agent answers a comment. */
  async agentReply(s: SessionState, id: string, reply: string, addressed: boolean) {
    const st = await this.state(s)
    const c = st.comments.find((x) => x.id === id)
    if (!c) return false
    c.thread.push({ who: "agent", text: reply, at: Date.now() })
    c.status = addressed ? "addressed" : "replied"
    await this.save(s, st)
    return true
  }

  /** Send every pending comment to the agent as one message. */
  async send(sessionId: string, note?: string): Promise<{ count: number; queued: boolean }> {
    const s = await this.hub.load(sessionId)
    const st = await this.state(s)
    const pending = st.comments.filter((c) => c.status === "pending")
    if (!pending.length) throw new Error("No pending comments")
    const cur = await snapshotTree(s.projectPath)
    const files = st.base && cur ? await diffFiles(s.projectPath, st.base, cur) : []
    const decisions = await this.hub.decisions(s.meta.projectId)
    const text = composeReview(pending, files, decisions, note)
    const now = Date.now()
    for (const c of pending) {
      c.status = "sent"
      c.sentAt = now
    }
    st.lastReview = cur
    await this.save(s, st)
    const n = pending.length
    const queued = s.meta.status === "running"
    await this.hub.sendWhenIdle(sessionId, { text, shown: `Code review: ${n} comment${n === 1 ? "" : "s"}${note?.trim() ? `\n\n${note.trim()}` : ""}`, selection: [] })
    return { count: n, queued }
  }
}

export function composeReview(comments: ReviewComment[], files: DiffFile[], decisions: Decision[], note?: string): string {
  const out: string[] = [
    `Code review from the engineer: ${comments.length} comment${comments.length === 1 ? "" : "s"} on your changes.${note?.trim() ? `\n\n${note.trim()}` : ""}`,
    "",
    "Go through them one by one. Change the code where the comment is right. Then call review_reply for EVERY comment id below: addressed=true with a line on what you changed, or addressed=false with a short reason when you disagree or the comment is a question. Do not edit code outside what the comments ask for.",
    "",
  ]
  comments.forEach((c, i) => {
    const f = files.find((x) => x.path === c.file)
    const snip = f && !c.outdated ? snippet(f, c.side, c.line) : c.anchor.text
    out.push(`### ${i + 1}. [${c.id}] ${c.file}:${c.line}${c.side === "old" ? " (a removed line)" : ""}${c.outdated ? " (the code has changed since)" : ""}`)
    out.push("```", snip, "```")
    out.push(`Comment: ${c.text}`)
    const d = c.decisionId ? decisions.find((x) => x.id === c.decisionId) : undefined
    if (d) out.push(`Related decision ${d.id} "${d.title}": we chose ${d.chosen.key} · ${d.chosen.title}. ${d.why}${d.rules.length ? ` Rules: ${d.rules.join("; ")}` : ""}`)
    if (c.thread.length) out.push("Earlier in this thread:", ...c.thread.map((m) => `- ${m.who === "you" ? "Engineer" : "You"}: ${m.text}`))
    out.push("")
  })
  return out.join("\n")
}
