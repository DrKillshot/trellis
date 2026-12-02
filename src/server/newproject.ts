import { existsSync, mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { join, resolve } from "node:path"

export const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

/** Expands "~" and falls back to ~/Projects when no folder was chosen yet. */
export function baseDir(base?: string): string {
  const b = (base ?? "").trim()
  if (!b) return join(homedir(), "Projects")
  if (b === "~") return homedir()
  if (b.startsWith("~/")) return join(homedir(), b.slice(2))
  return resolve(b)
}

/** What creating `name` inside `base` would do, and why it cannot yet. */
export function checkNew(name: string, base?: string): { base: string; path: string; error: string | null } {
  const dir = baseDir(base)
  const path = join(dir, name.trim())
  let error: string | null = null
  if (!name.trim()) error = "Give the project a name."
  else if (!NAME_RE.test(name.trim())) error = "Use letters, numbers, dashes, dots and underscores, and start with a letter or number."
  else if (existsSync(path)) error = `A folder called ${name.trim()} already exists there. Pick another name or location.`
  else if (existsSync(dir) && !Bun.spawnSync(["test", "-d", dir]).success) error = "That location is not a folder."
  return { base: dir, path, error }
}

/** Makes the folder, and a git repository in it unless told not to. Returns its absolute path. */
export async function createProjectFolder(name: string, base: string | undefined, git: boolean): Promise<string> {
  const c = checkNew(name, base)
  if (c.error) throw new Error(c.error)
  mkdirSync(c.path, { recursive: true })
  if (git) {
    const p = Bun.spawn(["git", "init", "-q"], { cwd: c.path, stdout: "ignore", stderr: "pipe" })
    const err = await new Response(p.stderr).text()
    if ((await p.exited) !== 0) throw new Error(`The folder was created, but git init failed: ${err.trim() || "git is not available"}`)
  }
  return c.path
}
