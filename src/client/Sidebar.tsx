import { useEffect, useRef, useState } from "react"
import { relativeTime } from "../shared/time"
import { client } from "./ws"
import { openFolder } from "./FolderDialog"
import { Chevron, Folder, Gear, Log, Logo, PanelLeft, Plus, Trash } from "./icons"
import { go, href, type Route } from "./router"
import { rememberProject, useStore } from "./store"
import { cx } from "./util"

export function Sidebar({ route }: { route: Route }) {
  const { projects, sessions, connected, currentProject, sidebarOpen, toggleSidebar } = useStore()
  const [menu, setMenu] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const routeProject = "projectId" in route ? route.projectId : null
  const current = projects.find((p) => p.id === (routeProject ?? currentProject)) ?? projects[0]
  const activeSession = route.page === "session" || route.page === "wrapup" ? route.sessionId : null

  useEffect(() => {
    if (routeProject) rememberProject(routeProject)
  }, [routeProject])
  useEffect(() => {
    if (!menu) return
    const off = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setMenu(false)
    window.addEventListener("mousedown", off)
    return () => window.removeEventListener("mousedown", off)
  }, [menu])

  const list = current ? sessions[current.id] ?? [] : []

  async function newSession() {
    if (!current) return
    try {
      const meta = await client.call("sessions.create", { projectId: current.id })
      go(href.session(current.id, meta.id))
    } catch (e) {
      useStore.getState().toast((e as Error).message)
    }
  }
  async function remove(id: string, title: string) {
    if (!confirm(`Delete "${title}"? The canvas and chat are removed. Saved decisions stay in the log.`)) return
    await client.call("sessions.delete", { sessionId: id })
    if (activeSession === id && current) go(href.project(current.id))
  }

  if (!sidebarOpen)
    return (
      <aside className="sidebar rail">
        <button className="icon-btn" title="Show sidebar (Ctrl/Cmd+B)" onClick={toggleSidebar}><PanelLeft /></button>
        <button className="icon-btn" title="New design session" disabled={!current} onClick={newSession}><Plus /></button>
        <span className="grow" />
        <a className="icon-btn" href={current ? href.decisions(current.id) : "#"} title="Decision log"><Log /></a>
        <a className="icon-btn" href={href.settings()} title="Settings"><Gear /></a>
        <span className={cx("conn", !connected && "off")} title={connected ? "Connected" : "Reconnecting…"}><span className="dot" /></span>
      </aside>
    )

  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <a className="logo grow" href={href.home()}>
          <Logo /> Trellis
        </a>
        <button className="icon-btn" title="New design session" disabled={!current} onClick={newSession}>
          <Plus />
        </button>
        <button className="icon-btn" title="Hide sidebar (Ctrl/Cmd+B)" onClick={toggleSidebar}>
          <PanelLeft />
        </button>
      </div>
      <div className="proj-switch" ref={box}>
        <button className="proj-btn" onClick={() => setMenu(!menu)}>
          <Folder />
          <span className="grow" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 500 }}>{current?.name ?? "Open a folder"}</span>
          <span style={{ display: "inline-flex", transform: "rotate(90deg)" }}><Chevron /></span>
        </button>
        {menu && (
          <div className="popover">
            {projects.map((p) => (
              <button key={p.id} className={cx("pop-item", p.id === current?.id && "active")} title={p.path} onClick={() => { setMenu(false); rememberProject(p.id); go(href.project(p.id)) }}>
                <span className="grow" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name}</span>
                <span className="muted" style={{ fontSize: 11.5 }}>{relativeTime(p.lastActiveAt)}</span>
              </button>
            ))}
            <div className="pop-sep" />
            <button className="pop-item" onClick={() => { setMenu(false); useStore.setState({ newProjectDialog: true }) }}><Plus /> New project…</button>
            <button className="pop-item" onClick={() => { setMenu(false); void openFolder() }}><Folder /> Open folder…</button>
            <a className="pop-item" href={href.home()} onClick={() => setMenu(false)}>All projects</a>
          </div>
        )}
      </div>
      <div className="side-scroll scroll">
        {current &&
          list.map((m) => (
            <a key={m.id} className={cx("row", activeSession === m.id && "active")} href={href.session(current.id, m.id)}>
              <span className={cx("dot", m.status)} title={m.status} />
              <span className="title">{m.title}</span>
              <span className="time">{relativeTime(m.updatedAt)}</span>
              <button className="del icon-btn" style={{ width: 22, height: 22, position: "absolute", right: 6 }} title="Delete" onClick={(e) => { e.preventDefault(); void remove(m.id, m.title) }}>
                <Trash />
              </button>
            </a>
          ))}
        {current && !list.length && <div className="muted" style={{ padding: "8px 10px", fontSize: 13 }}>No sessions yet. Press + to start one.</div>}
        {!current && <div className="muted" style={{ padding: "8px 10px", fontSize: 13 }}>Open a folder to begin.</div>}
      </div>
      <div className="side-foot">
        <a className={cx("foot-link grow", route.page === "decisions" && "active")} href={current ? href.decisions(current.id) : "#"} title="Decision log">
          <Log /> Decisions
        </a>
        <a className={cx("foot-link", route.page === "settings" && "active")} href={href.settings()} title="Settings">
          <Gear />
        </a>
        <span className={cx("conn", !connected && "off")} title={connected ? "Connected" : "Reconnecting…"}>
          <span className="dot" />
        </span>
      </div>
    </aside>
  )
}
