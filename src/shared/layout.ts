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

export interface LayoutEdge {
  from: string
  to: string
  /** Width of the arrow's label in px, so the gap between layers can fit it. */
  labelW?: number
}
export interface Layout {
  pos: Map<string, { x: number; y: number }>
  /** Waypoints (layout space) for arrows that skip layers, keyed "from>to". They run through reserved lanes, so they do not cross boxes. */
  routes: Map<string, { x: number; y: number }[]>
}

/**
 * Layered layout (Sugiyama style): longest-path ranks, virtual nodes for arrows that
 * skip layers, crossing reduction by barycentre sweeps, then a straightening pass.
 * Cycles are tolerated: edges that close a cycle are ignored when ranking and drawn directly.
 */
export function layoutGraph(
  nodes: LayoutNode[],
  edges: LayoutEdge[],
  opts: { direction: "LR" | "TB"; gap?: number; layerGap?: number } = { direction: "TB" },
): Layout {
  const horizontal = opts.direction === "LR"
  const gap = opts.gap ?? 50
  const baseLayerGap = opts.layerGap ?? 70
  const LANE = 26 // space reserved for a skipping arrow inside a layer
  const ids = new Set(nodes.map((n) => n.id))
  const real = edges.filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to)
  const out = new Map<string, string[]>()
  const inc = new Map<string, string[]>()
  for (const n of nodes) {
    out.set(n.id, [])
    inc.set(n.id, [])
  }
  for (const e of real) {
    out.get(e.from)!.push(e.to)
    inc.get(e.to)!.push(e.from)
  }

  // ---- ranks (DFS drops back edges)
  const state = new Map<string, 0 | 1 | 2>()
  const forward = new Map<string, string[]>()
  for (const n of nodes) forward.set(n.id, [])
  const visit = (id: string) => {
    state.set(id, 1)
    for (const to of out.get(id)!) {
      if (state.get(to) === 1) continue
      if (!forward.get(id)!.includes(to)) forward.get(id)!.push(to)
      if (!state.get(to)) visit(to)
    }
    state.set(id, 2)
  }
  for (const n of [...nodes.filter((n) => !inc.get(n.id)!.length), ...nodes]) if (!state.get(n.id)) visit(n.id)
  const rank = new Map<string, number>(nodes.map((n) => [n.id, 0]))
  for (let pass = 0; pass < nodes.length + 1; pass++) {
    let changed = false
    for (const n of nodes) for (const to of forward.get(n.id)!) if (rank.get(to)! < rank.get(n.id)! + 1) (rank.set(to, rank.get(n.id)! + 1), (changed = true))
    if (!changed) break
  }

  // ---- augmented graph with virtual nodes
  interface V { id: string; w: number; h: number; virtual: boolean; rank: number }
  const all = new Map<string, V>(nodes.map((n) => [n.id, { ...n, virtual: false, rank: rank.get(n.id)! }]))
  const up = new Map<string, string[]>() // neighbours in the previous layer
  const down = new Map<string, string[]>()
  for (const n of nodes) (up.set(n.id, []), down.set(n.id, []))
  const chains = new Map<string, string[]>() // "from>to" -> virtual ids
  const labelGap = new Map<number, number>() // layer r -> widest label of edges r -> r+1
  const link = (a: string, b: string) => (down.get(a)!.push(b), up.get(b)!.push(a))
  let vid = 0
  for (const e of real) {
    if (!forward.get(e.from)!.includes(e.to)) continue
    const r0 = rank.get(e.from)!
    const r1 = rank.get(e.to)!
    if (r1 <= r0) continue
    labelGap.set(r0, Math.max(labelGap.get(r0) ?? 0, e.labelW ?? 0))
    let prev = e.from
    const chain: string[] = []
    for (let r = r0 + 1; r < r1; r++) {
      const id = `__v${vid++}`
      all.set(id, { id, w: horizontal ? 1 : LANE, h: horizontal ? LANE : 1, virtual: true, rank: r })
      up.set(id, [])
      down.set(id, [])
      link(prev, id)
      chain.push(id)
      prev = id
    }
    link(prev, e.to)
    if (chain.length) chains.set(`${e.from}>${e.to}`, chain)
  }

  const layers: V[][] = []
  for (const v of all.values()) (layers[v.rank] ??= []).push(v)
  for (let i = 0; i < layers.length; i++) layers[i] ??= []
  const order = new Map<string, number>()
  const reindex = () => layers.forEach((l) => l.forEach((v, i) => order.set(v.id, i)))
  reindex()
  const sortBy = (layer: V[], nbrs: Map<string, string[]>) => {
    const key = (v: V) => {
      const ns = nbrs.get(v.id) ?? []
      return ns.length ? ns.reduce((s, n) => s + order.get(n)!, 0) / ns.length : order.get(v.id)!
    }
    layer.sort((a, b) => key(a) - key(b) || order.get(a.id)! - order.get(b.id)!)
    layer.forEach((v, i) => order.set(v.id, i))
  }
  for (let sweep = 0; sweep < 4; sweep++) {
    for (let r = 1; r < layers.length; r++) sortBy(layers[r]!, up)
    for (let r = layers.length - 2; r >= 0; r--) sortBy(layers[r]!, down)
  }

  // ---- coordinates
  // Top-to-bottom: labels run sideways, so give boxes with wide labels extra room to keep sibling labels apart.
  const inflate = new Map<string, number>()
  for (const e of real) {
    const w = (e.labelW ?? 0) * 1.6 + 24
    inflate.set(e.from, Math.max(inflate.get(e.from) ?? 0, w))
    inflate.set(e.to, Math.max(inflate.get(e.to) ?? 0, w))
  }
  const along = (v: V) => (horizontal ? v.h : v.virtual ? v.w : Math.max(v.w, inflate.get(v.id) ?? 0))
  const across = (v: V) => (horizontal ? v.w : v.h)
  const centre = new Map<string, number>() // position along the layer
  const stack = (layer: V[], want: (v: V) => number | null) => {
    let end = -Infinity
    const placed: number[] = []
    layer.forEach((v, i) => {
      const w = want(v)
      let start = (w ?? (i ? placed[i - 1]! + along(layer[i - 1]!) + gap : 0)) - (w === null ? 0 : along(v) / 2)
      if (i) start = Math.max(start, placed[i - 1]! + along(layer[i - 1]!) + gap)
      placed.push(start)
      end = start + along(v)
    })
    layer.forEach((v, i) => centre.set(v.id, placed[i]! + along(v) / 2))
    return end
  }
  layers.forEach((l) => stack(l, () => null))
  const avg = (v: V, nbrs: Map<string, string[]>) => {
    const ns = nbrs.get(v.id) ?? []
    return ns.length ? ns.reduce((s, n) => s + centre.get(n)!, 0) / ns.length : null
  }
  for (let round = 0; round < 6; round++) {
    for (let r = 1; r < layers.length; r++) stack(layers[r]!, (v) => avg(v, up) ?? centre.get(v.id)!)
    for (let r = layers.length - 2; r >= 0; r--) stack(layers[r]!, (v) => avg(v, down) ?? centre.get(v.id)!)
  }
  let lo = Infinity
  for (const v of all.values()) lo = Math.min(lo, centre.get(v.id)! - along(v) / 2)

  const pos = new Map<string, { x: number; y: number }>()
  const vpos = new Map<string, { x: number; y: number }>()
  let offset = 0
  layers.forEach((layer, r) => {
    const thick = Math.max(0, ...layer.map(across))
    for (const v of layer) {
      const a = centre.get(v.id)! - along(v) / 2 - lo
      const b = offset + (thick - across(v)) / 2
      const slack = !horizontal && !v.virtual ? (along(v) - v.w) / 2 : 0
      const p = horizontal ? { x: b, y: a } : { x: a + slack, y: b }
      if (v.virtual) vpos.set(v.id, { x: p.x + v.w / 2, y: p.y + v.h / 2 })
      else pos.set(v.id, p)
    }
    const labelRoom = horizontal ? (labelGap.get(r) ?? 0) + 70 : 60
    offset += thick + Math.max(baseLayerGap, labelRoom)
  })
  const routes = new Map<string, { x: number; y: number }[]>()
  for (const [key, chain] of chains) routes.set(key, chain.map((id) => vpos.get(id)!))
  return { pos, routes }
}

/** Positions only; see layoutGraph for routes of arrows that skip layers. */
export function layeredLayout(
  nodes: LayoutNode[],
  edges: { from: string; to: string }[],
  opts: { direction: "LR" | "TB"; gap?: number; layerGap?: number } = { direction: "TB" },
): Map<string, { x: number; y: number }> {
  return layoutGraph(nodes, edges, opts).pos
}
