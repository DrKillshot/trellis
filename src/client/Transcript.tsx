import { useEffect, useRef, useState } from "react"
import { formatDuration } from "../shared/time"
import type { RecordFields, TranscriptItem } from "../shared/types"
import { Canvas as CanvasIcon, Check, Chevron, File, Pencil, Search, Target, Terminal, X } from "./icons"
import { useStore } from "./store"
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

function Run({ tools, live }: { tools: Tool[]; live: boolean }) {
  const running = tools.some((t) => t.status === "running")
  const [open, setOpen] = useState(false)
  const end = Math.max(...tools.map((t) => t.endedAt ?? t.at))
  const label = running ? "Working…" : `Worked for ${formatDuration(end - tools[0]!.at)}`
  const show = open || (live && running)
  // Canvas work is the point of the product, so it is never hidden behind the fold.
  const canvasOnly = tools.filter((t) => t.canvas)
  return (
    <div className={cx("fold", show && "open")}>
      <button className="fold-head" onClick={() => setOpen(!open)}>
        {label} <Chevron />
      </button>
      {show ? (
        <div className="fold-body">{tools.map((t) => <ToolRow key={t.id} t={t} />)}</div>
      ) : canvasOnly.length ? (
        <div className="fold-body">{canvasOnly.map((t) => <ToolRow key={t.id} t={t} />)}</div>
      ) : null}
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
          <button key={o.key} className={cx("option", item.chosenKey === o.key && "chosen")} disabled={chosen || busy} onClick={() => client.call("decision.choose", { sessionId, itemId: item.id, key: o.key }).catch((e) => toast(e.message))}>
            <span className="key">{o.key}</span>
            <span>
              <div className="ot">{o.title}</div>
              <div className="on">{o.note}</div>
            </span>
          </button>
        ))}
      </div>
      {!chosen && <div className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>Picking one is the approval. The other options are kept, folded on the canvas, with the reason.</div>}
    </div>
  )
}

function RecordCard({ item, sessionId }: { item: Extract<TranscriptItem, { kind: "record" }>; sessionId: string }) {
  const toast = useStore((s) => s.toast)
  const [title, setTitle] = useState(item.title)
  const [f, setF] = useState<RecordFields>(item.fields)
  const [dirty, setDirty] = useState(false)
  const saved = item.status === "saved" && !dirty
  const set = (patch: Partial<RecordFields>) => {
    setF({ ...f, ...patch })
    setDirty(true)
  }
  return (
    <div className="card">
      <div className="eyebrow">
        Decision record {item.savedId ? <span className="badge ok">{item.savedId}</span> : <span className="badge">draft</span>}
      </div>
      <input className="input" style={{ fontWeight: 600 }} value={title} onChange={(e) => { setTitle(e.target.value); setDirty(true) }} />
      <div className="field">
        <label>Chosen: {item.chosen.key} · {item.chosen.title}. Why</label>
        <textarea className="textarea" value={f.why} onChange={(e) => set({ why: e.target.value })} />
      </div>
      {f.rejected.map((r, i) => (
        <div key={r.key} className="field">
          <label>Not chosen: {r.key} · {r.title}</label>
          <textarea className="textarea" value={r.reason} onChange={(e) => set({ rejected: f.rejected.map((x, k) => (k === i ? { ...x, reason: e.target.value } : x)) })} />
        </div>
      ))}
      <div className="field">
        <label>Revisit if</label>
        <input className="input" value={f.revisitIf} onChange={(e) => set({ revisitIf: e.target.value })} />
      </div>
      <div className="field">
        <label>Rules (one per line)</label>
        <textarea className="textarea" value={f.rules.join("\n")} onChange={(e) => set({ rules: e.target.value.split("\n").map((l) => l.trim()).filter(Boolean) })} />
      </div>
      <div className="row-actions">
        {saved && <span className="muted" style={{ fontSize: 12.5 }}>Saved to the project decision log</span>}
        <button className="btn primary sm" disabled={saved} onClick={() => client.call("record.save", { sessionId, itemId: item.id, fields: f, title }).then(() => setDirty(false)).catch((e) => toast(e.message))}>
          {item.savedId ? "Update" : "Save to decision log"}
        </button>
      </div>
    </div>
  )
}

function PermissionCard({ item, sessionId }: { item: Extract<TranscriptItem, { kind: "permission" }>; sessionId: string }) {
  const respond = (allow: boolean) => client.call("permission.respond", { sessionId, requestId: item.requestId, allow })
  return (
    <div className="card perm">
      <div className="grow">
        <div className="eyebrow" style={{ marginBottom: 2 }}>Permission · {item.tool}</div>
        <code className="mono" style={{ fontSize: 12.5 }}>{item.summary}</code>
      </div>
      {item.status === "pending" ? (
        <>
          <button className="btn sm" onClick={() => respond(false)}>Deny</button>
          <button className="btn sm primary" onClick={() => respond(true)}>Allow</button>
        </>
      ) : (
        <span className={cx("badge", item.status === "allowed" && "ok")}>{item.status}</span>
      )}
    </div>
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
        {blocks.map((b, i) => {
          if (b.type === "run") return <Run key={b.tools[0]!.id} tools={b.tools} live={i === blocks.length - 1} />
          const it = b.item
          switch (it.kind) {
            case "user": {
              const names = it.selection?.length ?? 0
              return (
                <div key={it.id} className="msg-user">
                  {it.text || <span className="muted">(selection)</span>}
                  {(names > 0 || it.hasImage) && (
                    <div className="att"><Target /> {names ? `${names} selected` : "canvas"}{it.hasImage ? " · screenshot attached" : ""}</div>
                  )}
                </div>
              )
            }
            case "assistant":
              return <div key={it.id} className="msg-assistant">{it.text}</div>
            case "note":
              return <div key={it.id} className={cx("note-row", it.tone)}>{it.text}</div>
            case "decision":
              return <DecisionCard key={it.id} item={it} sessionId={open.meta.id} busy={running} />
            case "record":
              return <RecordCard key={it.id} item={it} sessionId={open.meta.id} />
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
