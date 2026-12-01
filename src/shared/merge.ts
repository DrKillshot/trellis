import type { El } from "./types"

/** True when `incoming` should replace `current` (higher version wins; ties keep current). */
export function isNewer(incoming: El, current: El | undefined): boolean {
  if (!current) return true
  return incoming.version > current.version
}

/** Version-based merge of two element lists. Keeps `current` order, appends new ids. */
export function mergeElements(current: El[], incoming: El[]): { merged: El[]; changed: El[] } {
  const next = new Map(current.map((e) => [e.id, e]))
  const changed: El[] = []
  for (const inc of incoming) {
    if (isNewer(inc, next.get(inc.id))) {
      next.set(inc.id, inc)
      changed.push(inc)
    }
  }
  const order = current.map((e) => e.id)
  const seen = new Set(order)
  for (const inc of incoming) if (!seen.has(inc.id)) order.push(inc.id)
  return { merged: order.map((id) => next.get(id)!), changed }
}
