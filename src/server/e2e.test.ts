import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fakeRunner } from "./fake"
import { Hub } from "./hub"
import { setHome } from "./paths"
import { addProject } from "./projects"
import { startServer } from "./server"

let server: ReturnType<typeof startServer>
let hub: Hub
let ws: WebSocket
let seq = 0
const pending = new Map<number, (m: any) => void>()
const events: any[] = []
const port = 3999

function rpc(method: string, params: any = {}): Promise<any> {
  const id = ++seq
  return new Promise((res, rej) => {
    pending.set(id, (m) => (m.error ? rej(new Error(m.error)) : res(m.result)))
    ws.send(JSON.stringify({ id, method, params }))
  })
}
const until = async (cond: () => boolean, ms = 5000) => {
  const t = Date.now()
  while (!cond()) {
    if (Date.now() - t > ms) throw new Error("timeout")
    await Bun.sleep(20)
  }
}

beforeAll(async () => {
  const home = mkdtempSync(join(tmpdir(), "trellis-home-"))
  const proj = mkdtempSync(join(tmpdir(), "trellis-proj-"))
  setHome(home)
  process.env.CLAUDE_CONFIG_DIR = join(home, "nope")
  hub = new Hub()
  hub.runner = fakeRunner
  await hub.init()
  ;(globalThis as any).__proj = (await addProject(proj)).id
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

test("rejects foreign origins", async () => {
  const r = await fetch(`http://127.0.0.1:${port}/ws`, { headers: { origin: "https://evil.example", upgrade: "websocket", connection: "Upgrade", "sec-websocket-key": "x", "sec-websocket-version": "13" } })
  expect(r.status).toBe(403)
})

test("full design loop with the fake agent", async () => {
  const pid = (globalThis as any).__proj as string
  const meta = await rpc("sessions.create", { projectId: pid })
  await rpc("session.send", { sessionId: meta.id, text: "Let's design an order pipeline", selection: [] })
  await until(() => events.some((e) => e.event === "session.meta" && e.data.status === "done"))
  let open = await rpc("sessions.open", { sessionId: meta.id })
  expect(open.elements.filter((e: any) => e.type === "arrow").length).toBe(4)
  expect(open.meta.title).toContain("order pipeline")

  events.length = 0
  await rpc("session.send", { sessionId: meta.id, text: "what if a job keeps failing?", selection: [] })
  await until(() => events.some((e) => e.event === "session.meta" && e.data.status === "waiting"))
  open = await rpc("sessions.open", { sessionId: meta.id })
  const decision = open.transcript.find((i: any) => i.kind === "decision")
  expect(decision.options.length).toBe(2)
  expect(open.elements.filter((e: any) => e.type === "frame" && !e.isDeleted).length).toBe(2)

  events.length = 0
  await rpc("decision.choose", { sessionId: meta.id, itemId: decision.id, key: "A" })
  await until(() => events.some((e) => e.event === "session.meta" && e.data.status === "done"))
  open = await rpc("sessions.open", { sessionId: meta.id })
  const record = open.transcript.find((i: any) => i.kind === "record")
  expect(record.chosen.key).toBe("A")
  expect(open.elements.filter((e: any) => e.type === "frame" && !e.isDeleted).length).toBe(0)
  expect(open.elements.some((e: any) => !e.isDeleted && e.customData?.kind === "rejectedOption")).toBe(false)

  const saved = await rpc("record.save", { sessionId: meta.id, itemId: record.id, fields: record.fields })
  expect(saved.id).toBe("D1")
  const list = await rpc("decisions.list", { projectId: pid })
  expect(list.length).toBe(1)

  await rpc("option.restore", { sessionId: meta.id, itemId: decision.id, key: "B" })
  open = await rpc("sessions.open", { sessionId: meta.id })
  expect(open.elements.filter((e: any) => e.type === "frame" && !e.isDeleted && e.customData?.kind === "optionFrame").length).toBe(1)

  const wrap = await rpc("wrapup.get", { sessionId: meta.id })
  expect(wrap.markdown).toContain("```mermaid")
  expect(wrap.markdown).toContain("D1")
  expect(wrap.markdown).toContain("Dead")
})

test("a restart keeps sessions", async () => {
  const pid = (globalThis as any).__proj as string
  await hub.flush()
  const fresh = new Hub()
  await fresh.init()
  const sessions = await fresh.listSessions(pid)
  expect(sessions.length).toBe(1)
  const s = await fresh.load(sessions[0]!.id)
  expect(s.transcript.length).toBeGreaterThan(4)
  expect(s.elements.length).toBeGreaterThan(10)
})
