import { existsSync } from "node:fs"
import type { BoxLink } from "../shared/types"
import { matchesAny, normalizePath } from "../shared/globs"
import type { Graph } from "../shared/graph"

async function listFiles(cwd: string): Promise<string[]> {
  if (!existsSync(cwd)) return []
  try {
    const p = Bun.spawn(["git", "ls-files", "-co", "--exclude-standard"], { cwd, stdout: "pipe", stderr: "ignore" })
    const out = await new Response(p.stdout).text()
    if ((await p.exited) !== 0) return []
    return out.split("\n").filter(Boolean).map(normalizePath)
  } catch {
    return []
  }
}

/** For every box: which paths it is linked to and how many real files they match right now. */
export async function boxLinks(cwd: string, graph: Graph): Promise<BoxLink[]> {
  const files = graph.nodes.some((n) => n.paths.length) ? await listFiles(cwd) : []
  return graph.nodes
    .filter((n) => !n.proposal && !n.frameId)
    .map((n) => {
      const hit = n.paths.length ? files.filter((f) => matchesAny(n.paths, f)) : []
      return { id: n.id, label: n.label, paths: n.paths, matched: hit.length, sample: hit.slice(0, 5) }
    })
}
