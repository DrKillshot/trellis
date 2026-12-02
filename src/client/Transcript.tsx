import { useEffect, useRef, useState } from "react"
import { formatDuration } from "../shared/time"
import type { TranscriptItem } from "../shared/types"
import { Canvas as CanvasIcon, Check, Chevron, File, Pencil, Search, Target, Terminal, X } from "./icons"
import { Md } from "./Markdown"
import { useStore } from "./store"
import { flushCanvas } from "./canvasBridge"
import { client } from "./ws"
import { cx } from "./util"

type Tool = Extract<TranscriptItem, { kind: "tool" }>
type Block = { type: "item"; item: TranscriptItem } | { type: "run"; tools: Tool[] }

function group(items: TranscriptItem[]): Block[] {
  const out: Block[] = []
  for (const item of items) {
    if (item.kind === "tool") {
      const last = out[out.length - 1]
      if (last?.type === "run") last.tools.push(item)
      else out.push({ type: "run", tools: [item] })
    } else out.push({ type: "item", item })
  }
  return out
}

function ToolIcon({ t }: { t: Tool }) {
  if (t.status === "running") return <span className="spin" />
  if (t.status === "error") return <X />
  if (t.canvas) return <CanvasIcon />
  if (t.name === "Bash") return <Terminal />
  if (t.name === "Grep" || t.name === "Glob") return <Search />
  if (t.name === "Edit" || t.name === "Write" || t.name === "MultiEdit") return <Pencil />
  return <File />
}

function ToolRow({ t }: { t: Tool }) {
  return (
    <div className={cx("tool", t.canvas && "canvas", t.status === "error" && "error")} title={t.detail}>
      <ToolIcon t={t} />
      <span className="lbl">{t.label}</span>
      {t.added ? <span className="diff add">+{t.added}</span> : null}
      {t.removed ? <span className="diff rem">−{t.removed}</span> : null}
    </div>
  )
}

function Run({ tools }: { tools: Tool[] }) {
  const running = tools.some((t) => t.status === "running")
  const [open, setOpen] = useState(false)
  const end = Math.max(...tools.map((t) => t.endedAt ?? t.at))
  const current = tools.filter((t) => t.status === "running").at(-1)
  const label = running ? "Working…" : `Worked for ${formatDuration(end - tools[0]!.at)}`
  // Collapsed by default: the steps are there if you want them, but the chat stays readable.
  return (
    <div className={cx("fold", open && "open")}>
      <button className="fold-head" onClick={() => setOpen(!open)}>
        {running && <span className="spin" />}
        {label}
        {running && current && !open && <span className="muted" style={{ opacity: 0.7 }}>· {current.label}</span>}
        <Chevron />
      </button>
      {open && <div className="fold-body">{tools.map((t) => <ToolRow key={t.id} t={t} />)}</div>}
    </div>
  )
}

function DecisionCard({ item, sessionId, busy }: { item: Extract<TranscriptItem, { kind: "decision" }>; sessionId: string; busy: boolean }) {
  const toast = useStore((s) => s.toast)
  const chosen = item.status === "chosen"
  return (
    <div className="card">
      <div className="eyebrow"><Target /> Decision {chosen ? "· chosen" : "· waiting for you"}</div>
      <h4>{item.question}</h4>
      <div className="options">
        {item.options.map((o) => (
          <button key={o.key} className={cx("option", item.chosenKey === o.key && "chosen")} disabled={chosen || busy} onClick={() => flushCanvas().then(() => client.call("decision.choose", { sessionId, itemId: item.id, key: o.key })).catch((e) => toast(e.message))}>
            <span className="key">{o.key}</span>
            <span>
              <div className="ot">{o.title}</div>
              <div className="on">{o.note}</div>
              {(o.pros?.length || o.cons?.length) ? (
                <ul className="proscons">
                  {o.pros?.map((x, i) => <li key={`p${i}`} className="pro">{x}</li>)}
                  {o.cons?.map((x, i) => <li key={`c${i}`} className="con">{x}</li>)}
                </ul>
              ) : null}
            </span>
          </button>
        ))}
      </div>
      {!chosen && <div className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>Picking one is the approval. The other options are kept, folded on the canvas, with the reason.</div>}
    </div>
  )
}

function RecordRow({ item }: { item: Extract<TranscriptItem, { kind: "record" }> }) {
  return (
    <div className="rec-row">
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="eyebrow" style={{ marginBottom: 0 }}>Decision record {item.savedId ? <span className="badge ok">{item.savedId}</span> : <span className="badge">draft</span>}</div>
        <div style={{ fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.title}</div>
      </div>
      <button className="btn sm" onClick={() => useStore.setState({ reviewing: item.id })}>{item.status === "saved" ? "View" : "Review"}</button>
    </div>
  )
}

function PermissionCard({ item, sessionId }: { item: Extract<TranscriptItem, { kind: "permission" }>; sessionId: string }) {
  const respond = (allow: boolean) => client.call("permission.respond", { sessionId, requestId: item.requestId, allow })
  return (
    <div className="perm-box"><div className="card perm">
      <div className="grow">
        <div className="eyebrow" style={{ marginBottom: 2 }}>Permission · {item.tool}</div>
        <code className="mono">{item.summary}</code>
      </div>
      {item.status === "pending" ? (
        <>
          <button className="btn sm" onClick={() => respond(false)}>Deny</button>
          <button className="btn sm primary" onClick={() => respond(true)}>Allow</button>
        </>
      ) : (
        <span className={cx("badge", item.status === "allowed" && "ok")}>{item.status}</span>
      )}
    </div></div>
  )
}

export function Transcript() {
  const open = useStore((s) => s.open)!
  const changes = useStore((s) => s.changes)
  const scroller = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const items = open.transcript
  const running = open.meta.status === "running"

  useEffect(() => {
    const el = scroller.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  }, [items, running])

  const blocks = group(items)
  const lastBlock = blocks[blocks.length - 1]
  const showThinking = running && !(lastBlock?.type === "run" && lastBlock.tools.some((t) => t.status === "running"))

  return (
    <div className="transcript scroll" ref={scroller} onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80 }}>
      <div className="t-inner">
        {!items.length && (
          <div className="muted" style={{ textAlign: "center", padding: "10vh 0", lineHeight: 1.7 }}>
            Describe what you're designing, or just start drawing on the canvas.
            <br />
            Select boxes and press <span className="kbd">Add to message</span> to point at things.
          </div>
        )}
        {blocks.map((b) => {
          if (b.type === "run") return <Run key={b.tools[0]!.id} tools={b.tools} />
          const it = b.item
          switch (it.kind) {
            case "user": {
              const names = it.selection?.length ?? 0
              return (
                <div key={it.id} className="msg-user">
                  {(() => {
                    const m = /^\/([a-z][\w:.-]*)(?:\s+([\s\S]*))?$/i.exec(it.text)
                    if (!m) return it.text || <span className="muted">(selection)</span>
                    return (
                      <>
                        <span className="msg-chip">/{m[1]}</span>
                        {m[2]}
                      </>
                    )
                  })()}
                  {(names > 0 || it.hasImage) && (
                    <div className="att"><Target /> {names ? `${names} selected` : "canvas"}{it.hasImage ? " · screenshot attached" : ""}</div>
                  )}
                </div>
              )
            }
            case "assistant":
              return <div key={it.id} className="msg-assistant"><Md text={it.text} /></div>
            case "note":
              return it.text.includes("\n") ? (
                <div key={it.id} className="note-card"><Md text={it.text} /></div>
              ) : (
                <div key={it.id} className={cx("note-row", it.tone)}>{it.text}</div>
              )
            case "decision":
              return <DecisionCard key={it.id} item={it} sessionId={open.meta.id} busy={running} />
            case "record":
              return <RecordRow key={it.id} item={it} />
            case "permission":
              return <PermissionCard key={it.id} item={it} sessionId={open.meta.id} />
            default:
              return null
          }
        })}
        {showThinking && <div className="thinking"><span className="spin" /> Thinking…</div>}
        {!running && changes && changes.total > 0 && open.meta.started && (
          <div className="change-card"><Check /> The code changed since the last look: {changes.total} file{changes.total === 1 ? "" : "s"}{changes.byNode.length ? `, touching ${changes.byNode.map((n) => n.label).join(", ")}` : ""}.</div>
        )}
      </div>
    </div>
  )
}
