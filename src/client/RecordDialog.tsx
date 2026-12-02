import { useEffect, useRef, useState } from "react"
import type { RecordFields, TranscriptItem } from "../shared/types"
import { X } from "./icons"
import { useStore } from "./store"
import { client } from "./ws"

function Auto({ value, onChange, className = "textarea" }: { value: string; onChange: (v: string) => void; className?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = el.scrollHeight + 2 + "px"
  }, [value])
  return <textarea ref={ref} rows={1} className={className} value={value} onChange={(e) => onChange(e.target.value)} />
}

const nz = (xs: string[] | undefined) => (xs ?? []).map((x) => x.trim()).filter(Boolean)
const clean = (f: RecordFields): RecordFields => ({ ...f, rules: nz(f.rules), consequences: nz(f.consequences), options: (f.options ?? []).map((o) => ({ ...o, pros: nz(o.pros), cons: nz(o.cons) })) })

type Rec = Extract<TranscriptItem, { kind: "record" }>

/** The decision record as a wide dialog, so long reasons are readable and the chat stays a chat. */
export function RecordDialog({ sessionId }: { sessionId: string }) {
  const id = useStore((s) => s.reviewing)
  const item = useStore((s) => s.open?.transcript.find((i) => i.id === id)) as Rec | undefined
  const toast = useStore((s) => s.toast)
  const [title, setTitle] = useState("")
  const [f, setF] = useState<RecordFields | null>(null)
  const [dirty, setDirty] = useState(false)
  const loaded = useRef<string | null>(null)
  const close = () => useStore.setState({ reviewing: null })

  useEffect(() => {
    if (item && loaded.current !== item.id) {
      loaded.current = item.id
      setTitle(item.title)
      setF(item.fields)
      setDirty(false)
    }
  }, [item])
  if (!item || !f) return null

  const set = (patch: Partial<RecordFields>) => {
    setF({ ...f, ...patch })
    setDirty(true)
  }
  const saved = item.status === "saved" && !dirty
  const save = () =>
    client.call("record.save", { sessionId, itemId: item.id, fields: clean(f), title }).then(() => { setDirty(false); close() }).catch((e) => toast(e.message))

  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog">
        <div className="dialog-head">
          <h3 className="grow">Decision record {item.savedId && <span className="badge ok" style={{ marginLeft: 6 }}>{item.savedId}</span>}</h3>
          <button className="icon-btn" onClick={close} title="Close"><X /></button>
        </div>
        <div className="dialog-body scroll">
          <div className="field">
            <label>Title</label>
            <input className="input" style={{ fontWeight: 600, fontSize: 15 }} value={title} onChange={(e) => { setTitle(e.target.value); setDirty(true) }} />
          </div>
          <div className="field">
            <label>Options considered</label>
          </div>
          {(f.options ?? []).map((o, i) => (
            <div key={o.key} className="opt-block">
              <div className="field">
                <label>
                  {o.key} · {o.title} {o.key === item.chosen.key && <span className="badge ok">chosen</span>}
                  <span className="grow" />
                  {o.key !== item.chosen.key && (
                    <button className="btn sm ghost" onClick={() => client.call("option.restore", { sessionId, itemId: item.decisionKey, key: o.key }).then(() => toast(`Option ${o.key} is back on the canvas`)).catch((e) => toast(e.message))}>Show on canvas</button>
                  )}
                </label>
              </div>
              <div className="grid2">
                <div className="field">
                  <label>Pros (one per line)</label>
                  <Auto value={o.pros.join("\n")} onChange={(v) => set({ options: f.options.map((x, k) => (k === i ? { ...x, pros: v.split("\n") } : x)) })} />
                </div>
                <div className="field">
                  <label>Cons (one per line)</label>
                  <Auto value={o.cons.join("\n")} onChange={(v) => set({ options: f.options.map((x, k) => (k === i ? { ...x, cons: v.split("\n") } : x)) })} />
                </div>
              </div>
            </div>
          ))}
          <div className="field">
            <label>Chosen: {item.chosen.key} · {item.chosen.title}. Why</label>
            <Auto value={f.why} onChange={(v) => set({ why: v })} />
          </div>
          {f.rejected.map((r, i) => (
            <div key={r.key} className="field">
              <label>
                Not chosen: {r.key} · {r.title}
</label>
              <Auto value={r.reason} onChange={(v) => set({ rejected: f.rejected.map((x, k) => (k === i ? { ...x, reason: v } : x)) })} />
            </div>
          ))}
          <div className="field">
            <label>Consequences (one per line)</label>
            <Auto value={(f.consequences ?? []).join("\n")} onChange={(v) => set({ consequences: v.split("\n") })} />
          </div>
          <div className="field">
            <label>Revisit if</label>
            <Auto value={f.revisitIf} onChange={(v) => set({ revisitIf: v })} />
          </div>
          <div className="field">
            <label>Rules (one per line)</label>
            <Auto value={f.rules.join("\n")} onChange={(v) => set({ rules: v.split("\n") })} />
          </div>
        </div>
        <div className="dialog-foot">
          {saved && <span className="muted" style={{ fontSize: 12.5, marginRight: "auto" }}>Saved to the project decision log</span>}
          <button className="btn" onClick={close}>{saved ? "Close" : "Later"}</button>
          <button className="btn primary" disabled={saved} onClick={save}>{item.savedId ? "Update" : "Save to decision log"}</button>
        </div>
      </div>
    </div>
  )
}
