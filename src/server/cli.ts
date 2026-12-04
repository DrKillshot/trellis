#!/usr/bin/env bun
import { existsSync } from "node:fs"
import { join, resolve } from "node:path"
import { fakeRunner } from "./fake"
import { Hub } from "./hub"
import { setHome, trellisHome } from "./paths"
import { addProject } from "./projects"
import { claudeRunner } from "./runner"
import { startServer } from "./server"

const args = process.argv.slice(2)
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : undefined
}
if (args.includes("--help") || args.includes("-h")) {
  console.log(`Trellis: design with Claude on a shared canvas.

Usage: trellis [path] [--port 3210] [--home ~/.trellis] [--no-open] [--version]

  path        Register this folder as a project (default: current folder)
  --port      Port to listen on (default 3210)
  --home      Where Trellis keeps its private data (default ~/.trellis)
  --no-open   Do not open the browser
`)
  process.exit(0)
}
if (args.includes("--version") || args.includes("-v")) {
  const pkg = await Bun.file(join(import.meta.dir, "../../package.json")).json()
  console.log(pkg.version)
  process.exit(0)
}
if (flag("home")) setHome(resolve(flag("home")!))
const port = Number(flag("port") ?? process.env.TRELLIS_PORT ?? 3210)
const positional = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1]!.startsWith("--") && ["--port", "--home"].includes(args[i - 1]!)))
const target = resolve(positional[0] ?? process.cwd())

const hub = new Hub()
hub.runner = process.env.TRELLIS_FAKE_AGENT === "1" ? fakeRunner : claudeRunner
await hub.init()
if (existsSync(join(target, ".git")) || positional[0]) await addProject(target)

const here = import.meta.dir
const staticDir = [join(here, "../../dist"), join(here, "../dist")].find((d) => existsSync(join(d, "index.html")))
const devPort = process.env.TRELLIS_DEV_UI_PORT ? Number(process.env.TRELLIS_DEV_UI_PORT) : undefined
startServer({ port, hub, staticDir, devPort })

const url = `http://127.0.0.1:${port}`
console.log(`Trellis is running at ${url}`)
console.log(`Data: ${trellisHome()}${process.env.TRELLIS_FAKE_AGENT === "1" ? "   (scripted fake agent)" : ""}`)
if (!staticDir) console.log("No built UI found. Run `bun run build` first, or use `bun run dev`.")

process.on("SIGINT", async () => {
  await hub.flush()
  process.exit(0)
})
process.on("SIGTERM", async () => {
  await hub.flush()
  process.exit(0)
})

if (!args.includes("--no-open") && staticDir) {
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open"
  try {
    Bun.spawn([opener, url], { stdout: "ignore", stderr: "ignore" })
  } catch {
    /* no opener available */
  }
}
