import { describe, expect, test } from "bun:test"
import { globToRegExp, matchesAny } from "./globs"
import { findFreeSlot, layeredLayout, overlaps } from "./layout"
import { makeArrow, makeFrame, makeNode, makeNote, edgePoint } from "./elements"
import { describeGraph, extractGraph, toMermaid } from "./graph"
import { mergeElements } from "./merge"
import { buildSummaryParts, decisionsMarkdown, summaryMarkdown } from "./summary"
import { relativeTime } from "./time"
import type { Decision, El } from "./types"

function scene() {
  const [orders, ot] = makeNode({ label: "Orders", x: 0, y: 0, color: "green" })
  const [queue, qt] = makeNode({ label: "Queue", x: 300, y: 0, dashed: true })
  const [worker, wt] = makeNode({ label: "Worker", x: 300, y: 200 })
  const a1 = makeArrow(orders!, queue!)
  const a2 = makeArrow(queue!, worker!, { label: "3 fails", dashed: true })
  return [orders!, ot!, queue!, qt!, worker!, wt!, ...a1, ...a2] as El[]
}

describe("globs", () => {
  test("plain paths match folders and files", () => {
    expect(matchesAny(["src/queue"], "src/queue/a.ts")).toBe(true)
    expect(matchesAny(["src/queue"], "src/queue")).toBe(true)
    expect(matchesAny(["src/queue"], "src/queue2/a.ts")).toBe(false)
  })
  test("star and double star", () => {
    expect(globToRegExp("src/queue/**").test("src/queue/x/y.ts")).toBe(true)
    expect(globToRegExp("src/*.ts").test("src/a.ts")).toBe(true)
    expect(globToRegExp("src/*.ts").test("src/a/b.ts")).toBe(false)
    expect(globToRegExp("**/*.test.ts").test("a/b/c.test.ts")).toBe(true)
    expect(globToRegExp("**/*.test.ts").test("c.test.ts")).toBe(true)
  })
  test("leading ./ and absolute-looking paths are normalized", () => {
    expect(matchesAny(["./src/a"], "/src/a/b.ts")).toBe(true)
  })
})

describe("layout", () => {
  test("free slot avoids occupied rectangles", () => {
    const occ = [{ x: 0, y: 0, w: 120, h: 56 }]
    const s = findFreeSlot(occ, 120, 56, { x: 0, y: 0 })
    expect(overlaps({ ...s, w: 120, h: 56 }, occ[0]!, 24)).toBe(false)
  })
  test("layered layout ranks a chain left to right and is cycle safe", () => {
    const nodes = ["a", "b", "c"].map((id) => ({ id, w: 100, h: 50 }))
    const pos = layeredLayout(nodes, [{ from: "a", to: "b" }, { from: "b", to: "c" }, { from: "c", to: "a" }], { direction: "LR" })
    expect(pos.get("a")!.x).toBeLessThan(pos.get("b")!.x)
    expect(pos.get("b")!.x).toBeLessThan(pos.get("c")!.x)
  })
  test("top-to-bottom layout puts a fork's children on the same row", () => {
    const nodes = ["r", "x", "y"].map((id) => ({ id, w: 100, h: 50 }))
    const pos = layeredLayout(nodes, [{ from: "r", to: "x" }, { from: "r", to: "y" }], { direction: "TB" })
    expect(pos.get("x")!.y).toBe(pos.get("y")!.y)
    expect(pos.get("x")!.y).toBeGreaterThan(pos.get("r")!.y)
    expect(pos.get("x")!.x).not.toBe(pos.get("y")!.x)
  })
})

describe("elements and graph", () => {
  test("edgePoint leaves the box towards the target", () => {
    const p = edgePoint({ x: 0, y: 0, width: 100, height: 50 }, { x: 500, y: 25 }, 0)
    expect(Math.round(p.x)).toBe(100)
  })
  test("round trip: nodes, edges, labels, dashes", () => {
    const g = extractGraph(scene())
    expect(g.nodes.map((n) => n.label).sort()).toEqual(["Orders", "Queue", "Worker"])
    expect(g.edges.length).toBe(2)
    const dead = g.edges.find((e) => e.label === "3 fails")!
    expect(dead.dashed).toBe(true)
    expect(g.nodes.find((n) => n.label === "Queue")!.dashed).toBe(true)
  })
  test("notes are separated from boxes", () => {
    const els = [...scene(), ...makeNote("retry when full?", 600, 0)]
    const g = extractGraph(els)
    expect(g.nodes.length).toBe(3)
    expect(g.notes[0]!.text).toContain("retry")
  })
  test("option frames are not part of the main graph", () => {
    const frame = makeFrame("A · Dead letters", 0, 400, 300, 300)
    const [n, t] = makeNode({ label: "Inside", x: 20, y: 420, frameId: frame.id })
    const g = extractGraph([...scene(), frame, n!, t!])
    expect(g.nodes.some((x) => x.label === "Inside")).toBe(false)
  })
  test("deleted elements are ignored", () => {
    const els = scene()
    els[0]!.isDeleted = true
    expect(extractGraph(els).nodes.length).toBe(2)
  })
  test("describeGraph marks selection and proposals", () => {
    const els = scene()
    const g = extractGraph(els)
    const text = describeGraph(g, [g.nodes[0]!.id])
    expect(text).toContain("SELECTED")
    expect(text).toContain("3 boxes, 2 arrows")
  })
})

describe("mermaid", () => {
  test("readable ids, shapes, dashed and labelled edges", () => {
    const m = toMermaid(extractGraph(scene()))
    expect(m.startsWith("flowchart")).toBe(true)
    expect(m).toContain('Orders["Orders"]')
    expect(m).toContain('Orders --> Queue')
    expect(m).toContain('Queue -.->|"3 fails"| Worker')
  })
  test("ids stay unique and valid", () => {
    const els = [
      ...makeNode({ label: "Dead letters", x: 0, y: 0 }),
      ...makeNode({ label: "Dead letters", x: 300, y: 0 }),
      ...makeNode({ label: "end", x: 600, y: 0 }),
      ...makeNode({ label: "3rd party", x: 900, y: 0 }),
    ] as El[]
    const m = toMermaid(extractGraph(els))
    expect(m).toContain("DeadLetters[")
    expect(m).toContain("DeadLetters2[")
    expect(m).not.toMatch(/\n {2}end\[/)
    expect(m).toMatch(/N\d/)
  })
  test("proposals are left out", () => {
    const els = [...makeNode({ label: "Real", x: 0, y: 0 }), ...makeNode({ label: "Ghost", x: 300, y: 0, proposal: true })] as El[]
    const m = toMermaid(extractGraph(els))
    expect(m).toContain("Real")
    expect(m).not.toContain("Ghost")
  })
})

describe("merge", () => {
  test("higher version wins, ties keep current, new ids are appended", () => {
    const a = { ...scene()[0]!, version: 3 } as El
    const stale = { ...a, version: 2, x: 999 } as El
    const fresh = { ...a, version: 5, x: 111 } as El
    const extra = makeNode({ label: "New", x: 0, y: 0 })[0]!
    expect(mergeElements([a], [stale]).merged[0]!.x).toBe(a.x)
    const m = mergeElements([a], [fresh, extra])
    expect(m.merged[0]!.x).toBe(111)
    expect(m.merged[1]!.id).toBe(extra.id)
    expect(m.changed.length).toBe(2)
  })
})

describe("summary", () => {
  const decision: Decision = {
    id: "D5",
    seq: 5,
    title: "Dead-letter queue",
    question: "What happens when a job keeps failing?",
    chosen: { key: "A", title: "Dead-letter queue" },
    why: "Bad jobs are parked.",
    rejected: [{ key: "B", title: "Retry with backoff", reason: "Bad jobs | loop." }],
    revisitIf: "Volume drops",
    rules: ["Failed jobs are parked after 3 tries."],
    consequences: ["Someone must drain the dead-letter queue."],
    options: [
      { key: "A", title: "Dead-letter queue", pros: ["Bad jobs never block good ones"], cons: ["Needs monitoring"] },
      { key: "B", title: "Retry with backoff", pros: ["Simple"], cons: ["Poison jobs loop"] },
    ],
    sessionId: "s",
    createdAt: 0,
  }
  test("markdown has every section and escapes table pipes", () => {
    const parts = buildSummaryParts({ title: "Order pipeline", date: "1 Dec 2026", elements: scene(), decisions: [decision], summary: { context: "Orders feed a worker.", rules: [], openQuestions: ["Who watches the DLQ?"], updatedAt: 0 } })
    const md = summaryMarkdown(parts)
    expect(md).toContain("# Order pipeline: design summary")
    expect(md).toContain("```mermaid")
    expect(md).toContain("### D5 · Dead-letter queue")
    expect(md).toContain("> **Chosen: A · Dead-letter queue.**")
    expect(md).toContain("#### Options considered")
    expect(md).toContain("| **A · Dead-letter queue** | Bad jobs never block good ones | Needs monitoring | **Chosen** |")
    expect(md).toContain("Rejected: Bad jobs \\| loop.")
    expect(md).toContain("#### Consequences")
    expect(md).toContain("- Someone must drain the dead-letter queue.")
    expect(md).toContain("## Rules")
    expect(md).toContain("Failed jobs are parked after 3 tries.")
    expect(md).toContain("Who watches the DLQ?")
  })
  test("decision log lists newest first", () => {
    const md = decisionsMarkdown("payments", [decision, { ...decision, id: "D6", seq: 6, title: "Later" }])
    expect(md.indexOf("D6")).toBeLessThan(md.indexOf("D5"))
  })
})

test("relative time", () => {
  const now = 1_000_000_000
  expect(relativeTime(now - 10_000, now)).toBe("now")
  expect(relativeTime(now - 8 * 60_000, now)).toBe("8m")
  expect(relativeTime(now - 23 * 3_600_000, now)).toBe("23h")
})
