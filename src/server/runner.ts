import { createSdkMcpServer, query, tool, type CanUseTool, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk"
import { relative, isAbsolute } from "node:path"
import { describeGraph, extractGraph } from "../shared/graph"
import { matchesAny, normalizePath } from "../shared/globs"
import type { TranscriptItem } from "../shared/types"
import type { Hub, Runner, SessionState } from "./hub"
import { systemPrompt } from "./prompt"
import { buildTools } from "./tools"
import { getProject } from "./projects"
import { changedNames, snapshotTree } from "./review"

const READ_ONLY = new Set(["Read", "Glob", "Grep", "LS", "WebSearch", "WebFetch", "TodoWrite", "NotebookRead", "Task", "ToolSearch"])
const WRITES = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"])

type ToolItem = Extract<TranscriptItem, { kind: "tool" }>

const short = (s: string, n = 90) => (s.length > n ? s.slice(0, n - 1) + "…" : s)

function relPath(cwd: string, p: unknown): string | undefined {
  if (typeof p !== "string") return undefined
  return normalizePath(isAbsolute(p) ? relative(cwd, p) : p)
}

function describeTool(name: string, input: Record<string, any>, cwd: string): Pick<ToolItem, "label" | "detail" | "canvas" | "file" | "added" | "removed"> {
  const file = relPath(cwd, input.file_path ?? input.path ?? input.notebook_path)
  if (name.startsWith("mcp__trellis__")) {
    const n = name.slice("mcp__trellis__".length)
    const labels: Record<string, string> = {
      canvas_read: "Read the canvas",
      canvas_screenshot: "Looked at the canvas",
      canvas_draw: "Drew on the canvas",
      canvas_connect: "Connected boxes",
      canvas_note: "Added a note",
      canvas_update: "Updated a box",
      canvas_remove: "Removed from the canvas",
      canvas_tidy: "Arranged the canvas",
      propose_options: "Drew the options",
      record_decision: "Drafted the decision record",
      update_summary: "Updated the summary",
      review_reply: "Replied to a review comment",
    }
    return { label: labels[n] ?? n, canvas: true }
  }
  switch (name) {
    case "Read":
      return { label: `Read ${file ?? "file"}`, canvas: false, file }
    case "Edit": {
      const added = String(input.new_string ?? "").split("\n").length
      const removed = String(input.old_string ?? "").split("\n").length
      return { label: `Edited ${file ?? "file"}`, canvas: false, file, added, removed }
    }
    case "MultiEdit":
      return { label: `Edited ${file ?? "file"}`, canvas: false, file }
    case "Write":
      return { label: `Wrote ${file ?? "file"}`, canvas: false, file, added: String(input.content ?? "").split("\n").length }
    case "Grep":
      return { label: `Searched for ${short(String(input.pattern ?? ""), 50)}`, canvas: false }
    case "Glob":
      return { label: `Listed ${short(String(input.pattern ?? "files"), 50)}`, canvas: false }
    case "Bash":
      return { label: `Ran ${short(String(input.command ?? ""), 70)}`, detail: String(input.command ?? ""), canvas: false }
    case "WebSearch":
      return { label: `Searched the web for ${short(String(input.query ?? ""), 50)}`, canvas: false }
    case "WebFetch":
      return { label: `Fetched ${short(String(input.url ?? ""), 60)}`, canvas: false }
    default:
      return { label: name.replace(/^mcp__/, "").replace(/__/g, " · "), canvas: false }
  }
}

function resultText(content: unknown): string {
  if (typeof content === "string") return content
  if (Array.isArray(content)) return content.map((c) => (c && typeof c === "object" && "text" in c ? String((c as any).text) : "")).join("\n")
  return ""
}

export const claudeRunner: Runner = async (hub: Hub, s: SessionState, input) => {
  const project = await getProject(s.meta.projectId)
  const defs = buildTools(hub, s)
  const server = createSdkMcpServer({
    name: "trellis",
    version: "0.1.0",
    tools: defs.map((d) =>
      tool(d.name, d.description, d.schema as any, async (args: unknown) => {
        const r = await d.run(args)
        const content: any[] = [{ type: "text", text: r.text }]
        if (r.imageBase64) content.push({ type: "image", data: r.imageBase64, mimeType: "image/png" })
        return { content }
      }),
    ),
  })

  const canUseTool: CanUseTool = async (toolName, toolInput, opts) => {
    if (toolName.startsWith("mcp__trellis__") || READ_ONLY.has(toolName)) return { behavior: "allow", updatedInput: toolInput }
    const writes = WRITES.has(toolName)
    // Design mode keeps code edits off whatever the permission setting says: it is the mode, not a prompt.
    if (s.meta.mode === "design" && writes) return { behavior: "deny", message: "Design mode: code edits are off. Tell the engineer to press 'Build from this' when the design is ready." }
    if (s.meta.permissions === "skip") return { behavior: "allow", updatedInput: toolInput }
    const requestId = crypto.randomUUID()
    const d = describeTool(toolName, toolInput, s.projectPath)
    await hub.putItem(s, { kind: "permission", id: requestId, at: Date.now(), requestId, tool: toolName, summary: d.detail ?? d.label, status: "pending" })
    await hub.patchMeta(s, { status: "waiting" })
    const allowed = await new Promise<boolean>((resolve) => {
      s.permissionWaiters.set(requestId, resolve)
      opts.signal.addEventListener("abort", () => resolve(false), { once: true })
    })
    await hub.patchMeta(s, { status: "running" })
    return allowed ? { behavior: "allow", updatedInput: toolInput } : { behavior: "deny", message: "The engineer declined this action." }
  }

  const graph = extractGraph(s.elements)
  const context = s.elements.length ? `\n\n[Canvas right now]\n${describeGraph(graph, input.selection)}` : ""
  const scopeNames = (s.meta.buildScope ?? []).map((id) => graph.nodes.find((n) => n.id === id)?.label).filter(Boolean)
  const scopeLine = s.meta.mode === "build" && scopeNames.length ? ` Build scope: only ${scopeNames.map((n) => `"${n}"`).join(", ")}; leave the other boxes alone.` : ""
  const modeLine = `\n\n[Mode: ${s.meta.mode}${s.meta.mode === "build" ? ` — build mode is ON now. You may edit code and run commands. Ignore any earlier statement in this conversation that code edits are off.${scopeLine}` : " — code edits are off."}]`
  // A slash command goes through untouched: anything appended would become its arguments.
  const isSlash = /^\/[a-z][\w:.-]*(\s|$)/i.test(input.text.trim()) && !input.imageBase64
  const text = isSlash ? input.text.trim() : (input.text || "(selection only)") + context + modeLine
  const prompt: string | AsyncIterable<SDKUserMessage> = input.imageBase64
    ? (async function* () {
        yield {
          type: "user",
          parent_tool_use_id: null,
          message: {
            role: "user",
            content: [
              { type: "image", source: { type: "base64", media_type: "image/png", data: input.imageBase64! } },
              { type: "text", text },
            ],
          },
        } as SDKUserMessage
      })()
    : text

  const stream = query({
    prompt,
    options: {
      cwd: s.projectPath,
      ...(s.meta.started && !s.meta.fresh ? { resume: s.meta.agentId ?? s.meta.id } : { sessionId: s.meta.agentId ?? s.meta.id }),
      ...(s.meta.model && s.meta.model !== "default" ? { model: s.meta.model } : {}),
      systemPrompt: { type: "preset", preset: "claude_code", append: systemPrompt(s.meta.mode, project?.name ?? "project") },
      settingSources: ["user", "project", "local"],
      mcpServers: { trellis: server },
      canUseTool,
      abortController: s.abort,
    },
  })

  const tools = new Map<string, string>() // tool_use id -> name
  const files = new Map<string, string>() // tool_use id -> file it edits
  const bashBefore = new Map<string, Promise<string | null>>() // tool_use id -> tree before the command
  let activityTimer: Timer | undefined
  for await (const msg of stream) {
    if (msg.type === "assistant") {
      const blocks = msg.message.content as any[]
      for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i]
        if (b.type === "text" && String(b.text).trim()) {
          await hub.putItem(s, { kind: "assistant", id: `${msg.uuid}:${i}`, at: Date.now(), text: b.text })
        } else if (b.type === "tool_use") {
          tools.set(b.id, b.name)
          const d = describeTool(b.name, b.input ?? {}, s.projectPath)
          await hub.putItem(s, { kind: "tool", id: b.id, at: Date.now(), name: b.name, status: "running", ...d })
          if (WRITES.has(b.name) && d.file) files.set(b.id, d.file)
          if (b.name === "Bash") bashBefore.set(b.id, snapshotTree(s.projectPath))
          if (WRITES.has(b.name) && d.file) {
            const nodes = extractGraph(s.elements).nodes.filter((n) => n.paths.length && matchesAny(n.paths, d.file!))
            clearTimeout(activityTimer)
            hub.emit("activity", { sessionId: s.meta.id, nodeIds: nodes.map((n) => n.id), files: [d.file], warnings: nodes.length ? [] : [`${d.file} is not linked to any box`] })
          }
        }
      }
    } else if (msg.type === "user") {
      const content = msg.message.content
      if (Array.isArray(content)) {
        for (const b of content as any[]) {
          if (b.type === "tool_result" && tools.has(b.tool_use_id)) {
            const cur = s.transcript.find((i) => i.id === b.tool_use_id)
            if (cur && cur.kind === "tool") {
              await hub.putItem(s, { ...cur, status: b.is_error ? "error" : "done", endedAt: Date.now(), detail: cur.detail ?? (b.is_error ? short(resultText(b.content), 300) : undefined) })
            }
            if (files.has(b.tool_use_id)) await hub.review.touch(s, [files.get(b.tool_use_id)!])
            if (bashBefore.has(b.tool_use_id)) {
              const before = await bashBefore.get(b.tool_use_id)!
              const after = before ? await snapshotTree(s.projectPath) : null
              if (before && after && before !== after) await hub.review.touch(s, await changedNames(s.projectPath, before, after))
              bashBefore.delete(b.tool_use_id)
            }
            if (WRITES.has(tools.get(b.tool_use_id)!) || tools.get(b.tool_use_id) === "Bash") hub.review.dirty(s)
            if (WRITES.has(tools.get(b.tool_use_id)!)) {
              clearTimeout(activityTimer)
              activityTimer = setTimeout(() => hub.emit("activity", { sessionId: s.meta.id, nodeIds: [], files: [], warnings: [] }), 1800)
            }
          }
        }
      }
    } else if (msg.type === "result") {
      await hub.addUsage(s, { costUsd: msg.total_cost_usd, usage: msg.usage as any, turns: msg.num_turns, ms: msg.duration_ms })
      if (msg.subtype !== "success") throw new Error(("errors" in msg && Array.isArray(msg.errors) && msg.errors[0]) || "The run ended with an error")
    }
  }
}
