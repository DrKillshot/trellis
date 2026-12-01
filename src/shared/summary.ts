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

export function summaryMarkdown(p: SummaryParts): string {
  const out: string[] = []
  out.push(`# ${p.title}: design summary`, "")
  out.push(`_Assembled from the diagram and ${p.decisions.length} decision${p.decisions.length === 1 ? "" : "s"} · ${p.date}_`, "")
  out.push("## Context", "", p.context, "")
  out.push("## Diagram", "", "```mermaid", p.mermaid, "```", "")
  out.push("## Decisions", "")
  if (!p.decisions.length) {
    out.push("No decisions recorded.", "")
  } else {
    out.push("| ID | Chosen | Rejected, and why | Revisit if |", "| --- | --- | --- | --- |")
    for (const d of p.decisions) {
      const rej = d.rejected.map((r) => `${r.title}: ${r.reason}`).join(" ")
      out.push(`| ${d.id} | ${cell(d.chosen.title)} | ${cell(rej || "None")} | ${cell(d.revisitIf || "None")} |`)
    }
    out.push("")
  }
  if (p.rules.length) out.push("## Rules", "", ...p.rules.map((r) => `- ${r}`), "")
  if (p.openQuestions.length) out.push("## Open questions", "", ...p.openQuestions.map((r) => `- ${r}`), "")
  return out.join("\n").trimEnd() + "\n"
}

/** Project-wide decision log. */
export function decisionsMarkdown(project: string, decisions: Decision[]): string {
  const out = [`# Decisions: ${project}`, ""]
  if (!decisions.length) out.push("No decisions yet.")
  for (const d of [...decisions].sort((a, b) => b.seq - a.seq)) {
    out.push(`## ${d.id} · ${d.title}`, "", `**Question:** ${d.question}`, "", `**Chosen:** ${d.chosen.title}`, "", `**Why:** ${d.why}`, "")
    if (d.rejected.length) {
      out.push("**Rejected:**", "", ...d.rejected.map((r) => `- ${r.title}: ${r.reason}`), "")
    }
    if (d.revisitIf) out.push(`**Revisit if:** ${d.revisitIf}`, "")
  }
  return out.join("\n").trimEnd() + "\n"
}
