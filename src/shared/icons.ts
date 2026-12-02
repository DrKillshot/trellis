import { newId } from "./elements"
import type { El } from "./types"

/** Icons sit at the top of a box: this tall, with this much room above them. */
export const ICON_H = 46
export const ICON_MAX_W = 72
export const ICON_PAD = 10
/** Extra height a box needs to hold an icon above its label. */
export const ICON_EXTRA = ICON_H + ICON_PAD + 4

export const LABEL_PAD = 5

type Raw = Record<string, any>

/**
 * Scales a library item to fit the icon area of `box` and returns new elements that follow it around.
 * Text is dropped (the box has its own label) and groups are cleared so the pieces stay out of the way.
 */
export function placeIcon(item: readonly Raw[], box: El, name: string): El[] {
  const parts = item.filter((e) => !e.isDeleted && e.type !== "text")
  if (!parts.length) return []
  const pts = (e: Raw): [number, number][] =>
    e.type === "line" || e.type === "arrow" || e.type === "freedraw"
      ? (e.points ?? []).map((p: number[]) => [e.x + p[0]!, e.y + p[1]!] as [number, number])
      : [[e.x, e.y], [e.x + e.width, e.y + e.height]]
  const all = parts.flatMap(pts)
  const x0 = Math.min(...all.map((p) => p[0]))
  const y0 = Math.min(...all.map((p) => p[1]))
  const x1 = Math.max(...all.map((p) => p[0]))
  const y1 = Math.max(...all.map((p) => p[1]))
  const bw = Math.max(1, x1 - x0)
  const bh = Math.max(1, y1 - y0)
  const s = Math.min(ICON_MAX_W / bw, ICON_H / bh)
  const w = bw * s
  const left = box.width / 2 - w / 2
  const dx = (x: number) => (x - x0) * s - w / 2
  return parts.map((e) => {
    const out: Raw = {
      ...e,
      id: newId("ic"),
      groupIds: [],
      frameId: box.frameId ?? null,
      boundElements: null,
      containerId: null,
      index: null,
      isDeleted: false,
      locked: true,
      version: 1,
      versionNonce: Math.floor(Math.random() * 2 ** 31),
      seed: Math.floor(Math.random() * 2 ** 31),
      roughness: 0,
      x: 0,
      y: 0,
      width: (e.width ?? 0) * s,
      height: (e.height ?? 0) * s,
      strokeWidth: Math.max(1, (e.strokeWidth ?? 2) * Math.max(s, 0.5)),
    }
    delete out.boundElementIds
    delete out.strokeSharpness
    if (out.points) out.points = out.points.map((p: number[]) => [p[0]! * s, p[1]! * s])
    const ox = dx(e.x)
    const oy = (e.y - y0) * s
    out.x = box.x + box.width / 2 + ox
    out.y = box.y + ICON_PAD + oy
    out.customData = { kind: "icon", for: box.id, icon: name, dx: ox, dy: ICON_PAD + oy }
    void left
    return out as El
  })
}

/**
 * Brings icons back into line with their boxes: follows a moved box, and goes away with a deleted one.
 * Returns the elements that need to change (fresh copies, nothing is mutated).
 */
export function iconFixes(els: readonly El[]): El[] {
  const byId = new Map<string, El>()
  for (const e of els) byId.set(e.id, e)
  const out: El[] = []
  for (const e of els) {
    if (e.customData?.kind !== "icon" || e.isDeleted) continue
    const box = byId.get(String(e.customData.for))
    if (!box || box.isDeleted) {
      out.push({ ...e, isDeleted: true })
      continue
    }
    const x = box.x + box.width / 2 + Number(e.customData.dx)
    const y = box.y + Number(e.customData.dy)
    if (Math.abs(x - e.x) > 0.5 || Math.abs(y - e.y) > 0.5) out.push({ ...e, x, y })
  }
  return out
}

/** Where a box's label sits when the box carries an icon. */
export const labelTop = (box: { y: number; height: number }, textH: number) => box.y + box.height - textH - LABEL_PAD
