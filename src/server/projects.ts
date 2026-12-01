import { existsSync } from "node:fs"
import { readdir, readFile, stat } from "node:fs/promises"
import { basename, join, resolve } from "node:path"
import type { ProjectInfo } from "../shared/types"
import { claudeProjectsDir, trellisHome } from "./paths"
import { readJson, writeJson } from "./store"

const registryFile = () => join(trellisHome(), "projects.json")

export const projectIdFor = (path: string) =>
  basename(path).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) +
  "-" +
  Bun.hash(path).toString(36).slice(0, 6)

async function readRegistry(): Promise<Record<string, ProjectInfo>> {
  return readJson(registryFile(), {})
}

export async function addProject(path: string, lastActiveAt = Date.now()): Promise<ProjectInfo> {
  const abs = resolve(path)
  const reg = await readRegistry()
  const id = projectIdFor(abs)
  const info: ProjectInfo = { id, name: basename(abs), path: abs, lastActiveAt: Math.max(lastActiveAt, reg[id]?.lastActiveAt ?? 0) }
  reg[id] = info
  await writeJson(registryFile(), reg)
  return info
}

/** Reads the working directory out of the first lines of a Claude Code session log. */
async function cwdOf(file: string): Promise<string | null> {
  try {
    const head = (await readFile(file, "utf8")).slice(0, 64_000)
    for (const line of head.split("\n")) {
      if (!line.includes('"cwd"')) continue
      try {
        const cwd = JSON.parse(line).cwd
        if (typeof cwd === "string") return cwd
      } catch {
        /* partial line */
      }
    }
  } catch {
    /* unreadable */
  }
  return null
}

/** Kanna-style discovery: every folder Claude Code has been used in. */
export async function discoverClaudeProjects(): Promise<ProjectInfo[]> {
  const root = claudeProjectsDir()
  if (!existsSync(root)) return []
  const found: ProjectInfo[] = []
  for (const dir of await readdir(root).catch(() => [] as string[])) {
    const full = join(root, dir)
    let files: string[] = []
    try {
      files = (await readdir(full)).filter((f) => f.endsWith(".jsonl"))
    } catch {
      continue
    }
    if (!files.length) continue
    let newest = 0
    let newestFile = ""
    for (const f of files) {
      const s = await stat(join(full, f)).catch(() => null)
      if (s && s.mtimeMs > newest) {
        newest = s.mtimeMs
        newestFile = f
      }
    }
    const cwd = await cwdOf(join(full, newestFile))
    if (!cwd || !existsSync(cwd)) continue
    found.push({ id: projectIdFor(cwd), name: basename(cwd), path: cwd, lastActiveAt: newest })
  }
  return found
}

export async function listProjects(): Promise<ProjectInfo[]> {
  const reg = await readRegistry()
  const merged = new Map<string, ProjectInfo>(Object.entries(reg).filter(([, p]) => existsSync(p.path)))
  for (const p of await discoverClaudeProjects()) {
    const have = merged.get(p.id)
    merged.set(p.id, have ? { ...have, lastActiveAt: Math.max(have.lastActiveAt, p.lastActiveAt) } : p)
  }
  return [...merged.values()].sort((a, b) => b.lastActiveAt - a.lastActiveAt)
}

export async function getProject(id: string): Promise<ProjectInfo | null> {
  return (await listProjects()).find((p) => p.id === id) ?? null
}

export async function touchProject(id: string) {
  const reg = await readRegistry()
  const p = reg[id] ?? (await getProject(id))
  if (!p) return
  reg[id] = { ...p, lastActiveAt: Date.now() }
  await writeJson(registryFile(), reg)
}
