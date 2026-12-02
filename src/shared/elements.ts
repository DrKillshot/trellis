import { ICON_EXTRA, labelTop } from "./icons"
import type { El } from "./types"

/**
 * Builds Excalidraw elements without needing the Excalidraw library, so the
 * server can draw while no browser tab is open. The client runs the result
 * through `restoreElements`, which fills in anything missing.
 */

export const PALETTE = {
  blue: "#a5d8ff",
  green: "#b2f2bb",
  orange: "#ffd8a8",
  yellow: "#ffec99",
  red: "#ffc9c9",
  purple: "#d0bfff",
  gray: "#e9ecef",
  none: "transparent",
} as const
export type ColorName = keyof typeof PALETTE
export const COLOR_NAMES = Object.keys(PALETTE) as ColorName[]

export type Shape = "rectangle" | "ellipse" | "diamond"

const PROPOSAL_STROKE = "#f08c00"
const FONT_FAMILY = 5 // Excalifont, the hand-drawn default
const LINE_HEIGHT = 1.25

const rand = () => Math.floor(Math.random() * 2 ** 31)
export const newId = (prefix = "el") =>
  `${prefix}_${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-3)}`

export function bump<T extends El>(el: T): T {
  el.version = (el.version ?? 0) + 1
  el.versionNonce = rand()
  ;(el as El & { updated?: number }).updated = Date.now()
  return el
}

function base(type: string, over: Partial<El> & Record<string, unknown>): El {
  return {
    id: newId(),
    type,
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    angle: 0,
    strokeColor: "#1e1e1e",
    backgroundColor: "transparent",
    fillStyle: "solid",
    strokeWidth: 2,
    strokeStyle: "solid",
    roughness: 0,
    opacity: 100,
    groupIds: [],
    frameId: null,
    index: null,
    roundness: null,
    seed: rand(),
    version: 1,
    versionNonce: rand(),
    isDeleted: false,
    boundElements: null,
    updated: Date.now(),
    link: null,
    locked: false,
    ...over,
  } as El
}

export function measureText(text: string, fontSize: number): { w: number; h: number } {
  const lines = text.split("\n")
  const longest = Math.max(1, ...lines.map((l) => l.length))
  return { w: Math.ceil(longest * fontSize * 0.66), h: Math.ceil(lines.length * fontSize * LINE_HEIGHT) }
}

export function wrapText(text: string, maxChars: number): string {
  const out: string[] = []
  for (const para of text.split("\n")) {
    let line = ""
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if ((line + " " + word).trim().length > maxChars && line) {
        out.push(line)
        line = word
      } else {
        line = (line + " " + word).trim()
      }
    }
    out.push(line)
  }
  return out.join("\n")
}

export interface NodeSpec {
  id?: string
  label: string
  x: number
  y: number
  color?: ColorName
  shape?: Shape
  dashed?: boolean
  proposal?: boolean
  paths?: string[]
  frameId?: string | null
  /** Name of the library icon drawn above the label. */
  icon?: string
}

export function nodeSize(label: string, shape: Shape = "rectangle", icon = false): { w: number; h: number } {
  const t = measureText(label, 20)
  const w = Math.max(120, t.w + 56)
  const h = Math.max(56, t.h + 30) + (icon && shape === "rectangle" ? ICON_EXTRA : 0)
  if (shape === "ellipse") return { w: Math.round(w * 1.3), h: Math.round(h * 1.25) }
  if (shape === "diamond") return { w: Math.round(w * 1.7), h: Math.round(h * 1.7) }
  return { w, h }
}

/** A box with its label. Returns [shape, text]. */
export function makeNode(spec: NodeSpec): El[] {
  const withIcon = !!spec.icon && (spec.shape ?? "rectangle") === "rectangle"
  const { w, h } = nodeSize(spec.label, spec.shape, withIcon)
  const shapeId = spec.id ?? newId("n")
  const textId = newId("t")
  const t = measureText(spec.label, 20)
  const shape = spec.shape ?? "rectangle"
  const shapeEl = base(shape, {
    id: shapeId,
    x: spec.x,
    y: spec.y,
    width: w,
    height: h,
    backgroundColor: PALETTE[spec.color ?? "gray"],
    strokeStyle: spec.dashed ? "dashed" : "solid",
    strokeColor: spec.proposal ? PROPOSAL_STROKE : "#1e1e1e",
    opacity: spec.proposal ? 75 : 100,
    roundness: shape === "rectangle" ? { type: 3 } : shape === "diamond" ? { type: 2 } : null,
    frameId: spec.frameId ?? null,
    boundElements: [{ id: textId, type: "text" }],
    customData: {
      kind: "node",
      ...(spec.proposal ? { proposal: true } : {}),
      ...(spec.paths?.length ? { paths: spec.paths } : {}),
      ...(withIcon ? { icon: spec.icon } : {}),
    },
  })
  const textEl = base("text", {
    id: textId,
    x: spec.x + (w - t.w) / 2,
    y: withIcon ? labelTop({ y: spec.y, height: h }, t.h) : spec.y + (h - t.h) / 2,
    width: t.w,
    height: t.h,
    text: spec.label,
    originalText: spec.label,
    fontSize: 20,
    fontFamily: FONT_FAMILY,
    textAlign: "center",
    verticalAlign: withIcon ? "bottom" : "middle",
    containerId: shapeId,
    autoResize: true,
    lineHeight: LINE_HEIGHT,
    frameId: spec.frameId ?? null,
    strokeColor: spec.proposal ? "#e8590c" : "#1e1e1e",
    customData: spec.proposal ? { proposal: true } : undefined,
  })
  return [shapeEl, textEl]
}

export function makeNote(text: string, x: number, y: number, opts: { proposal?: boolean; frameId?: string | null } = {}): El[] {
  const wrapped = wrapText(text, 22)
  const t = measureText(wrapped, 18)
  const w = Math.max(160, t.w + 40)
  const h = t.h + 36
  const id = newId("note")
  const textId = newId("t")
  const rect = base("rectangle", {
    id,
    x,
    y,
    width: w,
    height: h,
    backgroundColor: PALETTE.yellow,
    strokeColor: opts.proposal ? PROPOSAL_STROKE : "#e0c85a",
    strokeStyle: opts.proposal ? "dashed" : "solid",
    strokeWidth: 1,
    roundness: null,
    frameId: opts.frameId ?? null,
    boundElements: [{ id: textId, type: "text" }],
    customData: { kind: "note", ...(opts.proposal ? { proposal: true } : {}) },
  })
  const textEl = base("text", {
    id: textId,
    x: x + (w - t.w) / 2,
    y: y + (h - t.h) / 2,
    width: t.w,
    height: t.h,
    text: wrapped,
    originalText: wrapped,
    fontSize: 18,
    fontFamily: FONT_FAMILY,
    textAlign: "center",
    verticalAlign: "middle",
    containerId: id,
    autoResize: true,
    lineHeight: LINE_HEIGHT,
    frameId: opts.frameId ?? null,
  })
  return [rect, textEl]
}

export function makeFrame(name: string, x: number, y: number, w: number, h: number, custom: Record<string, unknown> = {}): El {
  return base("frame", {
    x,
    y,
    width: w,
    height: h,
    name,
    strokeColor: "#bbbbbb",
    strokeWidth: 1,
    roundness: null,
    customData: { kind: "optionFrame", ...custom },
  })
}

interface Pt {
  x: number
  y: number
}

/** Where a ray from the centre of `r` towards `toward` leaves the rectangle. */
export function edgePoint(r: { x: number; y: number; width: number; height: number }, toward: Pt, gap = 4): Pt {
  const cx = r.x + r.width / 2
  const cy = r.y + r.height / 2
  const dx = toward.x - cx
  const dy = toward.y - cy
  if (dx === 0 && dy === 0) return { x: cx, y: cy }
  const hw = r.width / 2 + gap
  const hh = r.height / 2 + gap
  const t = Math.min(dx === 0 ? Infinity : hw / Math.abs(dx), dy === 0 ? Infinity : hh / Math.abs(dy))
  return { x: cx + dx * t, y: cy + dy * t }
}

/** Start, relative points and label position for an arrow from one box to another, optionally through waypoints. */
export function arrowGeometry(from: El, to: El, via: Pt[] = []) {
  const fc = { x: from.x + from.width / 2, y: from.y + from.height / 2 }
  const tc = { x: to.x + to.width / 2, y: to.y + to.height / 2 }
  const s = edgePoint(from, via[0] ?? tc)
  const e = edgePoint(to, via[via.length - 1] ?? fc)
  const abs = [s, ...via, e]
  const points = abs.map((p) => [p.x - s.x, p.y - s.y])
  const xs = abs.map((p) => p.x)
  const ys = abs.map((p) => p.y)
  // label on the middle of the longest segment
  let best = 0
  let bi = 0
  for (let i = 0; i < abs.length - 1; i++) {
    const d = Math.hypot(abs[i + 1]!.x - abs[i]!.x, abs[i + 1]!.y - abs[i]!.y)
    if (d > best) (best = d, (bi = i))
  }
  const mid = { x: (abs[bi]!.x + abs[bi + 1]!.x) / 2, y: (abs[bi]!.y + abs[bi + 1]!.y) / 2 }
  return { s, points, width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys), mid }
}

export interface ArrowOpts {
  via?: Pt[]
  label?: string
  dashed?: boolean
  proposal?: boolean
  frameId?: string | null
}

/** Returns [arrow, labelText?]. The caller adds the arrow's id to both boxes' boundElements. */
export function makeArrow(from: El, to: El, opts: ArrowOpts = {}): El[] {
  const g = arrowGeometry(from, to, opts.via)
  const id = newId("a")
  const labelId = opts.label ? newId("t") : null
  const arrow = base("arrow", {
    id,
    x: g.s.x,
    y: g.s.y,
    width: g.width,
    height: g.height,
    points: g.points,
    startBinding: { elementId: from.id, focus: 0, gap: 4 },
    endBinding: { elementId: to.id, focus: 0, gap: 4 },
    startArrowhead: null,
    endArrowhead: "arrow",
    elbowed: false,
    lastCommittedPoint: null,
    roundness: opts.via?.length ? null : { type: 2 },
    strokeStyle: opts.dashed ? "dashed" : "solid",
    strokeColor: opts.proposal ? PROPOSAL_STROKE : "#1e1e1e",
    opacity: opts.proposal ? 75 : 100,
    frameId: opts.frameId ?? null,
    boundElements: labelId ? [{ id: labelId, type: "text" }] : null,
    customData: opts.proposal ? { kind: "edge", proposal: true } : { kind: "edge" },
  })
  const out = [arrow]
  if (labelId && opts.label) {
    const wrapped = wrapText(opts.label, 18)
    const t = measureText(wrapped, 16)
    out.push(
      base("text", {
        id: labelId,
        x: g.mid.x - t.w / 2,
        y: g.mid.y - t.h / 2,
        width: t.w,
        height: t.h,
        text: wrapped,
        originalText: wrapped,
        fontSize: 16,
        fontFamily: FONT_FAMILY,
        textAlign: "center",
        verticalAlign: "middle",
        containerId: id,
        autoResize: true,
        lineHeight: LINE_HEIGHT,
        frameId: opts.frameId ?? null,
      }),
    )
  }
  return out
}

/** Recompute an arrow's geometry after the boxes it joins have moved. */
export function reflowArrow(arrow: El, from: El, to: El, label?: El, via: Pt[] = []): void {
  const g = arrowGeometry(from, to, via)
  arrow.x = g.s.x
  arrow.y = g.s.y
  arrow.width = g.width
  arrow.height = g.height
  arrow.points = g.points
  arrow.roundness = via.length ? null : { type: 2 }
  if (label) {
    label.x = g.mid.x - label.width / 2
    label.y = g.mid.y - label.height / 2
  }
}

export function toExcalidrawFile(elements: El[]): string {
  return JSON.stringify(
    { type: "excalidraw", version: 2, source: "trellis", elements, appState: { viewBackgroundColor: "#ffffff" }, files: {} },
    null,
    2,
  )
}
