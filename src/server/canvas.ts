import { COLOR_NAMES, PALETTE, bump, makeArrow, makeFrame, makeNode, makeNote, nodeSize, reflowArrow, type ColorName, type Shape } from "../shared/elements"
import { extractGraph, nodeName, type GNode, type Graph } from "../shared/graph"
import { findFreeSlot, layeredLayout, layoutGraph, type Rect } from "../shared/layout"
import { ICON_EXTRA, iconFixes, labelTop, placeIcon } from "../shared/icons"
import type { El } from "../shared/types"
import { findIcon, iconNames } from "./libraries"

export interface NodeIn {
  label: string
  color?: string
  shape?: Shape
  dashed?: boolean
  paths?: string[]
  icon?: string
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

  /** Moves icons to follow their boxes and removes those whose box is gone. */
  fixIcons() {
    const fixes = iconFixes(this.els)
    for (const f of fixes) {
      const cur = this.els.find((e) => e.id === f.id)
      if (!cur) continue
      cur.x = f.x
      cur.y = f.y
      cur.isDeleted = f.isDeleted
      this.touch(cur)
    }
  }

  /** Gives a box this icon (or takes its icon away with an empty name). */
  private setIcon(shape: El, text: El | undefined, name: string): string {
    const icon = name ? findIcon(name) : undefined
    if (name && !icon) return ` No icon matches "${name}". Available: ${iconNames().join(", ") || "none installed"}.`
    const had = !!shape.customData?.icon
    for (const e of this.els) if (!e.isDeleted && e.customData?.kind === "icon" && e.customData.for === shape.id) {
      e.isDeleted = true
      this.touch(e)
    }
    if (icon && shape.type === "rectangle") {
      if (!had) {
        shape.height += ICON_EXTRA
        if (text) text.verticalAlign = "bottom"
      }
      shape.customData = { ...(shape.customData ?? {}), icon: icon.name }
      this.add(placeIcon(icon.elements, shape, icon.name))
    } else if (had) {
      shape.height -= ICON_EXTRA
      const c = { ...(shape.customData ?? {}) }
      delete c.icon
      shape.customData = c
      if (text) text.verticalAlign = "middle"
    }
    if (text) {
      text.x = shape.x + (shape.width - text.width) / 2
      text.y = shape.customData?.icon ? labelTop(shape, text.height) : shape.y + (shape.height - text.height) / 2
      this.touch(text)
    }
    this.touch(shape)
    return ""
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
      .filter((e) => !e.isDeleted && e.type !== "arrow" && e.customData?.kind !== "icon" && !(e.type === "text" && e.containerId))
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
    const icons = nodes.map((n) => (!n.shape || n.shape === "rectangle" ? findIcon(n.icon) : undefined))
    const lay = nodes.map((n, i) => ({ id: `new${i}`, ...nodeSize(n.label, n.shape, !!icons[i]) }))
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
        icon: icons[i]?.name,
        proposal: opts.proposal,
        frameId: opts.frameId,
      })
      shapes.push(shape!)
      created.push(shape!, text!)
      if (icons[i]) created.push(...placeIcon(icons[i]!.elements, shape!, icons[i]!.name))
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
    for (const s of block.shapes) s.customData = { ...(s.customData ?? {}), auto: { x: s.x, y: s.y } }
    this.add(block.created)
    const all = [...this.els]
    for (const a of block.arrows) {
      const s = (a.startBinding as { elementId: string }).elementId
      const t = (a.endBinding as { elementId: string }).elementId
      this.link(a, all.find((e) => e.id === s)!, all.find((e) => e.id === t)!)
    }
    // Re-lay the whole diagram so the new boxes sit in the right layer and no arrow crosses a box,
    // unless the user has rearranged things by hand or options are open on the canvas.
    if (fresh.length && !this.hasPinned() && !this.hasOpenFrames()) this.tidy()
    this.fixIcons()
    const badIcons = fresh.filter((n) => n.icon && !findIcon(n.icon)).map((n) => n.icon)
    const iconNote = badIcons.length ? ` No icon matched ${badIcons.map((b) => `"${b}"`).join(", ")}, so those are plain boxes. Available icons: ${iconNames().join(", ") || "none installed"}.` : ""
    return { text: `Drew ${fresh.length} box${fresh.length === 1 ? "" : "es"} and ${block.arrows.length} arrow${block.arrows.length === 1 ? "" : "s"}.${skipped ? ` Skipped ${skipped} box(es) that already exist (matched by label).` : ""}${iconNote}` }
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
    if (n && !this.hasPinned() && !this.hasOpenFrames()) this.tidy()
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

  update(ref: string, patch: { label?: string; color?: string; dashed?: boolean; paths?: string[]; icon?: string }): string {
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
    let extra = ""
    if (patch.icon !== undefined) extra = this.setIcon(shape, text, /^(none|no|remove|off)$/i.test(patch.icon.trim()) ? "" : patch.icon)
    this.fixIcons()
    return `Updated "${n.label}".${extra}`
  }

  remove(ref: string): string {
    const g = this.graph()
    let label = ref
    const id = this.els.find((e) => e.id === ref && !e.isDeleted)?.id
    const targets = new Set<string>()
    const pair = ref.split(/\s*(?:->|→)\s*/)
    if (id) targets.add(id)
    else if (pair.length === 2) {
      // "A -> B" names an arrow by its two ends.
      const from = this.resolve(pair[0]!, g)
      const to = this.resolve(pair[1]!, g)
      const hits = g.edges.filter((e) => e.from === from.id && e.to === to.id)
      if (!hits.length) throw new Error(`There is no arrow from "${from.label}" to "${to.label}".`)
      for (const h of hits) targets.add(h.id)
      label = `${from.label} → ${to.label}`
    } else {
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
    this.fixIcons()
    return `Removed "${label}" and anything attached to it.`
  }

  /** True when the user has dragged a box away from where Trellis put it. */
  private hasPinned(): boolean {
    return this.els.some((e) => {
      if (e.isDeleted || e.customData?.kind !== "node") return false
      const auto = e.customData?.auto as { x: number; y: number } | undefined
      return !!auto && (Math.abs(auto.x - e.x) > 2 || Math.abs(auto.y - e.y) > 2)
    })
  }
  private hasOpenFrames(): boolean {
    return this.els.some((e) => !e.isDeleted && e.type === "frame")
  }

  /** Lays the whole diagram out again: layers left to right, arrows that skip a layer routed around the boxes in between. */
  tidy(): string {
    const g = this.graph()
    const main = g.nodes.filter((n) => !n.proposal)
    if (!main.length) return "Nothing to arrange."
    const labelW = (arrowId: string) => this.els.find((e) => e.containerId === arrowId && !e.isDeleted)?.width ?? 0
    const edges = g.edges.filter((e) => !e.proposal)
    const lnodes = main.map((n) => ({ id: n.id, w: n.w, h: n.h }))
    const ledges = edges.map((e) => ({ from: e.from, to: e.to, labelW: labelW(e.id) }))
    // The canvas sits in a side pane that is a little taller than wide, so pick the direction that fills it best.
    const tryDir = (direction: "LR" | "TB") => {
      const l = layoutGraph(lnodes, ledges, { direction, gap: 44, layerGap: 90 })
      let w = 0
      let h = 0
      for (const n of main) {
        const p = l.pos.get(n.id)!
        w = Math.max(w, p.x + n.w)
        h = Math.max(h, p.y + n.h)
      }
      return { ...l, score: Math.abs(Math.log(w / h / 0.9)) }
    }
    const lr = tryDir("LR")
    const tb = tryDir("TB")
    const { pos, routes } = tb.score < lr.score ? tb : lr
    const minX = Math.min(...main.map((n) => n.x))
    const minY = Math.min(...main.map((n) => n.y))
    for (const n of main) {
      const p = pos.get(n.id)!
      const shape = this.byId(n.id)!
      shape.x = minX + p.x
      shape.y = minY + p.y
      shape.customData = { ...(shape.customData ?? {}), auto: { x: shape.x, y: shape.y } }
      this.touch(shape)
      const text = this.els.find((e) => e.type === "text" && e.containerId === n.id && !e.isDeleted)
      if (text) {
        text.x = shape.x + (shape.width - text.width) / 2
        text.y = shape.customData?.icon ? labelTop(shape, text.height) : shape.y + (shape.height - text.height) / 2
        this.touch(text)
      }
    }
    this.fixIcons()
    const abs = new Map<string, { x: number; y: number }[]>()
    for (const [k, pts] of routes) abs.set(k, pts.map((p) => ({ x: p.x + minX, y: p.y + minY })))
    this.reflowAll(abs)
    this.clearNotes()
    return `Arranged ${main.length} boxes.`
  }

  /** Moves sticky notes that a re-layout left on top of a box. */
  private clearNotes() {
    const notes = this.els.filter((e) => !e.isDeleted && e.type === "rectangle" && e.customData?.kind === "note")
    for (const note of notes) {
      const others = this.occupied().filter((r) => !(r.x === note.x && r.y === note.y))
      if (!others.some((o) => overlapsRect(o, note))) continue
      const slot = findFreeSlot(others, note.width, note.height, { x: note.x, y: note.y + note.height + 30 }, 20)
      const dx = slot.x - note.x
      const dy = slot.y - note.y
      for (const e of [note, ...this.els.filter((t) => t.containerId === note.id && !t.isDeleted)]) {
        e.x += dx
        e.y += dy
        this.touch(e)
      }
    }
  }

  reflowAll(routes: Map<string, { x: number; y: number }[]> = new Map()) {
    for (const a of this.els) {
      if (a.type !== "arrow" || a.isDeleted) continue
      const fid = (a.startBinding as { elementId?: string } | null)?.elementId ?? ""
      const tid = (a.endBinding as { elementId?: string } | null)?.elementId ?? ""
      const from = this.byId(fid)
      const to = this.byId(tid)
      if (!from || !to) continue
      const label = this.els.find((e) => e.containerId === a.id && !e.isDeleted)
      reflowArrow(a, from, to, label, routes.get(`${fid}>${tid}`) ?? [])
      this.touch(a)
      if (label) this.touch(label)
    }
    this.spreadLabels()
  }

  /** Slides arrow labels along their arrow until none sits on a box or on another label. */
  private spreadLabels() {
    const nodes = this.els.filter((e) => !e.isDeleted && ["rectangle", "ellipse", "diamond"].includes(e.type) && e.customData?.kind !== "note")
    const hit = (a: El, b: { x: number; y: number; width: number; height: number }) =>
      a.x < b.x + b.width + 4 && b.x < a.x + a.width + 4 && a.y < b.y + b.height + 2 && b.y < a.y + a.height + 2
    const placed: El[] = []
    for (const arrow of this.els) {
      if (arrow.type !== "arrow" || arrow.isDeleted) continue
      const label = this.els.find((e) => e.containerId === arrow.id && !e.isDeleted)
      if (!label) continue
      const pts = (arrow.points as number[][]).map((p) => ({ x: arrow.x + p[0]!, y: arrow.y + p[1]! }))
      let bi = 0
      let best = 0
      for (let i = 0; i < pts.length - 1; i++) {
        const d = Math.hypot(pts[i + 1]!.x - pts[i]!.x, pts[i + 1]!.y - pts[i]!.y)
        if (d > best) (best = d, (bi = i))
      }
      const a = pts[bi]!
      const b = pts[bi + 1]!
      let chosen: { x: number; y: number } | null = null
      for (const f of [0.5, 0.35, 0.65, 0.25, 0.75, 0.15, 0.85]) {
        const x = a.x + (b.x - a.x) * f - label.width / 2
        const y = a.y + (b.y - a.y) * f - label.height / 2
        const probe = { x, y, width: label.width, height: label.height } as El
        const ends = [(arrow.startBinding as { elementId?: string } | null)?.elementId, (arrow.endBinding as { elementId?: string } | null)?.elementId]
        if (!nodes.some((n) => hit(probe, n)) && !placed.some((p) => hit(probe, p))) {
          chosen = { x, y }
          break
        }
        void ends
      }
      if (chosen) (label.x = chosen.x, (label.y = chosen.y))
      placed.push(label)
      this.touch(label)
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
    const before = this.graph() // the design as it stood before the chosen option joins it
    for (const f of frames) {
      const key = String(f.customData?.key)
      const inside = this.els.filter((e) => e.frameId === f.id && !e.isDeleted)
      if (key === chosenKey) {
        this.mergeDuplicates(inside, before)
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
        // The rejected option leaves the canvas; its snapshot is saved so the decision record can bring it back.
      }
    }
    // The chosen option now sits where its frame was: lay the design out again (or just re-route arrows if the user arranged it by hand).
    if (!this.hasPinned() && !this.hasOpenFrames()) this.tidy()
    else this.reflowAll()
    return { snapshots }
  }

  /**
   * An option often redraws boxes that are already in the design ("Redis", "API") for context.
   * When the option is promoted, those copies are folded into the originals and their arrows rewired,
   * so the design never ends up with two Redis boxes or the same arrow twice.
   */
  private mergeDuplicates(inside: El[], before: Graph) {
    const labelOf = (id: string) => String(inside.find((t) => t.type === "text" && t.containerId === id)?.text ?? "").replace(/\s*\n\s*/g, " ")
    const originals = new Map(before.nodes.map((n) => [norm(n.label), n.id]))
    const swap = new Map<string, string>() // duplicate id -> original id
    for (const e of inside) {
      if (e.customData?.kind !== "node") continue
      const orig = originals.get(norm(labelOf(e.id)))
      if (orig && orig !== e.id) swap.set(e.id, orig)
    }
    if (!swap.size) return
    const seen = new Set(before.edges.map((x) => `${x.from}>${x.to}`))
    for (const a of inside.filter((e) => e.type === "arrow")) {
      const sb = a.startBinding as { elementId: string } | null
      const eb = a.endBinding as { elementId: string } | null
      if (!sb || !eb) continue
      const from = swap.get(sb.elementId) ?? sb.elementId
      const to = swap.get(eb.elementId) ?? eb.elementId
      const rewired = swap.has(sb.elementId) || swap.has(eb.elementId)
      if (from === to || (rewired && seen.has(`${from}>${to}`))) {
        a.isDeleted = true
        for (const t of inside) if (t.containerId === a.id) t.isDeleted = true
        this.touch(a, ...inside.filter((t) => t.containerId === a.id))
        continue
      }
      seen.add(`${from}>${to}`)
      for (const [binding, from_id] of [[sb, from], [eb, to]] as const) {
        if (binding.elementId !== from_id) {
          binding.elementId = from_id
          const box = this.byId(from_id)
          if (box) {
            box.boundElements = [...(box.boundElements ?? []), { id: a.id, type: "arrow" }]
            this.touch(box)
          }
        }
      }
      this.touch(a)
    }
    for (const dup of swap.keys()) {
      for (const e of inside) if (e.id === dup || e.containerId === dup) e.isDeleted = true
      this.touch(...inside.filter((e) => e.id === dup || e.containerId === dup))
    }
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

const overlapsRect = (r: Rect, e: El) => r.x < e.x + e.width && e.x < r.x + r.w && r.y < e.y + e.height && e.y < r.y + r.h

export { nodeName }
