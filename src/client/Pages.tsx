import { useEffect, useMemo, useState } from "react"
import { relativeTime } from "../shared/time"
import type { Decision } from "../shared/types"
import { MODELS } from "../shared/types"
import { Composer } from "./Composer"
import { Doc, Download, Copy, Logo, Refresh } from "./icons"
import { go, href } from "./router"
import { useStore } from "./store"
import { cx, download, slug } from "./util"
import { client } from "./ws"

function Top({ children }: { children: React.ReactNode }) {
  return <div className="topbar"><div className="crumb grow">{children}</div></div>
}

export function Home() {
  const projects = useStore((s) => s.projects)
  const sessions = useStore((s) => s.sessions)
  const toast = useStore((s) => s.toast)
  const [path, setPath] = useState("")
  return (
    <div className="main">
      <Top><b>Trellis</b></Top>
      <div className="page scroll">
        <div className="page-inner">
          <div className="hero">
            <Logo big />
            <h1>Design with Claude on a shared canvas</h1>
            <div className="muted">Pick a project to start. Projects come from your Claude Code history.</div>
          </div>
          <div className="section-title">Projects</div>
          <div className="list">
            {projects.map((p) => (
              <a key={p.id} className="srow" href={href.project(p.id)}>
                <span className="grow"><b style={{ fontWeight: 500 }}>{p.name}</b> <span className="muted mono" style={{ fontSize: 12 }}>{p.path}</span></span>
                <span className="meta">{(sessions[p.id] ?? []).length} sessions · {relativeTime(p.lastActiveAt)}</span>
              </a>
            ))}
            {!projects.length && <div className="muted" style={{ padding: 12 }}>Nothing found yet. Add a folder below.</div>}
          </div>
          <div className="section-title">Add a folder</div>
          <div style={{ display: "flex", gap: 8 }}>
            <input className="input mono" placeholder="/path/to/repo" value={path} onChange={(e) => setPath(e.target.value)} />
            <button className="btn" disabled={!path.trim()} onClick={() => client.call("projects.add", { path: path.trim() }).then(() => { setPath(""); return useStore.getState().loadProjects() }).catch((e) => toast(e.message))}>Add</button>
          </div>
        </div>
      </div>
    </div>
  )
}

export function ProjectHome({ projectId }: { projectId: string }) {
  const project = useStore((s) => s.projects.find((p) => p.id === projectId))
  const sessions = useStore((s) => s.sessions[projectId]) ?? []
  const toast = useStore((s) => s.toast)
  useEffect(() => void useStore.getState().loadSessions(projectId), [projectId])

  async function start(title?: string) {
    try {
      const meta = await client.call("sessions.create", { projectId, title })
      go(href.session(projectId, meta.id))
    } catch (e) {
      toast((e as Error).message)
    }
  }
  return (
    <div className="main">
      <Top><a href={href.home()}>Projects</a> / <b>{project?.name ?? projectId}</b></Top>
      <div className="page scroll">
        <div className="page-inner">
          <div className="hero">
            <Logo big />
            <h1>What are we designing in {project?.name ?? "this project"}?</h1>
            <div className="muted">Sessions are saved privately, outside your repo. Decisions go to a project-wide log.</div>
          </div>
          <div className="start-grid">
            <button className="start" onClick={() => start()}><b>Start from a blank canvas</b><span>Sketch together, ask questions, fork when there is a real choice.</span></button>
            <button className="start" onClick={() => start("Map the current architecture")}><b>Map what exists</b><span>Claude reads the code and draws the architecture for you to correct.</span></button>
            <a className="start" href={href.decisions(projectId)}><b>Decision log</b><span>Everything decided in this project, with rejected options and why.</span></a>
          </div>
          <div className="section-title">Sessions</div>
          <div className="list">
            {sessions.map((m) => (
              <a key={m.id} className="srow" href={href.session(projectId, m.id)}>
                <span className={cx("dot", m.status)} />
                <span className="grow">{m.title}</span>
                {!!m.changedFiles && <span className="badge" style={{ color: "var(--amber)" }}><Refresh /> {m.changedFiles} files changed</span>}
                {m.decisionCount > 0 && <span className="meta">{m.decisionCount} decisions</span>}
                {m.mode === "build" && <span className="badge">build</span>}
                <span className="meta">{relativeTime(m.updatedAt)}</span>
              </a>
            ))}
            {!sessions.length && <div className="muted" style={{ padding: 12 }}>No sessions yet.</div>}
          </div>
        </div>
      </div>
    </div>
  )
}

export function Decisions({ projectId }: { projectId: string }) {
  const project = useStore((s) => s.projects.find((p) => p.id === projectId))
  const sessions = useStore((s) => s.sessions[projectId]) ?? []
  const [list, setList] = useState<Decision[]>([])
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState<Decision | null>(null)
  const toast = useStore((s) => s.toast)
  const load = () => client.call<Decision[]>("decisions.list", { projectId }).then((d) => setList(d.sort((a, b) => b.seq - a.seq)))
  useEffect(() => {
    void load()
    return client.onEvent((e, d) => e === "decisions" && d.projectId === projectId && void load())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId])
  const title = (id: string) => sessions.find((s) => s.id === id)?.title ?? "(deleted session)"
  return (
    <div className="main">
      <Top><a href={href.project(projectId)}>{project?.name}</a> / <b>Decision log</b></Top>
      <div className="page scroll">
        <div className="page-inner">
          <h2 style={{ margin: "8px 0 4px" }}>Decision log</h2>
          <div className="muted">Stored privately at <span className="mono">~/.trellis</span> as decisions.md and decisions.json. Edit anything here.</div>
          <table className="dtable" style={{ marginTop: 16 }}>
            <thead><tr><th style={{ width: 52 }}>#</th><th>Decision</th><th>Chosen</th><th>Revisit if</th><th style={{ width: 70 }} /></tr></thead>
            <tbody>
              {list.map((d) =>
                editing === d.id && draft ? (
                  <tr key={d.id}>
                    <td className="mono">{d.id}</td>
                    <td colSpan={3}>
                      <input className="input" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
                      <div className="field"><label>Why</label><textarea className="textarea" value={draft.why} onChange={(e) => setDraft({ ...draft, why: e.target.value })} /></div>
                      {draft.rejected.map((r, i) => (
                        <div className="field" key={r.key}><label>Not chosen: {r.key} · {r.title}</label><textarea className="textarea" value={r.reason} onChange={(e) => setDraft({ ...draft, rejected: draft.rejected.map((x, k) => (k === i ? { ...x, reason: e.target.value } : x)) })} /></div>
                      ))}
                      <div className="field"><label>Revisit if</label><input className="input" value={draft.revisitIf} onChange={(e) => setDraft({ ...draft, revisitIf: e.target.value })} /></div>
                      <div className="field"><label>Rules (one per line)</label><textarea className="textarea" value={draft.rules.join("\n")} onChange={(e) => setDraft({ ...draft, rules: e.target.value.split("\n").filter(Boolean) })} /></div>
                    </td>
                    <td>
                      <button className="btn sm primary" onClick={() => client.call("decisions.update", { projectId, id: d.id, patch: draft }).then(() => setEditing(null)).catch((e) => toast(e.message))}>Save</button>
                    </td>
                  </tr>
                ) : (
                  <tr key={d.id}>
                    <td className="mono muted">{d.id}</td>
                    <td>
                      <div style={{ fontWeight: 500 }}>{d.title}</div>
                      <div className="muted" style={{ fontSize: 12.5 }}>{d.question}</div>
                      {d.rejected.map((r) => <div key={r.key} className="muted" style={{ fontSize: 12.5, marginTop: 3 }}>✗ {r.title}: {r.reason}</div>)}
                      <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{title(d.sessionId)} · {relativeTime(d.createdAt)}</div>
                    </td>
                    <td>{d.chosen.title}<div className="muted" style={{ fontSize: 12.5 }}>{d.why}</div></td>
                    <td className="muted">{d.revisitIf}</td>
                    <td><button className="btn sm ghost" onClick={() => { setEditing(d.id); setDraft(d) }}>Edit</button></td>
                  </tr>
                ),
              )}
              {!list.length && <tr><td colSpan={5} className="muted" style={{ padding: 24, textAlign: "center" }}>No decisions yet. They appear here when you save a record from a fork.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

function Md({ text }: { text: string }) {
  const [svgs, setSvgs] = useState<Record<number, string>>({})
  const blocks = useMemo(() => parseMd(text), [text])
  useEffect(() => {
    let cancelled = false
    const charts = blocks.filter((b) => b.t === "mermaid")
    if (!charts.length) return
    void import("mermaid").then(async ({ default: mermaid }) => {
      mermaid.initialize({ startOnLoad: false, theme: "neutral", securityLevel: "strict" })
      const out: Record<number, string> = {}
      for (const [i, b] of blocks.entries()) {
        if (b.t !== "mermaid") continue
        try {
          out[i] = (await mermaid.render(`m${Date.now()}_${i}`, b.text)).svg
        } catch {
          /* show source */
        }
      }
      if (!cancelled) setSvgs(out)
    })
    return () => {
      cancelled = true
    }
  }, [blocks])
  const inline = (s: string) => s.split(/(`[^`]+`|\*\*[^*]+\*\*|(?<![\w])_[^_]+_(?![\w]))/g).map((p, i) => (p.length > 2 && p.startsWith("_") && p.endsWith("_") ? <i key={i}>{p.slice(1, -1)}</i> : p.startsWith("`") ? <code key={i} className="mono">{p.slice(1, -1)}</code> : p.startsWith("**") ? <b key={i}>{p.slice(2, -2)}</b> : p))
  return (
    <>
      {blocks.map((b, i) => {
        switch (b.t) {
          case "h1": return <h1 key={i}>{b.text}</h1>
          case "h2": return <h2 key={i}>{b.text}</h2>
          case "p": return <p key={i}>{inline(b.text)}</p>
          case "ul": return <ul key={i}>{b.items.map((it, k) => <li key={k}>{inline(it)}</li>)}</ul>
          case "table": return (
            <table key={i} className="dtable"><thead><tr>{b.head.map((h, k) => <th key={k}>{h}</th>)}</tr></thead><tbody>{b.rows.map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j}>{inline(c)}</td>)}</tr>)}</tbody></table>
          )
          case "mermaid": return svgs[i] ? <div key={i} className="mermaid-img" dangerouslySetInnerHTML={{ __html: svgs[i]! }} /> : <pre key={i}>{b.text}</pre>
          case "code": return <pre key={i}>{b.text}</pre>
        }
      })}
    </>
  )
}

type MdBlock = { t: "h1" | "h2" | "p" | "mermaid" | "code"; text: string } | { t: "ul"; items: string[] } | { t: "table"; head: string[]; rows: string[][] }
function parseMd(src: string): MdBlock[] {
  const out: MdBlock[] = []
  const lines = src.split("\n")
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!
    if (l.startsWith("```")) {
      const lang = l.slice(3).trim()
      const buf: string[] = []
      while (++i < lines.length && !lines[i]!.startsWith("```")) buf.push(lines[i]!)
      out.push({ t: lang === "mermaid" ? "mermaid" : "code", text: buf.join("\n") })
    } else if (l.startsWith("# ")) out.push({ t: "h1", text: l.slice(2) })
    else if (l.startsWith("## ")) out.push({ t: "h2", text: l.slice(3) })
    else if (/^[-*] /.test(l)) {
      const items = [l.slice(2)]
      while (/^[-*] /.test(lines[i + 1] ?? "")) items.push(lines[++i]!.slice(2))
      out.push({ t: "ul", items })
    } else if (l.startsWith("|")) {
      const rows: string[][] = []
      const cells = (s: string) => s.replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"))
      while (i < lines.length && lines[i]!.startsWith("|")) rows.push(cells(lines[i++]!))
      i--
      out.push({ t: "table", head: rows[0] ?? [], rows: rows.slice(2) })
    } else if (l.trim()) out.push({ t: "p", text: l })
  }
  return out
}

export function WrapUp({ projectId, sessionId }: { projectId: string; sessionId: string }) {
  const open = useStore((s) => s.open)
  const project = useStore((s) => s.projects.find((p) => p.id === projectId))
  const openSession = useStore((s) => s.openSession)
  const toast = useStore((s) => s.toast)
  const [data, setData] = useState<{ markdown: string; parts: any; nodes: number } | null>(null)
  const [tab, setTab] = useState<"preview" | "markdown">("preview")
  const [ctx, setCtx] = useState("")
  const [ctxDirty, setCtxDirty] = useState(false)

  useEffect(() => {
    if (open?.meta.id !== sessionId) void openSession(sessionId)
  }, [sessionId, open?.meta.id, openSession])
  useEffect(() => {
    if (open?.meta.id !== sessionId) return
    client.call("wrapup.get", { sessionId }).then((d) => {
      setData(d)
      if (!ctxDirty) setCtx(d.parts.context)
    }).catch((e) => toast(e.message))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, open?.meta.id, open?.meta.updatedAt, open?.transcript.length])

  const askChange = () => {
    const t = prompt("What should Claude change in the summary?")
    if (!t) return
    void client.call("session.send", { sessionId, text: `Update the session summary: ${t}. Use update_summary.`, selection: [] }).then(() => go(href.session(projectId, sessionId)))
  }
  const md = data?.markdown ?? ""
  return (
    <div className="main">
      <Top><a href={href.project(projectId)}>{project?.name}</a> / <a href={href.session(projectId, sessionId)}>{open?.meta.title}</a> / <b>Wrap up</b></Top>
      <div className="page scroll">
        <div className="page-inner" style={{ maxWidth: 1100 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
            <div className="tabs"><button className={cx(tab === "preview" && "on")} onClick={() => setTab("preview")}>Preview</button><button className={cx(tab === "markdown" && "on")} onClick={() => setTab("markdown")}>Markdown</button></div>
            <div className="grow" />
            <button className="btn sm" onClick={askChange}>Ask Claude to change…</button>
            <button className="btn sm" onClick={() => navigator.clipboard.writeText(md).then(() => toast("Copied markdown"))}><Copy /> Copy</button>
            <button className="btn sm primary" onClick={() => download(`${slug(open?.meta.title ?? "design")}.md`, md)}><Download /> Export .md</button>
          </div>
          <div className="wrap-grid">
            <div className="doc">{tab === "preview" ? <Md text={md} /> : <textarea className="textarea mdsrc" readOnly value={md} />}</div>
            <dl className="props">
              <div><dt>Project</dt><dd>{project?.name}</dd></div>
              <div><dt>Session</dt><dd>{open?.meta.title}</dd></div>
              <div><dt>Boxes on canvas</dt><dd>{data?.nodes ?? "…"}</dd></div>
              <div><dt>Decisions</dt><dd>{data?.parts.decisions.length ?? "…"}</dd></div>
              <div>
                <dt>Context (edit)</dt>
                <dd>
                  <textarea className="textarea" value={ctx} onChange={(e) => { setCtx(e.target.value); setCtxDirty(true) }} />
                  <button className="btn sm" style={{ marginTop: 6 }} disabled={!ctxDirty} onClick={() => client.call("wrapup.setSummary", { sessionId, summary: { context: ctx } }).then((d) => { setData(d); setCtxDirty(false) })}>Save context</button>
                </dd>
              </div>
              <div><dt>Mark as wrapped</dt><dd><button className="btn sm" onClick={() => client.call("sessions.patch", { sessionId, wrapped: !open?.meta.wrapped })}>{open?.meta.wrapped ? "Wrapped ✓" : "Mark wrapped"}</button></dd></div>
            </dl>
          </div>
        </div>
      </div>
    </div>
  )
}

export function Settings() {
  const settings = useStore((s) => s.settings)
  return (
    <div className="main">
      <Top><b>Settings</b></Top>
      <div className="page scroll">
        <div className="page-inner" style={{ maxWidth: 620 }}>
          <div className="section-title" style={{ marginTop: 8 }}>Default model for new sessions</div>
          <select className="input" value={settings.model} onChange={(e) => client.call("settings.set", { model: e.target.value }).then((s) => useStore.setState({ settings: s }))}>
            {MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
          <div className="section-title">Storage</div>
          <div className="muted">Sessions, canvases and decisions are kept in Trellis's private folder (default <span className="mono">~/.trellis</span>, change with <span className="mono">--home</span>). Nothing is written into your repo. A configurable folder inside the repo is planned.</div>
          <div className="section-title">Claude</div>
          <div className="muted">Trellis uses your existing Claude Code login and settings. Run <span className="mono">claude</span> once in a terminal if it asks you to sign in.</div>
        </div>
      </div>
    </div>
  )
}
