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
  expect(w.x).toBeGreaterThan(q.x) // placed beside the box it hangs off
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
  const stub = sc.els.find((e) => !e.isDeleted && e.customData?.kind === "rejectedOption")!
  expect(sc.els.find((e) => e.containerId === stub.id)!.text).toContain("not chosen")
  expect(sc.graph().nodes.some((n) => n.label.includes("not chosen"))).toBe(false)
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
  expect(Math.abs(arrow.x - (a.x + a.width))).toBeLessThan(30)
})

test("changed files map onto linked boxes", () => {
  const sc = new Scene([])
  sc.draw([{ label: "API", paths: ["src/api"] }, { label: "Worker", paths: ["src/worker/**"] }, { label: "Free" }], [])
  const r = mapToNodes(["src/api/routes.ts", "README.md"], sc.graph())
  expect(r.total).toBe(2)
  expect(r.byNode.map((n) => n.label)).toEqual(["API"])
})
