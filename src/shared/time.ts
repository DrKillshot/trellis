export function relativeTime(at: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 45) return "now"
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h`
  const d = Math.round(h / 24)
  if (d < 14) return `${d}d`
  const w = Math.round(d / 7)
  if (w < 9) return `${w}w`
  return `${Math.round(d / 30)}mo`
}

export function formatDuration(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000))
  if (s < 60) return `${s} sec`
  const m = Math.floor(s / 60)
  return `${m} min ${s % 60} sec`
}
