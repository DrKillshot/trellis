import type { Decision, SessionSummary } from "./types"
import { extractGraph, toMermaid, type Graph } from "./graph"
import type { El } from "./types"

export interface SummaryParts {
  title: string
  date: string
  context: string
  mermaid: string
  decisions: Decision[]
  rules: string[]
  openQuestions: string[]
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ")

export function buildSummaryParts(input: {
  title: string
  date: string
  summary?: SessionSummary
  elements: El[]
  decisions: Decision[]
  graph?: Graph
}): SummaryParts {
  const graph = input.graph ?? extractGraph(input.elements)
  const rules = [...(input.summary?.rules ?? [])]
  for (const d of input.decisions) for (const r of d.rules) if (!rules.includes(r)) rules.push(r)
  return {
    title: input.title,
    date: input.date,
    context: input.summary?.context?.trim() || "No context recorded for this session yet.",
    mermaid: toMermaid(graph),
    decisions: input.decisions,
    rules,
    openQuestions: input.summary?.openQuestions ?? [],
  }
}

const lines = (xs: string[] | undefined) => (xs ?? []).map((x) => x.trim()).filter(Boolean)

/** One decision as markdown: the options considered with pros and cons, the choice and why, the consequences. */
function decisionBlock(d: Decision, heading: string): string[] {
  const out = [`${heading} ${d.id} · ${d.title}`, ""]
  if (d.question) out.push(`**Question:** ${d.question}`, "")
  const opts = d.options?.length ? d.options : [d.chosen, ...d.rejected].map((o) => ({ key: o.key, title: o.title, pros: [], cons: [] }))
  out.push("**Options considered**", "")
  for (const o of opts) {
    const chosen = o.key === d.chosen.key
    out.push(`**${o.key} · ${o.title}${chosen ? " (chosen)" : ""}**`, "")
    const pros = lines(o.pros)
    const cons = lines(o.cons)
    const why = d.rejected.find((r) => r.key === o.key)?.reason
    if (pros.length || cons.length) out.push(...pros.map((x) => `- Pro: ${x}`), ...cons.map((x) => `- Con: ${x}`))
    if (!chosen && why) out.push(`- Why not: ${why}`)
    out.push("")
  }
  out.push(`**Chosen:** ${d.chosen.key} · ${d.chosen.title}. ${d.why}`, "")
  const cons = lines(d.consequences)
  if (cons.length) out.push("**Consequences**", "", ...cons.map((c) => `- ${c}`), "")
  if (d.revisitIf) out.push(`**Revisit if:** ${d.revisitIf}`, "")
  return out
}

export function summaryMarkdown(p: SummaryParts): string {
  const out: string[] = []
  out.push(`# ${p.title}: design summary`, "")
  out.push(`_Assembled from the diagram and ${p.decisions.length} decision${p.decisions.length === 1 ? "" : "s"} · ${p.date}_`, "")
  out.push("## Context", "", p.context, "")
  out.push("## Diagram", "", "```mermaid", p.mermaid, "```", "")
  out.push("## Decisions", "")
  if (!p.decisions.length) out.push("No decisions recorded.", "")
  for (const d of p.decisions) out.push(...decisionBlock(d, "###"))
  if (p.rules.length) out.push("## Rules", "", ...p.rules.map((r) => `- ${r}`), "")
  if (p.openQuestions.length) out.push("## Open questions", "", ...p.openQuestions.map((r) => `- ${r}`), "")
  return out.join("\n").trimEnd() + "\n"
}

/** Project-wide decision log. */
export function decisionsMarkdown(project: string, decisions: Decision[]): string {
  const out = [`# Decisions: ${project}`, ""]
  if (!decisions.length) out.push("No decisions yet.")
  for (const d of [...decisions].sort((a, b) => b.seq - a.seq)) out.push(...decisionBlock(d, "##"))
  return out.join("\n").trimEnd() + "\n"
}
