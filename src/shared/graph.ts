import type { El } from "./types"

export interface GNode {
  id: string
  label: string
  shape: "rectangle" | "ellipse" | "diamond"
  dashed: boolean
  paths: string[]
  frameId: string | null
  proposal: boolean
  icon?: string
  x: number
  y: number
  w: number
  h: number
}
export interface GEdge {
  id: string
  from: string
  to: string
  label: string
  dashed: boolean
  proposal: boolean
}
export interface GNote {
  id: string
  text: string
  proposal: boolean
}
export interface Graph {
  nodes: GNode[]
  edges: GEdge[]
  notes: GNote[]
}

const SHAPES = new Set(["rectangle", "ellipse", "diamond"])
const isDashed = (el: El) => el.strokeStyle === "dashed" || el.strokeStyle === "dotted"

/** Reads boxes, arrows and notes back out of a raw Excalidraw scene. */
export function extractGraph(elements: El[]): Graph {
  const alive = elements.filter((e) => !e.isDeleted)
  const byId = new Map(alive.map((e) => [e.id, e]))
  const optionFrames = new Set(alive.filter((e) => e.type === "frame" && e.customData?.kind === "optionFrame").map((e) => e.id))
  const inOptionFrame = (e: El) => !!e.frameId && optionFrames.has(e.frameId)
  const textOf = new Map<string, string>()
  for (const e of alive) {
    if (e.type === "text" && e.containerId) {
      const t = String(e.text ?? "").replace(/\s*\n\s*/g, " ").trim()
      textOf.set(e.containerId, ((textOf.get(e.containerId) ?? "") + " " + t).trim())
    }
  }

  const nodes: GNode[] = []
  const notes: GNote[] = []
  for (const e of alive) {
    if (inOptionFrame(e) || e.customData?.kind === "icon") continue
    if (SHAPES.has(e.type)) {
      const proposal = e.customData?.proposal === true
      if (e.customData?.kind === "rejectedOption") continue
      if (e.customData?.kind === "note") {
        notes.push({ id: e.id, text: textOf.get(e.id) ?? "", proposal })
        continue
      }
      nodes.push({
        id: e.id,
        label: textOf.get(e.id) ?? "",
        shape: e.type as GNode["shape"],
        dashed: isDashed(e),
        icon: typeof e.customData?.icon === "string" ? (e.customData.icon as string) : undefined,
        paths: Array.isArray(e.customData?.paths) ? (e.customData!.paths as string[]) : [],
        frameId: e.frameId ?? null,
        proposal,
        x: e.x,
        y: e.y,
        w: e.width,
        h: e.height,
      })
    } else if (e.type === "text" && !e.containerId) {
      const text = String(e.text ?? "").trim()
      if (text) notes.push({ id: e.id, text, proposal: false })
    }
  }
  const nodeIds = new Set(nodes.map((n) => n.id))
  const edges: GEdge[] = []
  for (const e of alive) {
    if (e.type !== "arrow" || inOptionFrame(e)) continue
    const from = (e.startBinding as { elementId?: string } | null)?.elementId
    const to = (e.endBinding as { elementId?: string } | null)?.elementId
    if (from && to && nodeIds.has(from) && nodeIds.has(to) && byId.has(from) && byId.has(to)) {
      edges.push({ id: e.id, from, to, label: textOf.get(e.id) ?? "", dashed: isDashed(e), proposal: e.customData?.proposal === true })
    }
  }
  return { nodes, edges, notes }
}

export const nodeName = (n: GNode) => n.label || "Box"

export function describeGraph(g: Graph, selection: string[] = []): string {
  if (!g.nodes.length && !g.notes.length) return "The canvas is empty."
  const sel = new Set(selection)
  const name = new Map(g.nodes.map((n) => [n.id, nodeName(n)]))
  const lines: string[] = [`${g.nodes.length} boxes, ${g.edges.length} arrows, ${g.notes.length} notes.`]
  if (g.nodes.length) {
    lines.push("", "Boxes:")
    for (const n of g.nodes) {
      const flags = [
        n.dashed ? "dashed" : "",
        n.proposal ? "PROPOSAL" : "",
        sel.has(n.id) ? "SELECTED" : "",
        n.paths.length ? `code: ${n.paths.join(", ")}` : "",
      ].filter(Boolean)
      lines.push(`- ${nodeName(n)} [${n.id}] at (${Math.round(n.x)}, ${Math.round(n.y)})${flags.length ? " · " + flags.join(" · ") : ""}`)
    }
  }
  if (g.edges.length) {
    lines.push("", "Arrows:")
    for (const e of g.edges) {
      lines.push(`- ${name.get(e.from)} → ${name.get(e.to)}${e.label ? ` (${e.label})` : ""} [${e.id}]${e.dashed ? " · dashed" : ""}${e.proposal ? " · PROPOSAL" : ""}`)
    }
  }
  if (g.notes.length) {
    lines.push("", "Notes:")
    for (const n of g.notes) lines.push(`- "${n.text}"${n.proposal ? " · PROPOSAL" : ""} [${n.id}]`)
  }
  const selected = g.nodes.filter((n) => sel.has(n.id))
  if (selected.length) lines.push("", `The user currently has selected: ${selected.map(nodeName).join(", ")}.`)
  return lines.join("\n")
}

const RESERVED = new Set(["end", "graph", "subgraph", "flowchart", "style", "class", "click", "default"])

function mermaidIds(nodes: GNode[]): Map<string, string> {
  const used = new Set<string>()
  const ids = new Map<string, string>()
  nodes.forEach((n, i) => {
    let id = nodeName(n)
      .replace(/[^A-Za-z0-9 ]/g, " ")
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w[0]!.toUpperCase() + w.slice(1))
      .join("")
    if (!id || !/^[A-Za-z]/.test(id) || RESERVED.has(id.toLowerCase())) id = `N${i + 1}${id}`
    let unique = id
    for (let k = 2; used.has(unique); k++) unique = `${id}${k}`
    used.add(unique)
    ids.set(n.id, unique)
  })
  return ids
}

const q = (s: string) => `"${s.replace(/"/g, "'").replace(/\n/g, "<br/>")}"`

export function toMermaid(g: Graph): string {
  const nodes = g.nodes.filter((n) => !n.proposal)
  if (!nodes.length) return "flowchart LR\n  Empty[\"Nothing drawn yet\"]"
  const live = new Set(nodes.map((n) => n.id))
  const minX = Math.min(...nodes.map((n) => n.x))
  const maxX = Math.max(...nodes.map((n) => n.x + n.w))
  const minY = Math.min(...nodes.map((n) => n.y))
  const maxY = Math.max(...nodes.map((n) => n.y + n.h))
  const dir = maxX - minX >= (maxY - minY) * 1.1 ? "LR" : "TD"
  const ids = mermaidIds(nodes)
  const lines = [`flowchart ${dir}`]
  for (const n of nodes) {
    const id = ids.get(n.id)!
    const label = q(nodeName(n))
    lines.push("  " + (n.shape === "ellipse" ? `${id}([${label}])` : n.shape === "diamond" ? `${id}{${label}}` : `${id}[${label}]`))
  }
  for (const e of g.edges) {
    if (e.proposal || !live.has(e.from) || !live.has(e.to)) continue
    const arrow = e.dashed ? "-.->" : "-->"
    lines.push(`  ${ids.get(e.from)} ${arrow}${e.label ? `|${q(e.label)}|` : ""} ${ids.get(e.to)}`)
  }
  return lines.join("\n")
}
