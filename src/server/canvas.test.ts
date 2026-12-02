import { expect, test } from "bun:test"
import { overlaps } from "../shared/layout"
import { mapToNodes } from "./changes"
import { Scene } from "./canvas"
import type { El } from "../shared/types"

const rects = (els: El[]) => els.filter((e) => !e.isDeleted && e.type === "rectangle" && e.customData?.kind === "node").map((e) => ({ x: e.x, y: e.y, w: e.width, h: e.height }))

test("draw places boxes without overlap and connects to existing ones", () => {
  const sc = new Scene([])
  sc.draw([{ label: "API" }, { label: "Queue" }], [{ from: "API", to: "Queue" }])
  sc.draw([{ label: "Worker" }, { label: "Cache" }], [{ from: "Queue", to: "Worker" }, { from: "Worker", to: "Cache" }])
  const r = rects(sc.els)
  expect(r.length).toBe(4)
  for (let i = 0; i < r.length; i++) for (let j = i + 1; j < r.length; j++) expect(overlaps(r[i]!, r[j]!, 0)).toBe(false)
  const g = sc.graph()
  expect(g.edges.length).toBe(3)
  const q = g.nodes.find((n) => n.label === "Queue")!
  const w = g.nodes.find((n) => n.label === "Worker")!
  expect(w.x > q.x || w.y > q.y).toBe(true) // placed after the box it hangs off
})

test("drawing an existing label again is skipped", () => {
  const sc = new Scene([])
  sc.draw([{ label: "API" }], [])
  const out = sc.draw([{ label: "api" }, { label: "DB" }], [{ from: "API", to: "DB" }])
  expect(out.text).toContain("Skipped 1")
  expect(sc.graph().nodes.length).toBe(2)
})

test("ambiguous labels give a helpful error", () => {
  const sc = new Scene([])
  sc.draw([{ label: "A" }], [])
  const sc2 = new Scene([])
  sc2.draw([{ label: "Svc" }], [])
  expect(() => sc2.resolve("nope")).toThrow(/No box called/)
})

test("remove deletes attached arrows and labels", () => {
  const sc = new Scene([])
  sc.draw([{ label: "A" }, { label: "B" }], [{ from: "A", to: "B", label: "go" }])
  sc.remove("B")
  const g = sc.graph()
  expect(g.nodes.map((n) => n.label)).toEqual(["A"])
  expect(g.edges.length).toBe(0)
  expect(sc.els.filter((e) => !e.isDeleted && e.type === "text").length).toBe(1)
})

test("options: frames, choose, rejected fold, restore", () => {
  const sc = new Scene([])
  sc.draw([{ label: "Worker" }], [])
  sc.proposeOptions("item1", [
    { key: "A", title: "DLQ", nodes: [{ label: "Dead letters" }], edges: [] },
    { key: "B", title: "Backoff", nodes: [{ label: "Retry" }], edges: [] },
  ], "Worker")
  expect(sc.graph().nodes.map((n) => n.label)).toEqual(["Worker"]) // options stay out of the main graph
  const { snapshots } = sc.resolveOptions("item1", "A", new Map([["B", "loops"]]))
  expect(sc.graph().nodes.map((n) => n.label).sort()).toEqual(["Dead letters", "Worker"])
  expect(snapshots.length).toBe(1)
  expect(sc.els.some((e) => !e.isDeleted && e.customData?.kind === "rejectedOption")).toBe(false)
  expect(sc.els.some((e) => !e.isDeleted && e.type === "frame")).toBe(false)
  expect(sc.graph().nodes.some((n) => n.label === "Retry")).toBe(false)
  sc.restoreOption("item1", "B", snapshots[0]!.elements)
  expect(sc.els.some((e) => !e.isDeleted && e.customData?.kind === "rejectedOption")).toBe(false)
  expect(sc.els.some((e) => !e.isDeleted && e.type === "frame" && e.customData?.kind === "optionFrame")).toBe(true)
})

test("tidy keeps arrows attached", () => {
  const sc = new Scene([])
  sc.draw([{ label: "A" }, { label: "B" }, { label: "C" }], [{ from: "A", to: "B" }, { from: "B", to: "C" }])
  sc.tidy()
  const arrow = sc.els.find((e) => e.type === "arrow")!
  const a = sc.els.find((e) => e.id === (arrow.startBinding as any).elementId)!
  const dx = Math.max(a.x - arrow.x, 0, arrow.x - (a.x + a.width))
  const dy = Math.max(a.y - arrow.y, 0, arrow.y - (a.y + a.height))
  expect(Math.hypot(dx, dy)).toBeLessThan(8) // starts on the box edge, wherever the layout put it
})

test("changed files map onto linked boxes", () => {
  const sc = new Scene([])
  sc.draw([{ label: "API", paths: ["src/api"] }, { label: "Worker", paths: ["src/worker/**"] }, { label: "Free" }], [])
  const r = mapToNodes(["src/api/routes.ts", "README.md"], sc.graph())
  expect(r.total).toBe(2)
  expect(r.byNode.map((n) => n.label)).toEqual(["API"])
})

// ---- the diagram from the bug report: arrows must not cross boxes, labels must not sit on boxes
function segHitsRect(a: [number, number], b: [number, number], r: { x: number; y: number; w: number; h: number }) {
  const shrink = 2
  const x0 = r.x + shrink, x1 = r.x + r.w - shrink, y0 = r.y + shrink, y1 = r.y + r.h - shrink
  const steps = 60
  for (let i = 0; i <= steps; i++) {
    const x = a[0] + ((b[0] - a[0]) * i) / steps
    const y = a[1] + ((b[1] - a[1]) * i) / steps
    if (x > x0 && x < x1 && y > y0 && y < y1) return true
  }
  return false
}

test("a realistic diagram has no arrow through a box and no label on a box", () => {
  const sc = new Scene([])
  const names = ["Web UI", "Go CLI", "REST controllers", "AddContent", "Read releases", "MineBlock (PoW)", "EvaluateStatus", "Queue listener", "Hourly cron", "Redis mining queue", "MongoDB blocks", "Status store"]
  sc.draw(names.map((label) => ({ label })), [
    { from: "Web UI", to: "REST controllers" },
    { from: "Go CLI", to: "REST controllers" },
    { from: "REST controllers", to: "AddContent", label: "signed content" },
    { from: "REST controllers", to: "Read releases", label: "GET blocks, pending, status" },
    { from: "AddContent", to: "Redis mining queue", label: "if signature valid" },
    { from: "Queue listener", to: "MineBlock (PoW)", label: "content" },
    { from: "Redis mining queue", to: "Queue listener", label: "blocking pop" },
    { from: "MineBlock (PoW)", to: "MongoDB blocks", label: "append block" },
    { from: "Hourly cron", to: "EvaluateStatus" },
    { from: "EvaluateStatus", to: "Status store", label: "valid or not" },
    { from: "EvaluateStatus", to: "MongoDB blocks", label: "reads" },
    { from: "Read releases", to: "MongoDB blocks" },
    { from: "Read releases", to: "Status store" },
  ])
  const g = sc.graph()
  const boxes = g.nodes.map((n) => ({ id: n.id, x: n.x, y: n.y, w: n.w, h: n.h }))
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) expect(overlaps(boxes[i]!, boxes[j]!, 0)).toBe(false)
  for (const a of sc.els.filter((e) => e.type === "arrow" && !e.isDeleted)) {
    const pts = (a.points as number[][]).map((p) => [a.x + p[0]!, a.y + p[1]!] as [number, number])
    const from = (a.startBinding as any).elementId
    const to = (a.endBinding as any).elementId
    for (let k = 0; k < pts.length - 1; k++) for (const b of boxes) if (b.id !== from && b.id !== to) expect(segHitsRect(pts[k]!, pts[k + 1]!, b)).toBe(false)
    const label = sc.els.find((e) => e.containerId === a.id)
    if (label) for (const b of boxes) expect(overlaps({ x: label.x, y: label.y, w: label.width, h: label.height }, b, 0)).toBe(false)
  }
  const labels = sc.els.filter((e) => e.type === "text" && e.containerId && sc.els.find((a) => a.id === e.containerId)?.type === "arrow")
  const lr = labels.map((l) => ({ x: l.x, y: l.y, w: l.width, h: l.height }))
  for (let i = 0; i < lr.length; i++) for (let j = i + 1; j < lr.length; j++) expect(overlaps(lr[i]!, lr[j]!, 0)).toBe(false)
})

test("choosing an option folds its copies of existing boxes into the originals", () => {
  const sc = new Scene([])
  sc.draw([{ label: "API" }, { label: "TMDB" }, { label: "Redis" }], [{ from: "API", to: "TMDB" }, { from: "TMDB", to: "Redis", dashed: true }])
  sc.proposeOptions("d1", [
    { key: "A", title: "Decorator", nodes: [{ label: "API" }, { label: "TMDB" }, { label: "Redis" }, { label: "CachedProvider" }], edges: [{ from: "API", to: "CachedProvider" }, { from: "CachedProvider", to: "TMDB", label: "miss" }, { from: "CachedProvider", to: "Redis" }, { from: "API", to: "TMDB" }] },
    { key: "B", title: "Inline", nodes: [{ label: "Inline cache" }], edges: [] },
  ])
  sc.resolveOptions("d1", "A", new Map([["B", "x"]]))
  const g = sc.graph()
  const count = (l: string) => g.nodes.filter((n) => n.label === l).length
  expect([count("API"), count("TMDB"), count("Redis"), count("CachedProvider")]).toEqual([1, 1, 1, 1])
  const name = (id: string) => g.nodes.find((n) => n.id === id)!.label
  const edges = g.edges.map((e) => `${name(e.from)}>${name(e.to)}`).sort()
  expect(edges).toEqual(["API>CachedProvider", "API>TMDB", "CachedProvider>Redis", "CachedProvider>TMDB", "TMDB>Redis"])
})

test("an arrow can be removed by its id or as 'A -> B'", () => {
  const sc = new Scene([])
  sc.draw([{ label: "A" }, { label: "B" }, { label: "C" }], [{ from: "A", to: "B" }, { from: "B", to: "C" }])
  sc.remove("A -> B")
  expect(sc.graph().edges.length).toBe(1)
  expect(() => sc.remove("A → B")).toThrow()
  sc.remove(sc.graph().edges[0]!.id)
  expect(sc.graph().edges.length).toBe(0)
  expect(sc.graph().nodes.length).toBe(3)
})

test("an icon sits inside its box, follows it, and falls back to a plain box", () => {
  process.env.TRELLIS_LIBS = new URL("./__fixtures__", import.meta.url).pathname
  const sc = new Scene([])
  const out = sc.draw([{ label: "Orders DB", icon: "cache" }, { label: "Plain", icon: "nope" }, { label: "API" }], [{ from: "API", to: "Orders DB" }])
  expect(out.text).toContain("No icon matched \"nope\"")
  const g = sc.graph()
  expect(g.nodes.length).toBe(3) // icon pieces are not boxes
  const db = sc.els.find((e) => e.customData?.kind === "node" && e.customData.icon === "cache")!
  const parts = sc.els.filter((e) => e.customData?.kind === "icon" && !e.isDeleted)
  expect(parts.length).toBe(2) // the text label inside the library item is dropped
  for (const p of parts) {
    expect(p.x).toBeGreaterThanOrEqual(db.x)
    expect(p.x + p.width).toBeLessThanOrEqual(db.x + db.width)
    expect(p.y + p.height).toBeLessThan(db.y + db.height - 20) // leaves room for the label
    expect(p.locked).toBe(true)
  }
  const label = sc.els.find((e) => e.containerId === db.id)!
  expect(label.y).toBeGreaterThan(Math.max(...parts.map((p) => p.y + p.height)))
  // moving the box on the canvas brings the icon along
  db.x += 300
  sc.fixIcons()
  for (const p of sc.els.filter((e) => e.customData?.kind === "icon")) expect(p.x).toBeGreaterThan(db.x - 1)
  // removing the box removes the icon
  sc.remove("Orders DB")
  expect(sc.els.filter((e) => e.customData?.kind === "icon" && !e.isDeleted).length).toBe(0)
})

test("canvas_update can add and remove an icon", () => {
  process.env.TRELLIS_LIBS = new URL("./__fixtures__", import.meta.url).pathname
  const sc = new Scene([])
  sc.draw([{ label: "Redis" }], [])
  const h0 = sc.els.find((e) => e.customData?.kind === "node")!.height
  sc.update("Redis", { icon: "cache" })
  expect(sc.els.find((e) => e.customData?.kind === "node")!.height).toBeGreaterThan(h0)
  expect(sc.els.filter((e) => e.customData?.kind === "icon" && !e.isDeleted).length).toBe(2)
  sc.update("Redis", { icon: "none" })
  expect(sc.els.find((e) => e.customData?.kind === "node")!.height).toBe(h0)
  expect(sc.els.filter((e) => e.customData?.kind === "icon" && !e.isDeleted).length).toBe(0)
})
