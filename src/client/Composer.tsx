import { useEffect, useMemo, useRef, useState } from "react"
import { MODELS, PERMISSIONS, type SessionUsage, type SlashCommandInfo } from "../shared/types"
import { captureCanvas, flushCanvas } from "./canvasBridge"
import { Hammer, Lock, Send, Slash, Stop, Target, X } from "./icons"
import { useStore } from "./store"
import { cx, useAutoGrow } from "./util"
import { client } from "./ws"

const LOCAL: SlashCommandInfo[] = [
  { name: "build", description: "Approve the design and let the agent write the code", argumentHint: "", builtin: true },
  { name: "usage", description: "Show this session's cost and token use", argumentHint: "", builtin: true },
  { name: "clear", description: "Start the agent fresh; the canvas is kept", argumentHint: "", builtin: true },
]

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
  const [chip, setChip] = useState<SlashCommandInfo | null>(null)
  const [usageOpen, setUsageOpen] = useState(false)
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
    if (LOCAL.some((l) => l.name === c.name)) {
      setText("")
      void runLocal(c.name)
      return
    }
    setChip(c)
    setText("")
    ref.current?.focus()
  }
  async function runLocal(name: string) {
    if (name === "usage") return setUsageOpen((v) => !v)
    if (name === "build") {
      if (open.meta.mode === "build") return toast("Already in build mode")
      return flushCanvas().then(() => client.call("build.start", { sessionId: open.meta.id })).catch((e) => toast(e.message))
    }
    await client.call("session.command", { sessionId: open.meta.id, name }).catch((e) => toast(e.message))
  }
  const running = open.meta.status === "running"
  const waiting = open.meta.status === "waiting"
  const labelOf = (id: string) => {
    const t = open.elements.find((e) => e.containerId === id && e.type === "text")
    return String(t?.text ?? "box").replace(/\n/g, " ")
  }

  async function send() {
    if (running || sending || (!text.trim() && !attached.length && !chip)) return
    const typed = /^\/(usage|clear|build)$/.exec(text.trim())?.[1]
    if (typed && !chip) {
      setText("")
      return void runLocal(typed)
    }
    setSending(true)
    try {
      await flushCanvas()
      const png = await captureCanvas(attached.length ? attached : undefined).catch(() => null)
      await client.call("session.send", { sessionId: open.meta.id, text: chip ? `/${chip.name}${text.trim() ? " " + text.trim() : ""}` : text, selection: attached, imageBase64: attached.length ? png : null })
      setText("")
      setChip(null)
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
      {usageOpen && <UsagePanel usage={open.meta.usage} model={open.meta.model} onClose={() => setUsageOpen(false)} />}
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
        <div className="input-row">
          {chip && (
            <span className="cmd-chip" title={chip.description}>
              <Slash /> {chip.name}
              <button title="Remove" onClick={() => { setChip(null); ref.current?.focus() }}><X /></button>
            </span>
          )}
        <textarea
          ref={ref}
          rows={1}
          value={text}
          placeholder={chip ? (chip.argumentHint || "Add details, or press Enter to run it") : (placeholder ?? (waiting ? "Pick an option above, or say something else…" : "Message Trellis…"))}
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
            if (e.key === "Backspace" && chip && !text) {
              e.preventDefault()
              setChip(null)
              return
            }
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              void send()
            }
          }}
        />
        </div>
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
            <button className="pill" disabled={running || open.transcript.length === 0} title={attached.length ? "Take a snapshot and let the agent build only the boxes you added to the message" : "Take a snapshot and let the agent edit code"} onClick={() => flushCanvas().then(() => client.call("build.start", { sessionId: open.meta.id, boxes: attached })).then(() => clearAttached()).catch((e) => toast(e.message))}>
              <Hammer /> {attached.length ? `Build ${attached.length} selected` : "Build from this"}
            </button>
          ) : (
            <span className={cx("pill", "on")} title={open.meta.buildScope?.length ? `Building ${open.meta.buildScope.length} selected box(es)` : "The agent may edit code"}><Hammer /> Build mode{open.meta.buildScope?.length ? ` · ${open.meta.buildScope.length} box${open.meta.buildScope.length === 1 ? "" : "es"}` : ""}</span>
          )}
          {running ? (
            <button className="send stop" title="Stop" onClick={() => client.call("session.stop", { sessionId: open.meta.id })}><Stop /></button>
          ) : (
            <button className="send" title="Send" disabled={sending || (!text.trim() && !attached.length && !chip)} onClick={() => void send()}><Send /></button>
          )}
        </div>
      </div>
    </div>
  )
}

function UsagePanel({ usage, model, onClose }: { usage?: SessionUsage; model: string; onClose: () => void }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose()
    window.addEventListener("keydown", h)
    return () => window.removeEventListener("keydown", h)
  }, [onClose])
  const k = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}k` : String(n))
  const total = usage ? usage.input + usage.output + usage.cacheRead + usage.cacheWrite : 0
  const part = (n: number) => (total ? `${(n / total) * 100}%` : "0%")
  return (
    <div className="usage-panel">
      <div className="usage-head">
        <b>Usage this session</b>
        <button title="Close" onClick={onClose}><X /></button>
      </div>
      {usage && usage.runs ? (
        <>
          <div className="usage-cost">${usage.costUsd.toFixed(usage.costUsd < 1 ? 4 : 2)}<span>estimated cost</span></div>
          <div className="usage-bar">
            <i style={{ width: part(usage.input), background: "var(--info)" }} />
            <i style={{ width: part(usage.output), background: "var(--success)" }} />
            <i style={{ width: part(usage.cacheRead), background: "var(--amber)" }} />
            <i style={{ width: part(usage.cacheWrite), background: "hsl(var(--muted-foreground))" }} />
          </div>
          <div className="usage-grid">
            <span><i style={{ background: "var(--info)" }} />Input</span><b>{k(usage.input)}</b>
            <span><i style={{ background: "var(--success)" }} />Output</span><b>{k(usage.output)}</b>
            <span><i style={{ background: "var(--amber)" }} />Cache read</span><b>{k(usage.cacheRead)}</b>
            <span><i style={{ background: "hsl(var(--muted-foreground))" }} />Cache write</span><b>{k(usage.cacheWrite)}</b>
          </div>
          <div className="usage-foot">{usage.runs} run{usage.runs === 1 ? "" : "s"} · {usage.turns} agent turns · {usage.seconds}s · {MODELS.find((m) => m.id === model)?.label ?? model}</div>
        </>
      ) : (
        <div className="usage-foot">Nothing has been sent to the agent in this session yet.</div>
      )}
    </div>
  )
}
