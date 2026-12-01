// Runs the API server and the Vite dev server together.
import { join } from "node:path"

const root = join(import.meta.dir, "..")
const api = process.env.TRELLIS_PORT ?? "3210"
const ui = process.env.TRELLIS_DEV_UI_PORT ?? "5173"
const env = { ...process.env, TRELLIS_PORT: api, TRELLIS_DEV_UI_PORT: ui }

await Bun.spawn(["bun", "scripts/prepare-assets.ts"], { cwd: root, stdout: "inherit", stderr: "inherit" }).exited
const procs = [
  Bun.spawn(["bun", "--watch", "src/server/cli.ts", "--no-open", ...process.argv.slice(2)], { cwd: root, env, stdout: "inherit", stderr: "inherit" }),
  Bun.spawn(["bunx", "vite"], { cwd: root, env, stdout: "inherit", stderr: "inherit" }),
]
console.log(`\nTrellis dev: open http://127.0.0.1:${ui}\n`)
const stop = () => procs.forEach((p) => p.kill())
process.on("SIGINT", stop)
process.on("SIGTERM", stop)
await Promise.race(procs.map((p) => p.exited))
stop()
