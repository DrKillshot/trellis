// Copies Excalidraw's fonts into public/ so the canvas works offline (no CDN).
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs"
import { join } from "node:path"

const root = join(import.meta.dir, "..")
const src = join(root, "node_modules/@excalidraw/excalidraw/dist/prod/fonts")
const dest = join(root, "public/excalidraw-assets/fonts")
if (!existsSync(src)) {
  console.warn("Excalidraw fonts not found at", src, "(the canvas will fall back to the CDN)")
  process.exit(0)
}
rmSync(dest, { recursive: true, force: true })
mkdirSync(dest, { recursive: true })
cpSync(src, dest, { recursive: true })
console.log("Copied Excalidraw fonts to public/excalidraw-assets")
