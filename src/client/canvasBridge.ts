import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"

let api: ExcalidrawImperativeAPI | null = null
export const setCanvasApi = (a: ExcalidrawImperativeAPI | null) => {
  api = a
}
export const getCanvasApi = () => api

/** PNG of the whole canvas, or of just the given boxes (plus their labels), as base64 without the data: prefix. */
export async function captureCanvas(ids?: string[]): Promise<string | null> {
  if (!api) return null
  const { exportToBlob } = await import("@excalidraw/excalidraw")
  let els = api.getSceneElements().filter((e) => !e.isDeleted)
  if (ids?.length) {
    const want = new Set(ids)
    const sel = els.filter((e) => want.has(e.id) || ((e as any).containerId && want.has((e as any).containerId)))
    if (sel.length) els = sel
  }
  if (!els.length) return null
  const blob = await exportToBlob({ elements: els as any, appState: { exportBackground: true, viewBackgroundColor: "#ffffff", exportWithDarkMode: false }, files: api.getFiles(), mimeType: "image/png", exportPadding: 24, getDimensions: (w: number, h: number) => { const k = Math.min(1, 1400 / Math.max(w, h)); return { width: w * k, height: h * k, scale: k } } })
  const buf = new Uint8Array(await blob.arrayBuffer())
  let s = ""
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000))
  return btoa(s)
}

/** Pending canvas edits that have not reached the server yet. The agent must see what the user just did. */
let flusher: (() => Promise<void>) | null = null
export const setCanvasFlusher = (f: (() => Promise<void>) | null) => {
  flusher = f
}
export const flushCanvas = () => flusher?.() ?? Promise.resolve()
