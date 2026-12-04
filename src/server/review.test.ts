import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fakeRunner } from "./fake"
import { Hub } from "./hub"
import { setHome } from "./paths"
import { addProject } from "./projects"
import { startServer } from "./server"

const port = 3998
let server: ReturnType<typeof startServer>
let hub: Hub
let ws: WebSocket
let seq = 0
let proj = ""
const pending = new Map<number, (m: any) => void>()
const events: any[] = []

function rpc(method: string, params: any = {}): Promise<any> {
  const id = ++seq
  return new Promise((res, rej) => {
    pending.set(id, (m) => (m.error ? rej(new Error(m.error)) : res(m.result)))
    ws.send(JSON.stringify({ id, method, params }))
  })
}
const until = async (cond: () => boolean, ms = 6000) => {
  const t = Date.now()
  while (!cond()) {
    if (Date.now() - t > ms) throw new Error("timeout")
    await Bun.sleep(20)
  }
}
const sh = (cmd: string[]) => Bun.spawnSync(cmd, { cwd: proj, env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } })

beforeAll(async () => {
  const home = mkdtempSync(join(tmpdir(), "trellis-home-"))
  proj = mkdtempSync(join(tmpdir(), "trellis-rproj-"))
  sh(["git", "init", "-q"])
  mkdirSync(join(proj, "src"), { recursive: true })
  writeFileSync(join(proj, "src/app.ts"), "export const app = 1\n")
  sh(["git", "add", "-A"])
  sh(["git", "commit", "-qm", "init"])
  setHome(home)
  process.env.CLAUDE_CONFIG_DIR = join(home, "nope")
  hub = new Hub()
  hub.runner = fakeRunner
  await hub.init()
  ;(globalThis as any).__rproj = (await addProject(proj)).id
  server = startServer({ port, hub })
  ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { origin: `http://127.0.0.1:${port}` } } as any)
  await new Promise((r) => (ws.onopen = r))
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data))
    if (m.id) pending.get(m.id)?.(m)
    else events.push(m)
  }
})
afterAll(() => {
  ws.close()
  server.stop(true)
})

test("review flow: diff, comments, send, reply, drift, viewed", async () => {
  const pid = (globalThis as any).__rproj as string
  const meta = await rpc("sessions.create", { projectId: pid })
  const sid = meta.id

  // Nothing changed yet; the user's own staged index must stay untouched by snapshots.
  writeFileSync(join(proj, "notes.txt"), "mine\n")
  sh(["git", "add", "notes.txt"])
  let v = await rpc("review.get", { sessionId: sid, scope: "all" })
  expect(v.git).toBe(true)
  expect(v.files.map((f: any) => f.path)).toEqual(["notes.txt"]) // new since session start
  v = await rpc("review.get", { sessionId: sid })
  expect([v.files.length, v.others]).toEqual([0, 1]) // not the agent's work

  // Building starts a fresh baseline; the fake agent then writes a file.
  await rpc("build.start", { sessionId: sid })
  await until(() => events.some((e) => e.event === "session.meta" && e.data.status === "done"))
  expect(sh(["git", "diff", "--cached", "--name-only"]).stdout.toString().trim()).toBe("notes.txt")
  v = await rpc("review.get", { sessionId: sid })
  expect(v.files.map((f: any) => [f.path, f.status])).toEqual([["src/worker/retry.ts", "added"]])
  expect(v.files[0].nodeIds).toEqual([])

  const c1 = await rpc("review.add", { sessionId: sid, file: "src/worker/retry.ts", line: 1, side: "new", text: "Make this configurable" })
  const c2 = await rpc("review.add", { sessionId: sid, file: "src/worker/retry.ts", line: 10, side: "new", text: "Swallowing errors here hides bugs" })
  await expect(rpc("review.add", { sessionId: sid, file: "src/worker/retry.ts", line: 99, side: "new", text: "x" })).rejects.toThrow()
  await rpc("review.edit", { sessionId: sid, id: c2.id, text: "Swallowing errors hides bugs (breaks D3)" })
  expect((await rpc("review.get", { sessionId: sid })).pending).toBe(2)

  // The file changes under the comments (the agent keeps working): lines shift down.
  const file = join(proj, "src/worker/retry.ts")
  writeFileSync(file, "// header\n" + readFileSync(file, "utf8"))
  v = await rpc("review.get", { sessionId: sid })
  expect(v.comments.find((c: any) => c.id === c1.id).line).toBe(2)
  expect(v.comments.find((c: any) => c.id === c2.id).line).toBe(11)
  expect(v.comments.every((c: any) => !c.outdated)).toBe(true)

  // Viewed resets when the file changes again.
  await rpc("review.viewed", { sessionId: sid, path: "src/worker/retry.ts", viewed: true })
  expect((await rpc("review.get", { sessionId: sid })).files[0].viewed).toBe(true)
  writeFileSync(file, readFileSync(file, "utf8") + "// more\n")
  expect((await rpc("review.get", { sessionId: sid })).files[0].viewed).toBe(false)

  // Send the batch.
  events.length = 0
  const sent = await rpc("review.send", { sessionId: sid, note: "Mostly fine" })
  expect(sent).toMatchObject({ count: 2 })
  await until(() => events.some((e) => e.event === "session.meta" && e.data.status === "done"))
  const open = await rpc("sessions.open", { sessionId: sid })
  const user = open.transcript.filter((i: any) => i.kind === "user").pop()
  expect(user.text).toContain("Code review: 2 comments")
  expect(user.text).not.toContain("review_reply")
  v = await rpc("review.get", { sessionId: sid })
  const byId = Object.fromEntries(v.comments.map((c: any) => [c.id, c]))
  expect(byId[c1.id].status).toBe("addressed")
  expect(byId[c2.id].status).toBe("replied")
  expect(byId[c2.id].thread[0].who).toBe("agent")
  expect(v.pending).toBe(0)
  expect(v.hasLastReview).toBe(true)

  // Round two: only what changed since the review.
  writeFileSync(join(proj, "src/other.ts"), "export {}\n")
  const r2 = await rpc("review.get", { sessionId: sid, since: "review", scope: "all" })
  expect(r2.files.map((f: any) => f.path)).toEqual(["src/other.ts"])

  // A follow-up goes back to pending; deleting the code makes the comment outdated.
  await rpc("review.reply", { sessionId: sid, id: c1.id, text: "Still not configurable" })
  writeFileSync(file, "export const x = 1\n")
  v = await rpc("review.get", { sessionId: sid })
  const after = v.comments.find((c: any) => c.id === c1.id)
  expect(after.status).toBe("pending")
  expect(after.outdated).toBe(true)
  await rpc("review.delete", { sessionId: sid, id: c1.id })
  expect((await rpc("review.get", { sessionId: sid })).comments.length).toBe(1)
})

test("review is queued while the agent is running", async () => {
  const pid = (globalThis as any).__rproj as string
  const meta = await rpc("sessions.create", { projectId: pid })
  const sid = meta.id
  await rpc("build.start", { sessionId: sid })
  await until(() => events.filter((e) => e.event === "session.meta" && e.data.id === sid && e.data.status === "done").length > 0)
  const v = await rpc("review.get", { sessionId: sid })
  const f = v.files[0]?.path ?? "src/worker/retry.ts"
  await rpc("review.add", { sessionId: sid, file: f, line: 1, side: "new", text: "q" })
  events.length = 0
  void rpc("session.send", { sessionId: sid, text: "another thing", selection: [] })
  await until(() => events.some((e) => e.event === "session.meta" && e.data.id === sid && e.data.status === "running"))
  const r = await rpc("review.send", { sessionId: sid })
  expect(r.queued).toBe(true)
  await until(() => (hub as any).sessions.get(sid).transcript.some((i: any) => i.kind === "tool" && i.label === "Replied to a review comment" && i.status === "done"))
})

test("ignore hides a folder for the project; reset starts from now", async () => {
  const pid = (globalThis as any).__rproj as string
  const meta = await rpc("sessions.create", { projectId: pid })
  const sid = meta.id
  mkdirSync(join(proj, ".tool/x"), { recursive: true })
  writeFileSync(join(proj, ".tool/x/a.json"), "{}\n")
  writeFileSync(join(proj, "keep.ts"), "export {}\n")
  let v = await rpc("review.get", { sessionId: sid, scope: "all" })
  expect(v.files.map((f: any) => f.path).sort()).toEqual([".tool/x/a.json", "keep.ts"])
  await rpc("review.ignore", { sessionId: sid, pattern: ".tool", on: true })
  v = await rpc("review.get", { sessionId: sid, scope: "all" })
  expect(v.files.map((f: any) => f.path)).toEqual(["keep.ts"])
  expect([v.hidden, v.ignored]).toEqual([1, [".tool"]])
  await rpc("review.reset", { sessionId: sid })
  expect((await rpc("review.get", { sessionId: sid, scope: "all" })).files).toEqual([])
  await rpc("review.ignore", { sessionId: sid, pattern: ".tool", on: false })
})

test("agent scope leaves out tool folders and lock files even if touched", async () => {
  const pid = (globalThis as any).__rproj as string
  const sid = (await rpc("sessions.create", { projectId: pid })).id
  mkdirSync(join(proj, ".design"), { recursive: true })
  writeFileSync(join(proj, ".design/o.json"), "{}\n")
  writeFileSync(join(proj, "yarn.lock"), "x\n")
  writeFileSync(join(proj, "src/real.ts"), "export {}\n")
  const s = await hub.load(sid)
  await hub.review.touch(s, [".design/o.json", "yarn.lock", "src/real.ts"])
  const v = await rpc("review.get", { sessionId: sid })
  expect(v.files.map((f: any) => f.path)).toEqual(["src/real.ts"])
})

test("edits already in the transcript count as the agent's (sessions from before recording)", async () => {
  const pid = (globalThis as any).__rproj as string
  const sid = (await rpc("sessions.create", { projectId: pid })).id
  writeFileSync(join(proj, "src/old.ts"), "export {}\n")
  writeFileSync(join(proj, "src/other.ts"), "export {}\n")
  const s = await hub.load(sid)
  await hub.putItem(s, { kind: "tool", id: "t1", at: Date.now(), name: "Edit", label: "Edited src/old.ts", status: "done", canvas: false, file: "src/old.ts" } as any)
  const v = await rpc("review.get", { sessionId: sid })
  expect(v.files.map((f: any) => f.path)).toEqual(["src/old.ts"])
})

test("the branch view shows the whole branch against its base, and comments work there", async () => {
  const dir = mkdtempSync(join(tmpdir(), "rv-branch-"))
  const sh = (c: string) => Bun.spawnSync(["sh", "-c", c], { cwd: dir })
  sh("git init -q -b main && git config user.email t@t && git config user.name t")
  writeFileSync(join(dir, "a.ts"), "export const a = 1\n")
  sh("git add -A && git commit -qm base")
  sh("git checkout -q -b feature/retry")
  writeFileSync(join(dir, "a.ts"), "export const a = 2\nexport const b = 3\n")
  writeFileSync(join(dir, "c.ts"), "export const c = 1\n")
  sh("git add -A && git commit -qm feature") // committed on the branch, before the session baseline
  writeFileSync(join(dir, "c.ts"), "export const c = 9\n") // uncommitted

  const proj = await rpc("projects.add", { path: dir })
  const sid = (await rpc("sessions.create", { projectId: proj.id })).id
  const local = await rpc("review.get", { sessionId: sid })
  expect(local.files.length).toBe(0) // the agent has done nothing yet
  const br = await rpc("review.get", { sessionId: sid, view: "branch" })
  expect(br.branch.name).toBe("feature/retry")
  expect(br.branch.base).toBe("main")
  expect(br.branch.onBase).toBe(false)
  expect(br.files.map((f: any) => f.path).sort()).toEqual(["a.ts", "c.ts"])
  expect(br.branch.branches).toContain("main")

  const f = br.files.find((x: any) => x.path === "c.ts")
  const line = f.hunks[0].lines.find((l: any) => l.kind === "add")
  const c = await rpc("review.add", { sessionId: sid, view: "branch", file: "c.ts", line: line.new, side: "new", text: "why 9?" })
  expect(c.view).toBe("branch")
  expect((await rpc("review.get", { sessionId: sid, view: "branch" })).comments.length).toBe(1)
  expect((await rpc("review.get", { sessionId: sid })).comments.length).toBe(0) // kept out of the local view
  expect((await rpc("review.get", { sessionId: sid })).pendingAll).toBe(1)

  await rpc("review.viewed", { sessionId: sid, view: "branch", path: "a.ts", viewed: true })
  expect((await rpc("review.get", { sessionId: sid, view: "branch" })).files.find((x: any) => x.path === "a.ts").viewed).toBe(true)

  // on the base branch itself only uncommitted work differs
  sh("git stash -q && git checkout -q main && git stash pop -q")
  const onMain = await rpc("review.get", { sessionId: sid, view: "branch" })
  expect(onMain.branch.onBase).toBe(true)
})
