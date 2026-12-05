import { readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import type { GitCommitResult, GitFile, GitPushResult, GitStatus } from "../shared/types"

interface Run {
  ok: boolean
  out: string
  err: string
  timedOut: boolean
}

/** Run git without ever waiting on a person: no prompts, no pager, a hard time limit. */
async function run(cwd: string, args: string[], opts: { input?: string; timeoutMs?: number } = {}): Promise<Run> {
  try {
    const p = Bun.spawn(["git", "-c", "core.quotepath=off", "--no-pager", ...args], {
      cwd,
      stdin: opts.input === undefined ? "ignore" : new Blob([opts.input]),
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true" },
    })
    let timedOut = false
    const timer = opts.timeoutMs ? setTimeout(() => { timedOut = true; p.kill() }, opts.timeoutMs) : undefined
    const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()])
    const code = await p.exited
    if (timer) clearTimeout(timer)
    return { ok: code === 0 && !timedOut, out, err, timedOut }
  } catch (e) {
    return { ok: false, out: "", err: (e as Error).message, timedOut: false }
  }
}

/** Git's own words, minus the noise: hints dropped, the tail kept so a long hook log still shows its failure. */
function say(r: Run, fallback: string): string {
  const text = [r.err, r.out]
    .join("\n")
    .split("\n")
    .filter((l) => l.trim() && !l.startsWith("hint:"))
    .join("\n")
    .trim()
  return text ? (text.length > 1500 ? "…" + text.slice(-1500) : text) : fallback
}

interface Entry extends GitFile {
  orig?: string
}

async function entries(cwd: string): Promise<{ list: Entry[]; prefix: string } | null> {
  const top = await run(cwd, ["rev-parse", "--show-toplevel"])
  if (!top.ok) return null
  const prefix = (await run(cwd, ["rev-parse", "--show-prefix"])).out.trim()
  const st = await run(cwd, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", "."])
  if (!st.ok) return { list: [], prefix }
  const parts = st.out.split("\0")
  const list: Entry[] = []
  for (let i = 0; i < parts.length; i++) {
    const rec = parts[i]
    if (rec.length < 4) continue
    const x = rec[0]
    const y = rec[1]
    let path = rec.slice(3)
    let orig: string | undefined
    if (x === "R" || x === "C" || y === "R" || y === "C") orig = parts[++i]
    const rel = (p: string) => (prefix && p.startsWith(prefix) ? p.slice(prefix.length) : p)
    path = rel(path)
    if (orig !== undefined) orig = rel(orig)
    const conflict = x === "U" || y === "U" || (x === "A" && y === "A") || (x === "D" && y === "D")
    const status: GitFile["status"] = conflict ? "U" : x === "?" ? "?" : x === "R" || y === "R" ? "R" : x === "A" ? "A" : x === "D" || y === "D" ? "D" : "M"
    list.push({ path, status, add: 0, del: 0, staged: x !== " " && x !== "?", ...(orig !== undefined ? { orig } : {}) })
  }
  return { list, prefix }
}

function lineCount(file: string): number {
  try {
    if (statSync(file).size > 512_000) return 0
    const t = readFileSync(file, "utf8")
    if (!t) return 0
    if (t.includes("\0")) return 0
    return t.split("\n").length - (t.endsWith("\n") ? 1 : 0)
  } catch {
    return 0
  }
}

export async function gitStatus(cwd: string): Promise<GitStatus> {
  const none: GitStatus = { git: false, branch: null, upstream: null, remote: null, ahead: 0, behind: 0, onBase: false, files: [], identity: null, merging: false }
  const found = await entries(cwd)
  if (!found) return none
  const head = await run(cwd, ["rev-parse", "--verify", "-q", "HEAD"])
  const branch = (await run(cwd, ["branch", "--show-current"])).out.trim() || null
  const up = await run(cwd, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"])
  const upstream = up.ok ? up.out.trim() : null
  let ahead = 0
  let behind = 0
  if (head.ok) {
    if (upstream) {
      const c = (await run(cwd, ["rev-list", "--left-right", "--count", "@{u}...HEAD"])).out.trim().split(/\s+/).map(Number)
      behind = c[0] || 0
      ahead = c[1] || 0
    } else {
      ahead = Number((await run(cwd, ["rev-list", "--count", "HEAD", "--not", "--remotes"])).out.trim()) || 0
    }
  }
  const remotes = (await run(cwd, ["remote"])).out.split("\n").filter(Boolean)
  const remote = remotes.includes("origin") ? "origin" : (remotes[0] ?? null)
  const def = (await run(cwd, ["symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"])).out.trim().replace(/^[^/]+\//, "")
  const onBase = !!branch && (def ? branch === def : branch === "main" || branch === "master")

  const stat = await run(cwd, head.ok ? ["diff", "--numstat", "--relative", "--no-renames", "HEAD", "--", "."] : ["diff", "--numstat", "--relative", "--no-renames", "--cached", "--", "."])
  const counts = new Map<string, [number, number]>()
  for (const line of stat.out.split("\n")) {
    const m = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line)
    if (m) counts.set(m[3], [m[1] === "-" ? 0 : Number(m[1]), m[2] === "-" ? 0 : Number(m[2])])
  }
  const files: GitFile[] = found.list.map(({ orig: _o, ...f }) => {
    if (f.status === "?") return { ...f, status: "A", add: lineCount(join(cwd, f.path)), del: 0 }
    const c = counts.get(f.path)
    return c ? { ...f, add: c[0], del: c[1] } : f
  })
  files.sort((a, b) => a.path.localeCompare(b.path))

  const name = (await run(cwd, ["config", "user.name"])).out.trim()
  const email = (await run(cwd, ["config", "user.email"])).out.trim()
  const merging = (await run(cwd, ["rev-parse", "-q", "--verify", "MERGE_HEAD"])).ok
  const info: GitStatus = { git: true, branch, upstream, remote, ahead, behind, onBase, files, identity: name && email ? { name, email } : null, merging }
  if (!branch && head.ok) info.detached = (await run(cwd, ["rev-parse", "--short", "HEAD"])).out.trim()
  return info
}

/** Commit exactly the chosen files. Anything else the engineer staged stays staged and out of this commit. */
export async function gitCommit(cwd: string, message: string, paths: string[]): Promise<GitCommitResult> {
  const msg = message.trim()
  if (!msg) return { ok: false, error: "Enter a commit message" }
  if (!paths.length) return { ok: false, error: "Select at least one file" }
  const found = await entries(cwd)
  if (!found) return { ok: false, error: "This folder is not a git repository." }
  // Only what git itself reports as changed. A stale list or a crafted path cannot reach anything else.
  const byPath = new Map(found.list.map((e) => [e.path, e]))
  const chosen: Entry[] = []
  for (const p of new Set(paths)) {
    const e = byPath.get(p)
    if (!e) return { ok: false, error: `${p} has no changes any more. Refresh and try again.` }
    if (e.status === "U") return { ok: false, error: `${p} has merge conflicts. Resolve them first.` }
    chosen.push(e)
  }
  const name = (await run(cwd, ["config", "user.name"])).out.trim()
  const email = (await run(cwd, ["config", "user.email"])).out.trim()
  if (!name || !email) return { ok: false, error: 'Git does not know who you are. Run: git config --global user.name "Your Name" and git config --global user.email "you@example.com"' }

  // A rename git already knows about is staged on both sides, so only the new name needs adding; the old one still has to ride along in the commit.
  const adds = [...new Set(chosen.map((e) => e.path))]
  const targets = [...new Set(chosen.flatMap((e) => (e.orig ? [e.path, e.orig] : [e.path])))]
  const add = await run(cwd, ["--literal-pathspecs", "add", "-A", "--", ...adds])
  if (!add.ok) return { ok: false, error: say(add, "Could not stage the selected files.") }
  const head = await run(cwd, ["rev-parse", "--verify", "-q", "HEAD"])
  // --only leaves the rest of the index alone. With no commits yet, git has no HEAD to take "the rest" from, so a plain commit it is.
  const args = ["--literal-pathspecs", "commit", "-F", "-", ...(head.ok ? ["--only", "--", ...targets] : [])]
  const c = await run(cwd, args, { input: msg + "\n", timeoutMs: 120_000 })
  if (!c.ok) return { ok: false, error: c.timedOut ? "The commit hooks took more than two minutes." : say(c, "Git refused the commit.") }
  const hash = (await run(cwd, ["rev-parse", "--short", "HEAD"])).out.trim()
  return { ok: true, commit: hash, files: chosen.length }
}

/** Push the current branch. Never forced: a rejected push is reported, not overridden. */
export async function gitPush(cwd: string): Promise<GitPushResult> {
  const s = await gitStatus(cwd)
  if (!s.git) return { ok: false, error: "This folder is not a git repository." }
  if (!s.branch) return { ok: false, error: "You are on a detached HEAD. Create a branch first, then push." }
  if (!s.remote) return { ok: false, error: "No remote is set up. Add one with: git remote add origin <url>" }
  const args = s.upstream ? ["push"] : ["push", "-u", s.remote, s.branch]
  const r = await run(cwd, args, { timeoutMs: 90_000 })
  if (r.ok) {
    const up = (await run(cwd, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"])).out.trim()
    return { ok: true, upstream: up || `${s.remote}/${s.branch}` }
  }
  if (r.timedOut) return { ok: false, error: "The push timed out after 90 seconds. Git may be waiting for credentials: try git push once in a terminal." }
  const text = say(r, "Git could not push.")
  const rejected = /\[rejected\]|non-fast-forward|fetch first|failed to push some refs/.test(r.err + r.out)
  return { ok: false, rejected, error: rejected ? `Push rejected: ${s.upstream ?? s.remote + "/" + s.branch} has commits you do not have. Pull and rebase, then push again. Trellis never force-pushes.` : text }
}
