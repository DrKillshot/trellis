import { z } from "zod"
import { COLOR_NAMES } from "../shared/elements"
import { describeGraph } from "../shared/graph"
import type { DecisionOption, RecordFields } from "../shared/types"
import type { Hub, SessionState } from "./hub"

export interface ToolResult {
  text: string
  imageBase64?: string
}
export interface ToolDef {
  name: string
  description: string
  schema: z.ZodRawShape
  run: (args: any) => Promise<ToolResult>
}

const node = z.object({
  label: z.string().min(1).describe("Short name shown in the box"),
  color: z.enum(COLOR_NAMES as [string, ...string[]]).optional().describe("blue=service, green=data store, orange=external/queue, purple=ui, red=risk, gray=default"),
  shape: z.enum(["rectangle", "ellipse", "diamond"]).optional().describe("rectangle by default; ellipse for actors/users; diamond for decisions"),
  dashed: z.boolean().optional().describe("Dashed outline for things that do not exist yet or are optional"),
  paths: z.array(z.string()).optional().describe("Optional code paths or globs this box maps to, relative to the repo"),
  icon: z.string().optional().describe("Optional icon for infrastructure boxes: database, cache, queue, load balancer, cdn, dns, auth, mobile, web app, cloud, object storage... Omit for ordinary boxes. Unknown names fall back to a plain box."),
})
const edge = z.object({
  from: z.string().describe("Label (or id) of the source box"),
  to: z.string().describe("Label (or id) of the target box"),
  label: z.string().optional().describe("Short verb or payload on the arrow"),
  dashed: z.boolean().optional(),
})

/** The canvas tools. The Claude runner wraps them as MCP tools; the fake agent calls them directly. */
export function buildTools(hub: Hub, s: SessionState): ToolDef[] {
  const edit = async (fn: (sc: ReturnType<Hub["scene"]>) => string): Promise<ToolResult> => {
    const sc = hub.scene(s)
    try {
      const text = fn(sc)
      await hub.commit(s, sc)
      return { text }
    } catch (err) {
      return { text: `Error: ${(err as Error).message}` }
    }
  }

  return [
    {
      name: "canvas_read",
      description: "Read the shared canvas as text: every box (with id, label, linked code paths), every arrow, notes, and which boxes the user has selected. Call this before editing or when the user says 'this' or 'these'.",
      schema: {},
      run: async () => ({ text: describeGraph(hub.scene(s).graph(), s.selection) }),
    },
    {
      name: "canvas_screenshot",
      description: "Take a picture of what the user sees on the canvas. Use it when layout or grouping matters.",
      schema: {},
      run: async () => {
        const png = await hub.screenshot(s.meta.id, s.selection)
        return png ? { text: "Screenshot of the canvas.", imageBase64: png } : { text: "No screenshot available (the browser is not connected). Use canvas_read instead." }
      },
    },
    {
      name: "canvas_draw",
      description:
        "Add boxes and arrows to the canvas. Positions are chosen for you: never give coordinates. Boxes whose label already exists are skipped. Arrows can connect new boxes to existing ones by label. Use `near` to place the new group beside an existing box.",
      schema: { nodes: z.array(node).max(40), edges: z.array(edge).max(80).default([]), near: z.string().optional() },
      run: (a) => edit((sc) => sc.draw(a.nodes, a.edges ?? [], a.near).text),
    },
    {
      name: "canvas_connect",
      description: "Add arrows between boxes that are already on the canvas.",
      schema: { edges: z.array(edge).min(1).max(40) },
      run: (a) => edit((sc) => sc.connect(a.edges)),
    },
    {
      name: "canvas_note",
      description: "Add a sticky note: an open question, a rule, or a caveat. Keep it under 20 words.",
      schema: { text: z.string().min(1), near: z.string().optional().describe("Box to place the note under") },
      run: (a) => edit((sc) => sc.note(a.text, a.near)),
    },
    {
      name: "canvas_update",
      description: "Rename or restyle a box, or link it to code paths.",
      schema: { box: z.string(), label: z.string().optional(), color: z.enum(COLOR_NAMES as [string, ...string[]]).optional(), dashed: z.boolean().optional(), paths: z.array(z.string()).optional(), icon: z.string().optional().describe("Icon name, or \"none\" to remove it") },
      run: (a) => edit((sc) => sc.update(a.box, { label: a.label, color: a.color, dashed: a.dashed, paths: a.paths, icon: a.icon })),
    },
    {
      name: "canvas_remove",
      description: "Delete a box (and its arrows), a note, or one arrow. Use a label or id. For an arrow use its id from canvas_read, or write it as \"From -> To\" with the two box labels.",
      schema: { target: z.string() },
      run: (a) => edit((sc) => sc.remove(a.target)),
    },
    {
      name: "canvas_tidy",
      description: "Re-arrange the whole diagram left to right. Only call this if the layout got messy.",
      schema: {},
      run: () => edit((sc) => sc.tidy()),
    },
    {
      name: "propose_options",
      description:
        "Fork the design. Draws each option inside its own frame on the canvas and shows the user a decision card. After this call STOP and wait: the user picking a card is the approval. Use 2 to 3 options. Each option has a short title, one line on the trade-off, and a small diagram (2 to 6 boxes).",
      schema: {
        question: z.string().describe("The decision, as a question"),
        options: z
          .array(z.object({ key: z.string().describe("A, B, C…"), title: z.string(), note: z.string().describe("One line: what this option is"), pros: z.array(z.string()).min(1).max(4).describe("Real advantages, each a short phrase"), cons: z.array(z.string()).min(1).max(4).describe("Real disadvantages and risks, each a short phrase. Every option has some."), nodes: z.array(node).min(1).max(8), edges: z.array(edge).default([]) }))
          .min(2)
          .max(4),
        attach_to: z.string().optional().describe("Existing box the options hang off, so they are drawn next to it"),
      },
      run: async (a) => {
        const itemId = crypto.randomUUID()
        const sc = hub.scene(s)
        try {
          sc.proposeOptions(itemId, a.options, a.attach_to)
        } catch (err) {
          return { text: `Error: ${(err as Error).message}` }
        }
        await hub.commit(s, sc)
        const options: DecisionOption[] = a.options.map((o: DecisionOption) => ({ key: o.key, title: o.title, note: o.note, pros: o.pros ?? [], cons: o.cons ?? [] }))
        await hub.putItem(s, { kind: "decision", id: itemId, at: Date.now(), question: a.question, options, status: "open" })
        return { text: `Options drawn and shown to the user (decision_id ${itemId}). Stop now and wait for their choice.` }
      },
    },
    {
      name: "record_decision",
      description:
        "After the user has chosen an option: promote the chosen option's diagram into the design, fold the rejected options into one-line frames, and draft the decision record for the user to edit and save. Give honest one-line reasons for every rejected option, the consequences of the choice, and when it would be worth revisiting.",
      schema: {
        decision_id: z.string(),
        title: z.string().describe("Short name, e.g. 'Dead-letter queue for failed jobs'"),
        why: z.string().describe("Why the chosen option won, 1 to 2 sentences"),
        rejected: z.array(z.object({ key: z.string(), reason: z.string() })),
        revisit_if: z.string().describe("The condition under which this should be reconsidered"),
        rules: z.array(z.string()).default([]).describe("Rules the implementation must follow because of this decision"),
        consequences: z.array(z.string()).min(1).max(6).describe("What follows from this choice for the code, operations and future work, good and bad. One short sentence each."),
      },
      run: async (a) => {
        const item = s.transcript.find((i) => i.id === a.decision_id)
        if (!item || item.kind !== "decision" || !item.chosenKey) return { text: "Error: that decision has not been chosen yet." }
        const chosen = item.options.find((o) => o.key === item.chosenKey)!
        const sc = hub.scene(s)
        const reasons = new Map<string, string>(a.rejected.map((r: { key: string; reason: string }) => [r.key, r.reason]))
        const { snapshots } = sc.resolveOptions(item.id, item.chosenKey, reasons)
        for (const snap of snapshots) await hub.saveOptionSnapshot(s, item.id, snap.key, snap.elements)
        await hub.commit(s, sc)
        const fields: RecordFields = {
          why: a.why,
          rejected: item.options
            .filter((o) => o.key !== item.chosenKey)
            .map((o) => ({ key: o.key, title: o.title, reason: reasons.get(o.key) ?? "" })),
          revisitIf: a.revisit_if,
          rules: a.rules ?? [],
          consequences: a.consequences ?? [],
          options: item.options.map((o) => ({ key: o.key, title: o.title, pros: o.pros ?? [], cons: o.cons ?? [] })),
        }
        await hub.putItem(s, {
          kind: "record",
          id: crypto.randomUUID(),
          at: Date.now(),
          decisionKey: item.id,
          title: a.title,
          chosen: { key: chosen.key, title: chosen.title },
          fields,
          status: "draft",
        })
        return { text: "Decision record drafted. The user will edit and save it. Continue the design from the chosen option (connect it, add detail)." }
      },
    },
    {
      name: "review_reply",
      description: "Answer one code-review comment from the engineer. Call it once for every comment id in a review, after you have dealt with it. addressed=true means you changed the code; false means you are explaining or disagreeing.",
      schema: { comment_id: z.string(), reply: z.string().min(1).describe("One or two plain sentences: what you changed, or why not"), addressed: z.boolean() },
      run: async (a) => ((await hub.review.agentReply(s, a.comment_id, a.reply, a.addressed)) ? { text: "Reply recorded." } : { text: `Error: no comment with id ${a.comment_id}.` }),
    },
    {
      name: "update_summary",
      description: "Keep the session summary current: the context in 2 to 4 sentences, standing rules, and open questions. Update it whenever the design meaningfully changes. The user can export it as markdown.",
      schema: { context: z.string().optional(), rules: z.array(z.string()).optional(), open_questions: z.array(z.string()).optional() },
      run: async (a) => {
        await hub.setSummary(s, { ...(a.context !== undefined ? { context: a.context } : {}), ...(a.rules ? { rules: a.rules } : {}), ...(a.open_questions ? { openQuestions: a.open_questions } : {}) })
        return { text: "Summary updated." }
      },
    },
  ]
}
