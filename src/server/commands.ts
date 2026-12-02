import { query } from "@anthropic-ai/claude-agent-sdk"
import type { SlashCommandInfo } from "../shared/types"

/** Commands that make no sense inside Trellis (it has its own model picker, sessions, and canvas) or would break the session. */
const HIDDEN = new Set(["clear", "color", "focus", "config", "output-style", "rename", "model", "design", "design-sync", "team-onboarding", "init", "list-agents", "fast"])

const FAKE: SlashCommandInfo[] = [
  { name: "usage", description: "Show session cost and token usage", argumentHint: "", builtin: true },
  { name: "context", description: "Show how much of the context window is used", argumentHint: "", builtin: true },
  { name: "compact", description: "Summarize the conversation to free up context", argumentHint: "<optional instructions>", builtin: true },
  { name: "simplify", description: "Review changed code for reuse and quality", argumentHint: "<target>" },
]

const cache = new Map<string, { at: number; list: Promise<SlashCommandInfo[]> }>()
const TTL = 5 * 60_000

/** Asks Claude Code which slash commands and skills this project has. Cached; the first call takes a few seconds. */
export function listCommands(projectPath: string, force = false): Promise<SlashCommandInfo[]> {
  if (process.env.TRELLIS_FAKE_AGENT === "1") return Promise.resolve(FAKE)
  const hit = cache.get(projectPath)
  if (hit && !force && Date.now() - hit.at < TTL) return hit.list
  const list = (async () => {
    const never = (async function* () {
      await new Promise(() => {})
    })()
    const q = query({ prompt: never as never, options: { cwd: projectPath, settingSources: ["user", "project", "local"] } })
    try {
      const all = await Promise.race([q.supportedCommands(), new Promise<never>((_, rej) => setTimeout(() => rej(new Error("Claude Code did not answer in time")), 30_000))])
      const seen = new Set<string>()
      return all
        .filter((c) => !HIDDEN.has(c.name) && !seen.has(c.name) && seen.add(c.name))
        .map((c) => ({ name: c.name, description: c.description ?? "", argumentHint: c.argumentHint ?? "", builtin: !!c.builtin }))
        .sort((a, b) => Number(!!b.builtin) - Number(!!a.builtin) || a.name.localeCompare(b.name))
    } finally {
      q.close()
    }
  })()
  cache.set(projectPath, { at: Date.now(), list })
  list.catch(() => cache.delete(projectPath))
  return list
}
