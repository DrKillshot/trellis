import { existsSync } from "node:fs"
import { readdir } from "node:fs/promises"
import { join } from "node:path"
import { extractGraph } from "../shared/graph"
import { buildSummaryParts, decisionsMarkdown, summaryMarkdown } from "../shared/summary"
import type { ChangeReport, Decision, El, RecordFields, SessionMeta, SessionMode, SessionSummary, Settings, TranscriptItem } from "../shared/types"
import { mergeElements } from "../shared/merge"
import { Scene } from "./canvas"
import { changedSince, mapToNodes, snapshot } from "./changes"
import { projectDir, sessionDir, trellisHome } from "./paths"
import { ReviewService } from "./review"
import { getProject, listProjects, touchProject } from "./projects"
import { KeyedQueue, appendLine, readJson, readLines, removeDir, writeJson, writeText } from "./store"

export type Emit = (event: string, data: unknown) => void

export interface SessionState {
  meta: SessionMeta
  projectPath: string
  transcript: TranscriptItem[]
  elements: El[]
  selection: string[]
  abort?: AbortController
  permissionWaiters: Map<string, (allow: boolean) => void>
  /** A message waiting for the agent to finish its current run. */
  queued?: SendInput
}

export interface SendInput {
  text: string
  /** What the chat shows when it differs from what the agent is told. */
  shown?: string
  selection: string[]
  imageBase64?: string
}
export type Runner = (hub: Hub, s: SessionState, input: SendInput) => Promise<void>

const uid = () => crypto.randomUUID()

export class Hub {
  emit: Emit = () => {}
  runner: Runner = async () => {}
  private sessions = new Map<string, SessionState>()
  private index = new Map<string, string>() // sessionId -> projectId
  private queue = new KeyedQueue()
  private saveTimers = new Map<string, Timer>()
  private bridgeWaiters = new Map<string, (png: string | null) => void>()
  hasClients = () => true
  review = new ReviewService(this)

  // ---------- storage ----------
  async init() {
    const root = join(trellisHome(), "projects")
    if (!existsSync(root)) return
    for (const pid of await readdir(root).catch(() => [] as string[])) {
      const dir = join(root, pid, "sessions")
      for (const sid of await readdir(dir).catch(() => [] as string[])) this.index.set(sid, pid)
    }
    // A crash can leave sessions marked running. They are not.
    for (const [sid, pid] of this.index) {
      const meta = await readJson<SessionMeta | null>(join(sessionDir(pid, sid), "meta.json"), null)
      if (meta && (meta.status === "running" || meta.status === "waiting")) {
        meta.status = "idle"
        await writeJson(join(sessionDir(pid, sid), "meta.json"), meta)
      }
    }
  }

  private file(s: { meta: SessionMeta }, name: string) {
    return join(sessionDir(s.meta.projectId, s.meta.id), name)
  }

  async listSessions(projectId: string): Promise<SessionMeta[]> {
    const dir = join(projectDir(projectId), "sessions")
    const out: SessionMeta[] = []
    const project = await getProject(projectId)
    for (const sid of await readdir(dir).catch(() => [] as string[])) {
      const live = this.sessions.get(sid)
      const meta = live?.meta ?? (await readJson<SessionMeta | null>(join(dir, sid, "meta.json"), null))
      if (!meta) continue
      const copy = { ...meta }
      if (project && meta.lastCheck) copy.changedFiles = (await changedSince(project.path, meta.lastCheck)).length
      out.push(copy)
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async createSession(projectId: string, opts: { title?: string; mode?: SessionMode; model?: string } = {}): Promise<SessionMeta> {
    const project = await getProject(projectId)
    if (!project) throw new Error("Unknown project")
    const settings = await this.settings()
    const now = Date.now()
    const meta: SessionMeta = {
      id: uid(),
      projectId,
      title: opts.title?.trim() || "New design session",
      status: "idle",
      mode: opts.mode ?? "design",
      model: opts.model ?? settings.model,
      createdAt: now,
      updatedAt: now,
      started: false,
      wrapped: false,
      decisionCount: 0,
      lastCheck: await snapshot(project.path),
    }
    const s: SessionState = { meta, projectPath: project.path, transcript: [], elements: [], selection: [], permissionWaiters: new Map() }
    this.sessions.set(meta.id, s)
    this.index.set(meta.id, projectId)
    await this.saveMeta(s)
    await this.saveScene(s)
    await this.review.initBase(s).catch(() => {})
    await touchProject(projectId)
    this.emit("session.meta", meta)
    return meta
  }

  async load(sessionId: string): Promise<SessionState> {
    const cached = this.sessions.get(sessionId)
    if (cached) return cached
    const pid = this.index.get(sessionId)
    if (!pid) throw new Error("Unknown session")
    const dir = sessionDir(pid, sessionId)
    const meta = await readJson<SessionMeta | null>(join(dir, "meta.json"), null)
    if (!meta) throw new Error("Session data is missing")
    const project = await getProject(pid)
    const lines = await readLines<TranscriptItem>(join(dir, "transcript.jsonl"))
    const order: string[] = []
    const byId = new Map<string, TranscriptItem>()
    for (const it of lines) {
      if (!byId.has(it.id)) order.push(it.id)
      byId.set(it.id, it)
    }
    const scene = await readJson<{ elements: El[] }>(join(dir, "scene.json"), { elements: [] })
    const s: SessionState = {
      meta,
      projectPath: project?.path ?? process.cwd(),
      transcript: order.map((id) => byId.get(id)!),
      elements: scene.elements,
      selection: [],
      permissionWaiters: new Map(),
    }
    this.sessions.set(sessionId, s)
    return s
  }

  async deleteSession(sessionId: string) {
    const s = await this.load(sessionId)
    s.abort?.abort()
    this.sessions.delete(sessionId)
    this.index.delete(sessionId)
    await removeDir(sessionDir(s.meta.projectId, sessionId))
    this.emit("session.deleted", { id: sessionId, projectId: s.meta.projectId })
  }

  async patchMeta(s: SessionState, patch: Partial<SessionMeta>) {
    Object.assign(s.meta, patch, { updatedAt: Date.now() })
    await this.saveMeta(s)
    this.emit("session.meta", s.meta)
  }
  private saveMeta(s: SessionState) {
    return this.queue.run(s.meta.id + ":meta", () => writeJson(this.file(s, "meta.json"), s.meta))
  }

  // ---------- transcript ----------
  async putItem(s: SessionState, item: TranscriptItem) {
    const i = s.transcript.findIndex((x) => x.id === item.id)
    if (i >= 0) s.transcript[i] = item
    else s.transcript.push(item)
    s.meta.updatedAt = Date.now()
    this.emit("item", { sessionId: s.meta.id, item })
    await this.queue.run(s.meta.id + ":t", () => appendLine(this.file(s, "transcript.jsonl"), item))
  }
  async patchItem<K extends TranscriptItem["kind"]>(s: SessionState, id: string, patch: Partial<Extract<TranscriptItem, { kind: K }>>) {
    const cur = s.transcript.find((x) => x.id === id)
    if (!cur) return
    await this.putItem(s, { ...cur, ...patch } as TranscriptItem)
  }
  note(s: SessionState, text: string, tone: "info" | "warn" | "success" = "info") {
    return this.putItem(s, { kind: "note", id: uid(), at: Date.now(), text, tone })
  }

  // ---------- scene ----------
  scene(s: SessionState): Scene {
    return new Scene(s.elements)
  }
  /** Commit what a Scene changed: persist and tell the clients. */
  async commit(s: SessionState, sc: Scene) {
    if (!sc.changed.size) return
    s.elements = sc.els
    this.emit("scene", { sessionId: s.meta.id, elements: [...sc.changed.values()] })
    this.scheduleSave(s)
  }
  /** The browser edited the canvas. */
  async clientScene(sessionId: string, incoming: El[]) {
    const s = await this.load(sessionId)
    const { merged, changed } = mergeElements(s.elements, incoming)
    if (!changed.length) return
    s.elements = merged
    this.scheduleSave(s)
  }
  private scheduleSave(s: SessionState) {
    clearTimeout(this.saveTimers.get(s.meta.id))
    this.saveTimers.set(
      s.meta.id,
      setTimeout(() => void this.saveScene(s), 400),
    )
  }
  async flush() {
    for (const [id, t] of this.saveTimers) {
      clearTimeout(t)
      const s = this.sessions.get(id)
      if (s) await this.saveScene(s)
    }
    this.saveTimers.clear()
  }
  private saveScene(s: SessionState) {
    return this.queue.run(s.meta.id + ":scene", () => writeJson(this.file(s, "scene.json"), { elements: s.elements }))
  }

  // ---------- bridge: ask the browser for a screenshot ----------
  screenshot(sessionId: string, selection: string[]): Promise<string | null> {
    if (!this.hasClients()) return Promise.resolve(null)
    const reqId = uid()
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.bridgeWaiters.delete(reqId)
        resolve(null)
      }, 8000)
      this.bridgeWaiters.set(reqId, (png) => {
        clearTimeout(timer)
        resolve(png)
      })
      this.emit("bridge.request", { reqId, sessionId, kind: "screenshot", selection })
    })
  }
  bridgeRespond(reqId: string, png: string | null) {
    this.bridgeWaiters.get(reqId)?.(png)
    this.bridgeWaiters.delete(reqId)
  }

  // ---------- running the agent ----------
  async send(sessionId: string, input: SendInput) {
    const s = await this.load(sessionId)
    if (s.meta.status === "running") throw new Error("The agent is still working. Stop it first or wait.")
    s.selection = input.selection
    const text = input.text.trim()
    if (!text && !input.selection.length) return
    const shown = (input.shown ?? text).trim()
    await this.putItem(s, {
      kind: "user",
      id: uid(),
      at: Date.now(),
      text: shown,
      selection: input.selection.length ? input.selection : undefined,
      hasImage: !!input.imageBase64,
    })
    const title = s.meta.started ? s.meta.title : shown.split("\n")[0]!.slice(0, 56) || s.meta.title
    await this.patchMeta(s, { status: "running", title })
    s.abort = new AbortController()
    try {
      await this.runner(this, s, input)
      await this.settle(s, "done")
    } catch (err) {
      if (s.abort.signal.aborted) await this.note(s, "Stopped.")
      else await this.note(s, `The agent stopped: ${(err as Error).message}`, "warn")
      await this.settle(s, s.abort.signal.aborted ? "idle" : "failed")
    } finally {
      s.abort = undefined
      this.emit("activity", { sessionId, nodeIds: [], files: [], warnings: [] })
      this.review.dirty(s)
    }
    const next = s.queued
    s.queued = undefined
    if (next) void this.send(sessionId, next).catch((err: Error) => this.emit("error", { sessionId, message: err.message }))
  }
  /** Send now, or as soon as the agent is done with what it is doing. */
  async sendWhenIdle(sessionId: string, input: SendInput) {
    const s = await this.load(sessionId)
    if (s.meta.status !== "running") return this.send(sessionId, input)
    s.queued = s.queued ? { ...input, text: s.queued.text + "\n\n" + input.text, shown: (s.queued.shown ?? s.queued.text) + "\n\n" + (input.shown ?? input.text) } : input
    await this.note(s, "Your review is queued. The agent will get it as soon as it finishes what it is doing.")
  }
  /** Adds one run's cost and tokens to the session's running total. */
  async addUsage(s: SessionState, r: { costUsd?: number; usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }; turns?: number; ms?: number }) {
    const u = s.meta.usage ?? { costUsd: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, turns: 0, runs: 0, seconds: 0 }
    await this.patchMeta(s, {
      usage: {
        costUsd: u.costUsd + (r.costUsd ?? 0),
        input: u.input + (r.usage?.input_tokens ?? 0),
        output: u.output + (r.usage?.output_tokens ?? 0),
        cacheRead: u.cacheRead + (r.usage?.cache_read_input_tokens ?? 0),
        cacheWrite: u.cacheWrite + (r.usage?.cache_creation_input_tokens ?? 0),
        turns: u.turns + (r.turns ?? 0),
        runs: u.runs + 1,
        seconds: u.seconds + Math.round((r.ms ?? 0) / 1000),
      },
    })
  }

  /** Commands Trellis answers itself, without sending anything to the agent. */
  async command(sessionId: string, name: string) {
    const s = await this.load(sessionId)
    if (name === "clear") {
      if (s.meta.status === "running") throw new Error("The agent is still working. Stop it first.")
      await this.patchMeta(s, { agentId: uid(), fresh: true })
      await this.note(s, "Context cleared")
    } else throw new Error(`Unknown command /${name}`)
  }
  private async settle(s: SessionState, status: SessionMeta["status"]) {
    const open = s.transcript.some((i) => (i.kind === "decision" && i.status === "open") || (i.kind === "permission" && i.status === "pending"))
    const lastCheck = await snapshot(s.projectPath)
    await this.patchMeta(s, { status: open && status === "done" ? "waiting" : status, started: s.meta.started || status !== "failed", ...(status !== "failed" && s.meta.fresh ? { fresh: false } : {}), lastCheck: s.meta.mode === "build" ? lastCheck : s.meta.lastCheck })
  }
  stop(sessionId: string) {
    const s = this.sessions.get(sessionId)
    s?.abort?.abort()
    if (s) for (const w of s.permissionWaiters.values()) w(false)
  }
  async respondPermission(sessionId: string, requestId: string, allow: boolean) {
    const s = await this.load(sessionId)
    const waiter = s.permissionWaiters.get(requestId)
    s.permissionWaiters.delete(requestId)
    const item = s.transcript.find((i) => i.kind === "permission" && i.requestId === requestId)
    if (item) await this.patchItem(s, item.id, { status: allow ? "allowed" : "denied" } as never)
    waiter?.(allow)
  }

  // ---------- decisions ----------
  private decisionsFile = (pid: string) => join(projectDir(pid), "decisions.json")
  async decisions(projectId: string): Promise<Decision[]> {
    return readJson<Decision[]>(this.decisionsFile(projectId), [])
  }
  async saveDecisions(projectId: string, list: Decision[]) {
    await writeJson(this.decisionsFile(projectId), list)
    const project = await getProject(projectId)
    await writeText(join(projectDir(projectId), "decisions.md"), decisionsMarkdown(project?.name ?? projectId, list))
    this.emit("decisions", { projectId })
  }
  async chooseOption(sessionId: string, itemId: string, key: string) {
    const s = await this.load(sessionId)
    const item = s.transcript.find((i) => i.id === itemId)
    if (!item || item.kind !== "decision") throw new Error("That decision is gone")
    if (item.status === "chosen") return
    const opt = item.options.find((o) => o.key === key)
    if (!opt) throw new Error("Unknown option")
    await this.putItem(s, { ...item, status: "chosen", chosenKey: key })
    await this.send(sessionId, {
      text: `I choose option ${key} (${opt.title}). Finish the decision: call record_decision with decision_id "${itemId}", then carry on from there.`,
      shown: `Chose ${key} · ${opt.title}`,
      selection: [],
    })
  }
  async saveRecord(sessionId: string, itemId: string, fields: RecordFields, title?: string): Promise<Decision> {
    const s = await this.load(sessionId)
    const item = s.transcript.find((i) => i.id === itemId)
    if (!item || item.kind !== "record") throw new Error("That record is gone")
    const list = await this.decisions(s.meta.projectId)
    if (item.savedId) {
      const i = list.findIndex((d) => d.id === item.savedId)
      if (i >= 0) {
        list[i] = { ...list[i]!, ...fields, title: title ?? list[i]!.title }
        await this.saveDecisions(s.meta.projectId, list)
        await this.putItem(s, { ...item, fields, title: title ?? item.title, status: "saved" })
        return list[i]!
      }
    }
    const seq = Math.max(0, ...list.map((d) => d.seq)) + 1
    const dec: Decision = {
      id: `D${seq}`,
      seq,
      title: title ?? item.title,
      question: (s.transcript.find((i) => i.kind === "decision" && i.id === item.decisionKey) as { question?: string } | undefined)?.question ?? "",
      chosen: item.chosen,
      ...fields,
      sessionId,
      createdAt: Date.now(),
    }
    list.push(dec)
    await this.saveDecisions(s.meta.projectId, list)
    await this.putItem(s, { ...item, fields, title: dec.title, status: "saved", savedId: dec.id })
    await this.patchMeta(s, { decisionCount: s.meta.decisionCount + 1 })
    return dec
  }
  async updateDecision(projectId: string, id: string, patch: Partial<Decision>) {
    const list = await this.decisions(projectId)
    const i = list.findIndex((d) => d.id === id)
    if (i < 0) throw new Error("Unknown decision")
    list[i] = { ...list[i]!, ...patch, id: list[i]!.id, seq: list[i]!.seq }
    await this.saveDecisions(projectId, list)
  }
  async restoreOption(sessionId: string, itemId: string, key: string) {
    const s = await this.load(sessionId)
    const snap = await readJson<El[] | null>(this.file(s, `options/${itemId}-${key}.json`), null)
    if (!snap) throw new Error("No saved copy of that option")
    const sc = this.scene(s)
    sc.restoreOption(itemId, key, snap)
    await this.commit(s, sc)
  }
  async saveOptionSnapshot(s: SessionState, itemId: string, key: string, elements: El[]) {
    await writeJson(this.file(s, `options/${itemId}-${key}.json`), elements)
  }

  // ---------- summary / wrap-up ----------
  async setSummary(s: SessionState, patch: Partial<SessionSummary>) {
    const cur = s.meta.summary ?? { context: "", rules: [], openQuestions: [], updatedAt: 0 }
    await this.patchMeta(s, { summary: { ...cur, ...patch, updatedAt: Date.now() } })
  }
  async wrapup(sessionId: string) {
    const s = await this.load(sessionId)
    const all = await this.decisions(s.meta.projectId)
    const decisions = all.filter((d) => d.sessionId === sessionId)
    const parts = buildSummaryParts({
      title: s.meta.title,
      date: new Date(s.meta.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }),
      summary: s.meta.summary,
      elements: s.elements,
      decisions,
    })
    const markdown = summaryMarkdown(parts)
    await writeText(this.file(s, "summary.md"), markdown)
    return { parts, markdown, nodes: extractGraph(s.elements).nodes.length }
  }

  // ---------- code changes ----------
  async checkChanges(sessionId: string): Promise<ChangeReport> {
    const s = await this.load(sessionId)
    const files = await changedSince(s.projectPath, s.meta.lastCheck)
    return mapToNodes(files, extractGraph(s.elements))
  }
  async markChecked(s: SessionState) {
    await this.patchMeta(s, { lastCheck: await snapshot(s.projectPath), changedFiles: 0 })
  }
  async lookAgain(sessionId: string) {
    const s = await this.load(sessionId)
    const report = await this.checkChanges(sessionId)
    if (!report.total) return report
    const lines = report.byNode.map((n) => `- "${n.label}": ${n.files.slice(0, 8).join(", ")}`)
    const rest = report.files.length - report.byNode.reduce((a, n) => a + n.files.length, 0)
    await this.markChecked(s)
    await this.send(sessionId, {
      shown: `Look again: ${report.total} file${report.total === 1 ? "" : "s"} changed`,
      text: `The code changed since you last looked (${report.total} file${report.total === 1 ? "" : "s"}). Look at the changes with git and tell me whether the diagram still matches.\n${lines.join("\n")}${rest > 0 ? `\n- ${rest} other file(s) not linked to a box` : ""}`,
      selection: [],
    })
    return report
  }

  // ---------- settings ----------
  async settings(): Promise<Settings> {
    return { model: "default", ...(await readJson<Partial<Settings>>(join(trellisHome(), "settings.json"), {})) }
  }
  async setSettings(patch: Partial<Settings>) {
    const next = { ...(await this.settings()), ...patch }
    await writeJson(join(trellisHome(), "settings.json"), next)
    return next
  }

  async projects() {
    return listProjects()
  }
}
