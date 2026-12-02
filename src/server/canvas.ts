import { COLOR_NAMES, PALETTE, bump, makeArrow, makeFrame, makeNode, makeNote, nodeSize, reflowArrow, type ColorName, type Shape } from "../shared/elements"
import { extractGraph, nodeName, type GNode, type Graph } from "../shared/graph"
import { findFreeSlot, layeredLayout, type Rect } from "../shared/layout"
import type { El } from "../shared/types"

export interface NodeIn {
  label: string
  color?: string
  shape?: Shape
  dashed?: boolean
  paths?: string[]
}
export interface EdgeIn {
  from: string
  to: string
  label?: string
  dashed?: boolean
}

const color = (c?: string): ColorName | undefined => (c && (COLOR_NAMES as string[]).includes(c) ? (c as ColorName) : undefined)
const norm = (s: string) => s.trim().toLowerCase()

/** Operations on a raw Excalidraw scene. Every method mutates `els` and returns what changed. */
export class Scene {
  changed = new Map<string, El>()
  constructor(public els: El[]) {}

  private touch(...items: El[]) {
    for (const e of items) {
      bump(e)
      this.changed.set(e.id, e)
    }
  }
  private add(items: El[]) {
    for (const e of items) {
      this.els.push(e)
      this.changed.set(e.id, e)
    }
  }
  graph(): Graph {
    return extractGraph(this.els)
  }
  byId(id: string) {
    return this.els.find((e) => e.id === id && !e.isDeleted)
  }

  /** Resolves a box by id or by label (case-insensitive). Throws a helpful error when ambiguous or missing. */
  resolve(ref: string, g = this.graph(), pool: GNode[] = g.nodes): GNode {
    const byId = pool.find((n) => n.id === ref)
    if (byId) return byId
    const hits = pool.filter((n) => norm(n.label) === norm(ref))
    if (hits.length === 1) return hits[0]!
    if (hits.length > 1) throw new Error(`"${ref}" matches ${hits.length} boxes; use the id: ${hits.map((h) => h.id).join(", ")}`)
    const partial = pool.filter((n) => norm(n.label).includes(norm(ref)))
    if (partial.length === 1) return partial[0]!
    throw new Error(`No box called "${ref}". Boxes: ${pool.map((n) => `"${n.label}"`).join(", ") || "(none)"}`)
  }

  private occupied(): Rect[] {
    return this.els
      .filter((e) => !e.isDeleted && e.type !== "arrow" && !(e.type === "text" && e.containerId))
      .map((e) => ({ x: e.x, y: e.y, w: e.width, h: e.height }))
  }

  /** Where a new block of size w×h should go: next to an anchor box, else below everything. */
  private slotFor(w: number, h: number, anchor?: El): { x: number; y: number } {
    const occ = this.occupied()
    let pref = { x: 0, y: 0 }
    if (anchor) pref = { x: anchor.x + anchor.width + 110, y: anchor.y }
    else if (occ.length) {
      const minX = Math.min(...occ.map((o) => o.x))
      const maxY = Math.max(...occ.map((o) => o.y + o.h))
      pref = { x: minX, y: maxY + 90 }
    }
    return findFreeSlot(occ, w, h, pref, 30)
  }

  private link(arrow: El, from: El, to: El) {
    for (const box of [from, to]) {
      box.boundElements = [...(box.boundElements ?? []), { id: arrow.id, type: "arrow" }]
      this.touch(box)
    }
  }

  /** Builds nodes + edges as one laid-out block. Used for the main canvas and for option frames. */
  private buildBlock(
    nodes: NodeIn[],
    edges: EdgeIn[],
    opts: { proposal?: boolean; frameId?: string | null; origin: { x: number; y: number } },
    existing: GNode[],
  ): { created: El[]; shapes: El[]; arrows: El[]; width: number; height: number } {
    const lay = nodes.map((n, i) => ({ id: `new${i}`, ...nodeSize(n.label, n.shape) }))
    const idx = (ref: string) => nodes.findIndex((n) => norm(n.label) === norm(ref))
    const inner = edges
      .map((e) => ({ from: idx(e.from), to: idx(e.to) }))
      .filter((e) => e.from >= 0 && e.to >= 0)
      .map((e) => ({ from: `new${e.from}`, to: `new${e.to}` }))
    const pos = layeredLayout(lay, inner, { direction: "LR" })
    let width = 0
    let height = 0
    const shapes: El[] = []
    const created: El[] = []
    nodes.forEach((n, i) => {
      const p = pos.get(`new${i}`)!
      const s = lay[i]!
      width = Math.max(width, p.x + s.w)
      height = Math.max(height, p.y + s.h)
      const [shape, text] = makeNode({
        label: n.label,
        x: opts.origin.x + p.x,
        y: opts.origin.y + p.y,
        color: color(n.color),
        shape: n.shape,
        dashed: n.dashed,
        paths: n.paths,
        proposal: opts.proposal,
        frameId: opts.frameId,
      })
      shapes.push(shape!)
      created.push(shape!, text!)
    })
    const arrows: El[] = []
    const find = (ref: string): El | undefined => {
      const i = idx(ref)
      if (i >= 0) return shapes[i]
      const hit = existing.find((n) => norm(n.label) === norm(ref) || n.id === ref)
      return hit ? this.byId(hit.id) : undefined
    }
    for (const e of edges) {
      const a = find(e.from)
      const b = find(e.to)
      if (!a || !b) throw new Error(`Arrow ${e.from} → ${e.to}: ${!a ? e.from : e.to} is not on the canvas`)
      const made = makeArrow(a, b, { label: e.label, dashed: e.dashed, proposal: opts.proposal, frameId: opts.frameId })
      arrows.push(made[0]!)
      created.push(...made)
    }
    return { created, shapes, arrows, width, height }
  }

  /** Draws boxes and arrows. Arrows may point at boxes that already exist. */
  draw(nodes: NodeIn[], edges: EdgeIn[], near?: string): { text: string } {
    const g = this.graph()
    const have = new Set(g.nodes.map((n) => norm(n.label)))
    const fresh = nodes.filter((n) => !have.has(norm(n.label)))
    const skipped = nodes.length - fresh.length
    // Anchor: the explicit `near`, else an existing box an arrow connects to.
    let anchor: El | undefined
    try {
      if (near) anchor = this.byId(this.resolve(near, g).id)
    } catch {
      /* ignore a bad hint */
    }
    if (!anchor) {
      for (const e of edges) {
        const other = norm(e.from) && fresh.some((n) => norm(n.label) === norm(e.from)) ? e.to : e.from
        const hit = g.nodes.find((n) => norm(n.label) === norm(other))
        if (hit) {
          anchor = this.byId(hit.id)
          break
        }
      }
    }
    // Size the block first to find it a free slot, then build it for real.
    const probe = this.buildBlock(fresh, edges.filter((e) => fresh.some((n) => norm(n.label) === norm(e.from)) && fresh.some((n) => norm(n.label) === norm(e.to))), { origin: { x: 0, y: 0 } }, g.nodes)
    const origin = fresh.length ? this.slotFor(probe.width, probe.height, anchor) : { x: 0, y: 0 }
    const block = this.buildBlock(fresh, edges, { origin }, g.nodes)
    this.add(block.created)
    const all = [...this.els]
    for (const a of block.arrows) {
      const s = (a.startBinding as { elementId: string }).elementId
      const t = (a.endBinding as { elementId: string }).elementId
      this.link(a, all.find((e) => e.id === s)!, all.find((e) => e.id === t)!)
    }
    return { text: `Drew ${fresh.length} box${fresh.length === 1 ? "" : "es"} and ${block.arrows.length} arrow${block.arrows.length === 1 ? "" : "s"}.${skipped ? ` Skipped ${skipped} box(es) that already exist (matched by label).` : ""}` }
  }

  connect(edges: EdgeIn[]): string {
    const g = this.graph()
    let n = 0
    for (const e of edges) {
      const a = this.byId(this.resolve(e.from, g).id)!
      const b = this.byId(this.resolve(e.to, g).id)!
      const made = makeArrow(a, b, { label: e.label, dashed: e.dashed })
      this.add(made)
      this.link(made[0]!, a, b)
      n++
    }
    return `Connected ${n} arrow${n === 1 ? "" : "s"}.`
  }

  note(text: string, near?: string): string {
    let anchor: El | undefined
    if (near) anchor = this.byId(this.resolve(near).id)
    const pref = anchor ? { x: anchor.x, y: anchor.y + anchor.height + 40 } : this.slotFor(240, 80)
    const slot = findFreeSlot(this.occupied(), 240, 80, pref, 20)
    this.add(makeNote(text, slot.x, slot.y))
    return "Added a note."
  }

  update(ref: string, patch: { label?: string; color?: string; dashed?: boolean; paths?: string[] }): string {
    const g = this.graph()
    const n = this.resolve(ref, g)
    const shape = this.byId(n.id)!
    const text = this.els.find((e) => e.type === "text" && e.containerId === n.id && !e.isDeleted)
    if (patch.color && color(patch.color)) shape.backgroundColor = ({ ...PALETTE } as Record<string, string>)[patch.color]
    if (patch.dashed !== undefined) shape.strokeStyle = patch.dashed ? "dashed" : "solid"
    if (patch.paths) shape.customData = { ...(shape.customData ?? {}), paths: patch.paths }
    if (patch.label && text) {
      const sz = nodeSize(patch.label, shape.type as Shape)
      text.text = patch.label
      text.originalText = patch.label
      shape.width = Math.max(shape.width, sz.w)
      text.x = shape.x + (shape.width - text.width) / 2
      this.touch(text)
    }
    this.touch(shape)
    return `Updated "${n.label}".`
  }

  remove(ref: string): string {
    const g = this.graph()
    let label = ref
    const id = this.els.find((e) => e.id === ref && !e.isDeleted)?.id
    const targets = new Set<string>()
    if (id) targets.add(id)
    else {
      const n = this.resolve(ref, g)
      label = n.label
      targets.add(n.id)
    }
    for (const e of this.els) {
      if (e.isDeleted) continue
      const sb = (e.startBinding as { elementId?: string } | null)?.elementId
      const eb = (e.endBinding as { elementId?: string } | null)?.elementId
      if (targets.has(e.id) || (e.containerId && targets.has(e.containerId)) || (sb && targets.has(sb)) || (eb && targets.has(eb))) {
        e.isDeleted = true
        this.touch(e)
      }
    }
    // labels of removed arrows
    for (const e of this.els) if (!e.isDeleted && e.containerId && this.els.find((c) => c.id === e.containerId)?.isDeleted) {
      e.isDeleted = true
      this.touch(e)
    }
    return `Removed "${label}" and anything attached to it.`
  }

  /** Re-runs the layered layout over the main graph and reflows arrows. */
  tidy(): string {
    const g = this.graph()
    const main = g.nodes.filter((n) => !n.proposal)
    if (!main.length) return "Nothing to arrange."
    const pos = layeredLayout(
      main.map((n) => ({ id: n.id, w: n.w, h: n.h })),
      g.edges.filter((e) => !e.proposal).map((e) => ({ from: e.from, to: e.to })),
      { direction: "LR" },
    )
    const minX = Math.min(...main.map((n) => n.x))
    const minY = Math.min(...main.map((n) => n.y))
    for (const n of main) {
      const p = pos.get(n.id)!
      const shape = this.byId(n.id)!
      shape.x = minX + p.x
      shape.y = minY + p.y
      this.touch(shape)
      const text = this.els.find((e) => e.type === "text" && e.containerId === n.id && !e.isDeleted)
      if (text) {
        text.x = shape.x + (shape.width - text.width) / 2
        text.y = shape.y + (shape.height - text.height) / 2
        this.touch(text)
      }
    }
    this.reflowAll()
    return `Arranged ${main.length} boxes left to right.`
  }

  reflowAll() {
    for (const a of this.els) {
      if (a.type !== "arrow" || a.isDeleted) continue
      const from = this.byId((a.startBinding as { elementId?: string } | null)?.elementId ?? "")
      const to = this.byId((a.endBinding as { elementId?: string } | null)?.elementId ?? "")
      if (!from || !to) continue
      const label = this.els.find((e) => e.containerId === a.id && !e.isDeleted)
      reflowArrow(a, from, to, label)
      this.touch(a)
      if (label) this.touch(label)
    }
  }

  /** Draws each option inside its own labelled frame, stacked in a column. */
  proposeOptions(
    itemId: string,
    options: { key: string; title: string; nodes: NodeIn[]; edges: EdgeIn[] }[],
    attachTo?: string,
  ): { text: string; frames: string[] } {
    const g = this.graph()
    const anchor = attachTo ? this.byId(this.resolve(attachTo, g).id) : undefined
    const frames: string[] = []
    const pad = 36
    for (const o of options) {
      const probe = this.buildBlock(o.nodes, o.edges.filter((e) => o.nodes.some((n) => norm(n.label) === norm(e.from)) && o.nodes.some((n) => norm(n.label) === norm(e.to))), { origin: { x: 0, y: 0 } }, [])
      const fw = probe.width + pad * 2
      const fh = probe.height + pad * 2 + 24
      const slot = this.slotFor(fw, fh, anchor)
      const frame = makeFrame(`${o.key} · ${o.title}`, slot.x, slot.y, fw, fh, { decisionItemId: itemId, key: o.key, title: o.title })
      this.add([frame])
      const block = this.buildBlock(o.nodes, o.edges, { proposal: true, frameId: frame.id, origin: { x: slot.x + pad, y: slot.y + pad + 24 } }, [])
      this.add(block.created)
      const all = [...this.els]
      for (const a of block.arrows) {
        const s = (a.startBinding as { elementId: string }).elementId
        const t = (a.endBinding as { elementId: string }).elementId
        this.link(a, all.find((e) => e.id === s)!, all.find((e) => e.id === t)!)
      }
      frames.push(frame.id)
    }
    return { text: `Drew ${options.length} options in frames.`, frames }
  }

  /** Makes the chosen option part of the design and folds the others into a one-line frame. */
  resolveOptions(itemId: string, chosenKey: string, rejectedMeta: Map<string, string>): { snapshots: { key: string; elements: El[] }[] } {
    const frames = this.els.filter((e) => e.type === "frame" && !e.isDeleted && e.customData?.decisionItemId === itemId && e.customData?.kind === "optionFrame")
    const snapshots: { key: string; elements: El[] }[] = []
    for (const f of frames) {
      const key = String(f.customData?.key)
      const inside = this.els.filter((e) => e.frameId === f.id && !e.isDeleted)
      if (key === chosenKey) {
        for (const e of inside) {
          e.frameId = null
          if (e.customData?.proposal) e.customData = { ...e.customData, proposal: false }
          if (e.type !== "text") {
            e.strokeColor = "#1e1e1e"
            e.opacity = 100
          } else e.strokeColor = "#1e1e1e"
          this.touch(e)
        }
        f.isDeleted = true
        this.touch(f)
      } else {
        const snap = [f, ...inside].map((e) => JSON.parse(JSON.stringify(e)) as El)
        snapshots.push({ key, elements: snap })
        for (const e of inside) {
          e.isDeleted = true
          this.touch(e)
        }
        f.isDeleted = true
        this.touch(f)
        const reason = rejectedMeta.get(key)
        const [stub, stubText] = makeNode({ label: `${key} · ${String(f.customData?.title)} (not chosen)`, x: f.x, y: f.y, dashed: true })
        stub!.customData = { kind: "rejectedOption", decisionItemId: itemId, key, reason: reason ?? "" }
        stub!.opacity = 60
        this.add([stub!, stubText!])
      }
    }
    return { snapshots }
  }

  restoreOption(itemId: string, key: string, snapshot: El[]) {
    for (const e of this.els) {
      if (!e.isDeleted && e.customData?.kind === "rejectedOption" && e.customData.decisionItemId === itemId && e.customData.key === key) {
        e.isDeleted = true
        this.touch(e)
        for (const t of this.els) if (t.containerId === e.id && !t.isDeleted) {
          t.isDeleted = true
          this.touch(t)
        }
      }
    }
    for (const e of snapshot) {
      const copy = { ...e, isDeleted: false }
      if (copy.type === "frame") copy.customData = { ...copy.customData, kind: "optionFrame" }
      this.els.push(copy)
      this.touch(copy)
    }
  }
}

export { nodeName }
