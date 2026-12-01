import { existsSync } from "node:fs"
import type { ChangeReport, CheckState } from "../shared/types"
import type { Graph } from "../shared/graph"
import { matchesAny, normalizePath } from "../shared/globs"

async function git(cwd: string, args: string[]): Promise<string | null> {
  if (!existsSync(cwd)) return null
  try {
    const p = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "ignore" })
    const out = await new Response(p.stdout).text()
    return (await p.exited) === 0 ? out.trim() : null
  } catch {
    return null
  }
}

/** A cheap fingerprint of "what the code looks like right now". */
export async function snapshot(cwd: string): Promise<CheckState> {
  const head = await git(cwd, ["rev-parse", "HEAD"])
  const status = (await git(cwd, ["status", "--porcelain"])) ?? ""
  const dirty = status
    .split("\n")
    .map((l) => l.slice(3).trim())
    .filter(Boolean)
    .map((p) => (p.includes(" -> ") ? p.split(" -> ")[1]! : p))
    .map((p) => normalizePath(p.replace(/^"|"$/g, "")))
  return { head, dirty, at: Date.now() }
}

/** Files that differ between the last check and now (committed or not). */
export async function changedSince(cwd: string, last: CheckState | undefined): Promise<string[]> {
  if (!last) return []
  const now = await snapshot(cwd)
  const files = new Set<string>()
  if (last.head && now.head && last.head !== now.head) {
    const diff = await git(cwd, ["diff", "--name-only", `${last.head}..${now.head}`])
    for (const f of (diff ?? "").split("\n")) if (f.trim()) files.add(normalizePath(f))
  }
  // Dirty files that were not already dirty at the last check, or that moved on.
  for (const f of now.dirty) if (!last.dirty.includes(f)) files.add(f)
  for (const f of last.dirty) if (!now.dirty.includes(f)) files.add(f) // reverted or committed
  return [...files].sort()
}

export function mapToNodes(files: string[], graph: Graph): ChangeReport {
  const byNode: ChangeReport["byNode"] = []
  for (const n of graph.nodes) {
    if (!n.paths.length) continue
    const hit = files.filter((f) => matchesAny(n.paths, f))
    if (hit.length) byNode.push({ nodeId: n.id, label: n.label, files: hit })
  }
  return { total: files.length, files, byNode }
}
