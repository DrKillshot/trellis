import type { Hub, Runner, SessionState } from "./hub"
import { buildTools } from "./tools"

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** A scripted stand-in for Claude so the whole UI can be exercised without a login (TRELLIS_FAKE_AGENT=1). */
export const fakeRunner: Runner = async (hub: Hub, s: SessionState, input) => {
  const tools = buildTools(hub, s)
  const call = async (name: string, args: Record<string, unknown>, label: string) => {
    const def = tools.find((t) => t.name === name)!
    const id = crypto.randomUUID()
    await hub.putItem(s, { kind: "tool", id, at: Date.now(), name: `mcp__trellis__${name}`, label, status: "running", canvas: true })
    await sleep(350)
    const r = await def.run(args)
    const cur = s.transcript.find((i) => i.id === id)
    if (cur && cur.kind === "tool") await hub.putItem(s, { ...cur, status: r.text.startsWith("Error") ? "error" : "done", endedAt: Date.now() })
    return r
  }
  const say = async (text: string) => {
    await sleep(250)
    await hub.putItem(s, { kind: "assistant", id: crypto.randomUUID(), at: Date.now(), text })
  }
  const text = input.text.toLowerCase()
  const graph = hub.scene(s).graph()

  const chosen = input.text.match(/^I choose option (\w+)/)
  const decisionId = input.text.match(/decision_id "([^"]+)"/)?.[1]
  if (chosen && decisionId) {
    await call("record_decision", { decision_id: decisionId, title: "Park failing jobs", why: "Bad jobs stop blocking good ones and nothing is lost.", rejected: [{ key: chosen[1] === "A" ? "B" : "A", reason: "Retries forever and hides real bugs." }], revisit_if: "Failures become rare enough to retry inline.", rules: ["Failed jobs are parked after 3 tries."], consequences: ["Someone has to watch and drain the dead-letter queue.", "A bad job can no longer block the queue.", "Needs an alert on queue depth."] }, "Drafted the decision record")
    await say("Done. The chosen option is now part of the design and the other one is folded away. Edit the record and save it to the log when it reads right.")
    return
  }
  if (!graph.nodes.length) {
    await say("Here is a first sketch of how I read it. Tell me what's wrong by selecting boxes and adding them to the message.")
    await call("canvas_draw", { nodes: [{ label: "Client", shape: "ellipse" }, { label: "API", color: "blue", paths: ["src/api"] }, { label: "Queue", color: "orange" }, { label: "Worker", color: "blue", paths: ["src/worker"] }, { label: "Database", color: "green" }], edges: [{ from: "Client", to: "API", label: "POST" }, { from: "API", to: "Queue" }, { from: "Queue", to: "Worker" }, { from: "Worker", to: "Database", label: "writes" }] }, "Drew on the canvas")
    await call("update_summary", { context: "A client posts jobs to an API, which queues them for a worker that writes results to the database.", open_questions: ["What happens when a job keeps failing?"] }, "Updated the summary")
    return
  }
  if (/fail|retry|option|fork|choose|compare/.test(text)) {
    await say("This has real trade-offs, so here are two ways to handle it. Pick one and I'll fold the other away.")
    await call(
      "propose_options",
      {
        question: "What happens when a job keeps failing?",
        attach_to: "Worker",
        options: [
          { key: "A", title: "Dead-letter queue", note: "Park a job after 3 failed tries.", pros: ["Bad jobs never block good ones", "Nothing is lost"], cons: ["Needs someone to watch the queue"], nodes: [{ label: "Retry x3" }, { label: "Dead letters", color: "red" }], edges: [{ from: "Retry x3", to: "Dead letters", label: "still failing" }] },
          { key: "B", title: "Retry with backoff", note: "Retry with growing delays.", pros: ["Simple to build"], cons: ["A poison job loops forever", "Hides real bugs"], nodes: [{ label: "Backoff" }, { label: "Retry", dashed: true }], edges: [{ from: "Backoff", to: "Retry" }] },
        ],
      },
      "Drew the options",
    )
    return
  }
  await say(input.selection.length ? `I see ${input.selection.length} selected box${input.selection.length === 1 ? "" : "es"}. In the real thing I would reason about them here; the fake agent just adds a note.` : "Noted. (This is the scripted stand-in agent: ask about a failure or options to see a fork.)")
  await call("canvas_note", { text: "Open: who watches the failures?", near: "Worker" }, "Added a note")
}
