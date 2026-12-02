import { useEffect, useMemo, useRef, useState } from "react"
import { MODELS, PERMISSIONS, type SlashCommandInfo } from "../shared/types"
import { captureCanvas, flushCanvas } from "./canvasBridge"
import { Hammer, Lock, Send, Stop, Target, X } from "./icons"
import { useStore } from "./store"
import { cx, useAutoGrow } from "./util"
import { client } from "./ws"

const LOCAL: SlashCommandInfo[] = [{ name: "build", description: "Approve the design and let the agent write the code", argumentHint: "", builtin: true }]

export function Composer({ placeholder, onSent }: { placeholder?: string; onSent?: () => void }) {
  const open = useStore((s) => s.open)!
  const attached = useStore((s) => s.attached)
  const clearAttached = useStore((s) => s.clearAttached)
  const toast = useStore((s) => s.toast)
  const [text, setText] = useState("")
  const [sending, setSending] = useState(false)
  const ref = useAutoGrow(text)
  const [cmds, setCmds] = useState<SlashCommandInfo[]>(LOCAL)
  const [pick, setPick] = useState(0)
  const [closed, setClosed] = useState("")
  const menuRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let live = true
    setCmds(LOCAL)
    client
      .call<SlashCommandInfo[]>("commands.list", { sessionId: open.meta.id })
      .then((l) => live && setCmds([...LOCAL, ...l.filter((c) => !LOCAL.some((x) => x.name === c.name))]))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [open.meta.id])
  const query = /^\/([^\s]*)$/.exec(text)?.[1]
  const matches = useMemo(() => {
    if (query === undefined) return []
    const q = query.toLowerCase()
    const score = (c: SlashCommandInfo) => (c.name.toLowerCase().startsWith(q) ? 0 : c.name.toLowerCase().includes(q) ? 1 : c.description.toLowerCase().includes(q) ? 2 : 9)
    return cmds.filter((c) => score(c) < 9).sort((a, b) => score(a) - score(b))
  }, [cmds, query])
  const menuOpen = matches.length > 0 && closed !== text
  useEffect(() => setPick(0), [query])
  useEffect(() => {
    menuRef.current?.querySelector<HTMLElement>(".slash-item.on")?.scrollIntoView({ block: "nearest" })
  }, [pick, menuOpen])
  const complete = (c: SlashCommandInfo) => {
    setText(`/${c.name} `)
    ref.current?.focus()
  }
  const running = open.meta.status === "running"
  const waiting = open.meta.status === "waiting"
  const labelOf = (id: string) => {
    const t = open.elements.find((e) => e.containerId === id && e.type === "text")
    return String(t?.text ?? "box").replace(/\n/g, " ")
  }

  async function send() {
    if (running || sending || (!text.trim() && !attached.length)) return
    if (text.trim() === "/build") {
      if (open.meta.mode === "build") return toast("Already in build mode")
      setText("")
      await flushCanvas().then(() => client.call("build.start", { sessionId: open.meta.id })).catch((e) => toast(e.message))
      return
    }
    setSending(true)
    try {
      await flushCanvas()
      const png = await captureCanvas(attached.length ? attached : undefined).catch(() => null)
      await client.call("session.send", { sessionId: open.meta.id, text, selection: attached, imageBase64: attached.length ? png : null })
      setText("")
      clearAttached()
      onSent?.()
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="composer-wrap">
      {menuOpen && (
        <div className="slash-menu" ref={menuRef} role="listbox">
          {matches.map((c, i) => (
            <button key={c.name} role="option" aria-selected={i === pick} className={cx("slash-item", i === pick && "on")} onMouseEnter={() => setPick(i)} onMouseDown={(e) => { e.preventDefault(); complete(c) }}>
              <span className="slash-name">/{c.name}{c.argumentHint ? <span className="slash-arg"> {c.argumentHint}</span> : null}</span>
              <span className="slash-desc">{c.description}</span>
              {!c.builtin && <span className="tag">skill</span>}
            </button>
          ))}
        </div>
      )}
      <div className="composer">
        {attached.length > 0 && (
          <div className="attach">
            {attached.map((id) => (
              <span key={id} className="chip">
                <Target /> {labelOf(id)}
                <button title="Remove" onClick={() => useStore.setState({ attached: attached.filter((a) => a !== id) })}><X /></button>
              </span>
            ))}
          </div>
        )}
        <textarea
          ref={ref}
          rows={1}
          value={text}
          placeholder={placeholder ?? (waiting ? "Pick an option above, or say something else…" : "Message Trellis…")}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (menuOpen) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault()
                setPick((p) => (p + (e.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length)
                return
              }
              if (e.key === "Escape") {
                e.preventDefault()
                setClosed(text)
                return
              }
              const c = matches[pick]!
              if ((e.key === "Tab" || e.key === "Enter") && !e.shiftKey && !e.nativeEvent.isComposing && !(e.key === "Enter" && text === `/${c.name}` && !c.argumentHint)) {
                e.preventDefault()
                complete(c)
                return
              }
            }
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void send()
            }
          }}
        />
        <div className="composer-row">
          <span className="pill" title="Stored in Trellis's private folder, not in your repo"><Lock /> Private</span>
          <span className="pill">
            <select value={open.meta.model} onChange={(e) => client.call("sessions.patch", { sessionId: open.meta.id, model: e.target.value })}>
              {MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </span>
          <span className={cx("pill", open.meta.permissions === "skip" && "warn")} title="Whether the agent asks before running commands or editing files">
            <select value={open.meta.permissions ?? "ask"} onChange={(e) => client.call("sessions.patch", { sessionId: open.meta.id, permissions: e.target.value })}>
              {PERMISSIONS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </span>
          <div className="grow" />
          {open.meta.mode === "design" ? (
            <button className="pill" disabled={running || open.transcript.length === 0} title="Take a snapshot and let the agent edit code" onClick={() => flushCanvas().then(() => client.call("build.start", { sessionId: open.meta.id })).catch((e) => toast(e.message))}>
              <Hammer /> Build from this
            </button>
          ) : (
            <span className={cx("pill", "on")}><Hammer /> Build mode</span>
          )}
          {running ? (
            <button className="send stop" title="Stop" onClick={() => client.call("session.stop", { sessionId: open.meta.id })}><Stop /></button>
          ) : (
            <button className="send" title="Send" disabled={sending || (!text.trim() && !attached.length)} onClick={() => void send()}><Send /></button>
          )}
        </div>
      </div>
    </div>
  )
}
