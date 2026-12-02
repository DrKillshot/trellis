import { existsSync } from "node:fs"
import { join, normalize } from "node:path"
import { Hub } from "./hub"
import { addProject, getProject } from "./projects"
import type { ServerWebSocket } from "bun"
import { existsSync as exists, readdirSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { extractGraph } from "../shared/graph"
import { listCommands } from "./commands"
import { boxLinks } from "./links"
import { loadLibraries } from "./libraries"
import { dirname, resolve as resolvePath } from "node:path"

/** The native folder picker (Finder on macOS). Returns null if the user cancels; undefined if unsupported here. */
async function nativePick(): Promise<string | null | undefined> {
  if (process.platform !== "darwin") return undefined
  const p = Bun.spawn(["osascript", "-e", 'POSIX path of (choose folder with prompt "Choose a project folder for Trellis")'], { stdout: "pipe", stderr: "ignore" })
  const out = (await new Response(p.stdout).text()).trim()
  return (await p.exited) === 0 && out ? out.replace(/\/$/, "") || "/" : null
}

function listDirs(path: string | undefined, showHidden: boolean) {
  const dir = resolvePath(path || homedir())
  const dirs: { name: string; path: string; isRepo: boolean }[] = []
  for (const name of readdirSync(dir)) {
    if (!showHidden && name.startsWith(".")) continue
    const full = join(dir, name)
    try {
      if (!statSync(full).isDirectory()) continue
      dirs.push({ name, path: full, isRepo: exists(join(full, ".git")) })
    } catch {
      /* unreadable */
    }
  }
  dirs.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }))
  return { path: dir, parent: dirname(dir) === dir ? null : dirname(dir), home: homedir(), isRepo: exists(join(dir, ".git")), dirs }
}

interface Rpc {
  id?: number
  method: string
  params?: any
}

export interface ServerOptions {
  port: number
  hub: Hub
  staticDir?: string
  devPort?: number
}

const MIME: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".png": "image/png", ".ico": "image/x-icon", ".map": "application/json" }

/** Only pages served by this very process may open the socket: this tool can drive an agent that runs code. */
function originAllowed(req: Request, port: number, extra: number[] = []): boolean {
  const origin = req.headers.get("origin")
  if (!origin) return false
  try {
    const u = new URL(origin)
    const ports = [port, ...extra].map(String)
    return (u.hostname === "127.0.0.1" || u.hostname === "localhost") && ports.includes(u.port || (u.protocol === "https:" ? "443" : "80"))
  } catch {
    return false
  }
}

export function startServer(opts: ServerOptions) {
  const { hub } = opts
  const clients = new Set<ServerWebSocket<unknown>>()
  hub.emit = (event, data) => {
    const msg = JSON.stringify({ event, data })
    for (const c of clients) c.send(msg)
  }
  hub.hasClients = () => clients.size > 0

  const handlers: Record<string, (p: any) => Promise<unknown> | unknown> = {
    "projects.list": () => hub.projects(),
    "projects.add": async (p) => {
      const abs = resolvePath(String(p.path))
      if (!exists(abs) || !statSync(abs).isDirectory()) throw new Error("That folder does not exist")
      return addProject(abs)
    },
    "fs.pick": async () => {
      const picked = await nativePick()
      return picked === undefined ? { supported: false } : { supported: true, path: picked }
    },
    "fs.list": (p) => listDirs(p.path, !!p.showHidden),
    "sessions.list": (p) => hub.listSessions(p.projectId),
    "sessions.create": (p) => hub.createSession(p.projectId, p),
    "sessions.open": async (p) => {
      const s = await hub.load(p.sessionId)
      return { meta: s.meta, transcript: s.transcript, elements: s.elements, projectPath: s.projectPath }
    },
    "sessions.delete": (p) => hub.deleteSession(p.sessionId),
    "sessions.patch": async (p) => {
      const s = await hub.load(p.sessionId)
      const patch: Record<string, unknown> = {}
      if (typeof p.title === "string" && p.title.trim()) patch.title = p.title.trim().slice(0, 80)
      if (p.mode === "design" || p.mode === "build") patch.mode = p.mode
      if (typeof p.model === "string") patch.model = p.model
      if (p.permissions === "ask" || p.permissions === "skip") patch.permissions = p.permissions
      if (p.wrapped !== undefined) patch.wrapped = !!p.wrapped
      await hub.patchMeta(s, patch)
      return s.meta
    },
    "session.send": (p) => {
      void hub.send(p.sessionId, { text: String(p.text ?? ""), selection: p.selection ?? [], imageBase64: p.imageBase64 })
        .catch((err: Error) => hub.emit("error", { sessionId: p.sessionId, message: err.message }))
      return true
    },
    "session.command": (p) => hub.command(p.sessionId, String(p.name)),
    "session.stop": (p) => hub.stop(p.sessionId),
    "commands.list": async (p) => {
      const s = await hub.load(p.sessionId)
      return listCommands(s.projectPath, !!p.force)
    },
    "libraries.get": () => {
      const { items, icons } = loadLibraries()
      return { items: items.map((i) => ({ id: i.id, name: i.name, elements: i.elements })), icons: icons.map((i) => i.name) }
    },
    "scene.update": (p) => hub.clientScene(p.sessionId, p.elements ?? []),
    "decision.choose": (p) => {
      void hub.chooseOption(p.sessionId, p.itemId, p.key).catch((err: Error) => hub.emit("error", { sessionId: p.sessionId, message: err.message }))
      return true
    },
    "record.save": (p) => hub.saveRecord(p.sessionId, p.itemId, p.fields, p.title),
    "option.restore": (p) => hub.restoreOption(p.sessionId, p.itemId, p.key),
    "permission.respond": (p) => hub.respondPermission(p.sessionId, p.requestId, !!p.allow),
    "bridge.respond": (p) => hub.bridgeRespond(p.reqId, p.png ?? null),
    "decisions.list": (p) => hub.decisions(p.projectId),
    "decisions.update": (p) => hub.updateDecision(p.projectId, p.id, p.patch),
    "wrapup.get": (p) => hub.wrapup(p.sessionId),
    "wrapup.setSummary": async (p) => {
      const s = await hub.load(p.sessionId)
      await hub.setSummary(s, p.summary)
      return hub.wrapup(p.sessionId)
    },
    "changes.check": (p) => hub.checkChanges(p.sessionId),
    "changes.lookAgain": (p) => {
      void hub.lookAgain(p.sessionId).catch((err: Error) => hub.emit("error", { sessionId: p.sessionId, message: err.message }))
      return true
    },
    "build.start": async (p) => {
      const s = await hub.load(p.sessionId)
      await hub.markChecked(s)
      await hub.review.resetBase(s)
      const g = extractGraph(s.elements)
      const scope = (Array.isArray(p.boxes) ? (p.boxes as string[]) : []).filter((id) => g.nodes.some((n) => n.id === id))
      const names = scope.map((id) => `"${g.nodes.find((n) => n.id === id)!.label}"`)
      await hub.patchMeta(s, { mode: "build", buildScope: scope })
      await hub.note(s, scope.length ? `Snapshot taken. Build mode is on for ${scope.length} box${scope.length === 1 ? "" : "es"}.` : "Snapshot taken. Build mode is on: the agent can edit code now.", "success")
      const what = scope.length ? `Build only ${names.join(", ")}. The rest of the canvas is context: do not implement it.` : "Build it from the canvas and the decisions."
      const text = `The design is approved. ${what} First link every box you are building to code with canvas_update paths: existing files you find by searching the repo, or the paths where new code will go. Then implement one box at a time and keep edits focused.`
      void hub.send(p.sessionId, { text, shown: scope.length ? `Build ${names.join(", ")}` : "Build from this design", selection: scope }).catch((err: Error) => hub.emit("error", { sessionId: p.sessionId, message: err.message }))
      return true
    },
    "boxes.links": async (p) => {
      const s = await hub.load(p.sessionId)
      return boxLinks(s.projectPath, extractGraph(s.elements))
    },
    "review.get": (p) => hub.review.get(p.sessionId, p.since === "review" ? "review" : "all", p.scope === "all" ? "all" : "agent"),
    "review.add": (p) => hub.review.addComment(p.sessionId, p),
    "review.edit": (p) => hub.review.editComment(p.sessionId, p.id, p),
    "review.delete": (p) => hub.review.deleteComment(p.sessionId, p.id),
    "review.reply": (p) => hub.review.replyComment(p.sessionId, p.id, String(p.text ?? "")),
    "review.viewed": (p) => hub.review.setViewed(p.sessionId, String(p.path), !!p.viewed),
    "review.ignore": (p) => hub.review.setIgnored(p.sessionId, String(p.pattern), !!p.on),
    "review.reset": async (p) => hub.review.resetBase(await hub.load(p.sessionId)),
    "review.send": (p) => hub.review.send(p.sessionId, typeof p.note === "string" ? p.note : undefined),
    "settings.get": () => hub.settings(),
    "settings.set": (p) => hub.setSettings(p),
    "project.info": async (p) => getProject(p.projectId),
  }

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: opts.port,
    async fetch(req, srv) {
      const url = new URL(req.url)
      if (url.pathname === "/ws") {
        if (!originAllowed(req, opts.port, opts.devPort ? [opts.devPort] : [])) return new Response("Forbidden", { status: 403 })
        return srv.upgrade(req) ? undefined : new Response("Upgrade failed", { status: 400 })
      }
      if (url.pathname === "/healthz") return new Response("ok")
      if (!opts.staticDir) return new Response("Trellis API is running. Start the UI with `bun run dev`.", { status: 200 })
      let rel = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "")
      if (rel.endsWith("/") || rel === "") rel = "/index.html"
      let file = join(opts.staticDir, rel)
      if (!file.startsWith(opts.staticDir) || !existsSync(file) || file === opts.staticDir) file = join(opts.staticDir, "index.html")
      const ext = file.slice(file.lastIndexOf("."))
      const f = Bun.file(file)
      return new Response(f, { headers: { "content-type": MIME[ext] ?? "application/octet-stream", "cache-control": file.endsWith("index.html") ? "no-cache" : "public, max-age=3600" } })
    },
    websocket: {
      maxPayloadLength: 64 * 1024 * 1024,
      open(ws) {
        clients.add(ws)
      },
      close(ws) {
        clients.delete(ws)
      },
      async message(ws, raw) {
        let req: Rpc
        try {
          req = JSON.parse(String(raw))
        } catch {
          return
        }
        const h = handlers[req.method]
        if (!h) return void ws.send(JSON.stringify({ id: req.id, error: `Unknown method ${req.method}` }))
        try {
          const result = await h(req.params ?? {})
          ws.send(JSON.stringify({ id: req.id, result: result ?? null }))
        } catch (err) {
          ws.send(JSON.stringify({ id: req.id, error: (err as Error).message }))
        }
      },
    },
  })
  return server
}
