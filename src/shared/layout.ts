export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export function overlaps(a: Rect, b: Rect, pad = 0): boolean {
  return a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y
}

/**
 * First free spot at or near `preferred`. Tries the preferred column first
 * (below/above it), then walks to the next column to the right.
 */
export function findFreeSlot(
  occupied: Rect[],
  w: number,
  h: number,
  preferred: { x: number; y: number },
  pad = 24,
): { x: number; y: number } {
  const colStep = w + 80
  const rowStep = h + 50
  const rows = [0]
  for (let i = 1; i <= 8; i++) rows.push(i, -i)
  for (let col = 0; col <= 8; col++) {
    for (const row of rows) {
      const cand = { x: preferred.x + col * colStep, y: preferred.y + row * rowStep }
      const r = { ...cand, w, h }
      if (!occupied.some((o) => overlaps(r, o, pad))) return cand
    }
  }
  return preferred
}

export interface LayoutNode {
  id: string
  w: number
  h: number
}

/**
 * Layered layout: longest-path ranks, barycentre ordering inside each layer.
 * Returns top-left positions relative to (0, 0). Cycles are tolerated: back
 * edges are ignored when ranking.
 */
export function layeredLayout(
  nodes: LayoutNode[],
  edges: { from: string; to: string }[],
  opts: { direction: "LR" | "TB"; gap?: number; layerGap?: number } = { direction: "TB" },
): Map<string, { x: number; y: number }> {
  const gap = opts.gap ?? 50
  const layerGap = opts.layerGap ?? 70
  const ids = new Set(nodes.map((n) => n.id))
  const out = new Map<string, string[]>()
  const incoming = new Map<string, string[]>()
  for (const n of nodes) {
    out.set(n.id, [])
    incoming.set(n.id, [])
  }
  for (const e of edges) {
    if (!ids.has(e.from) || !ids.has(e.to) || e.from === e.to) continue
    out.get(e.from)!.push(e.to)
    incoming.get(e.to)!.push(e.from)
  }

  // Rank with DFS, skipping edges that close a cycle.
  const rank = new Map<string, number>()
  const state = new Map<string, 0 | 1 | 2>()
  const forward: Record<string, string[]> = {}
  for (const n of nodes) forward[n.id] = []
  const visit = (id: string) => {
    state.set(id, 1)
    for (const to of out.get(id)!) {
      if (state.get(to) === 1) continue
      forward[id]!.push(to)
      if (!state.get(to)) visit(to)
    }
    state.set(id, 2)
  }
  const sources = nodes.filter((n) => incoming.get(n.id)!.length === 0)
  for (const n of [...sources, ...nodes]) if (!state.get(n.id)) visit(n.id)
  for (const n of nodes) rank.set(n.id, 0)
  // Relax in topological-ish passes over forward edges.
  for (let pass = 0; pass < nodes.length; pass++) {
    let changed = false
    for (const n of nodes) {
      for (const to of forward[n.id]!) {
        if (rank.get(to)! < rank.get(n.id)! + 1) {
          rank.set(to, rank.get(n.id)! + 1)
          changed = true
        }
      }
    }
    if (!changed) break
  }

  const layers: LayoutNode[][] = []
  for (const n of nodes) {
    const r = rank.get(n.id)!
    ;(layers[r] ??= []).push(n)
  }
  const order = new Map<string, number>()
  layers.forEach((layer) => layer?.forEach((n, i) => order.set(n.id, i)))
  for (let sweep = 0; sweep < 2; sweep++) {
    for (const layer of layers) {
      if (!layer) continue
      const bary = (n: LayoutNode) => {
        const ps = incoming.get(n.id)!.filter((p) => rank.get(p)! < rank.get(n.id)!)
        if (!ps.length) return order.get(n.id)!
        return ps.reduce((s, p) => s + order.get(p)!, 0) / ps.length
      }
      layer.sort((a, b) => bary(a) - bary(b) || order.get(a.id)! - order.get(b.id)!)
      layer.forEach((n, i) => order.set(n.id, i))
    }
  }

  const horizontal = opts.direction === "LR"
  const along = (n: LayoutNode) => (horizontal ? n.h : n.w) // size within a layer
  const across = (n: LayoutNode) => (horizontal ? n.w : n.h) // size between layers
  const layerSpan = layers.map((l) => (l ? l.reduce((s, n) => s + along(n), 0) + gap * (l.length - 1) : 0))
  const widest = Math.max(0, ...layerSpan)
  const pos = new Map<string, { x: number; y: number }>()
  let offset = 0
  layers.forEach((layer, li) => {
    if (!layer) return
    let cursor = (widest - layerSpan[li]!) / 2
    const thickness = Math.max(...layer.map(across))
    for (const n of layer) {
      const a = cursor
      const b = offset + (thickness - across(n)) / 2
      pos.set(n.id, horizontal ? { x: b, y: a } : { x: a, y: b })
      cursor += along(n) + gap
    }
    offset += thickness + layerGap
  })
  return pos
}
