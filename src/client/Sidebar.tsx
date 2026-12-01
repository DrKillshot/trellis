import { useState } from "react"
import { relativeTime } from "../shared/time"
import { client } from "./ws"
import { Chevron, Gear, Logo, Plus, Trash, Log } from "./icons"
import { go, href, type Route } from "./router"
import { useStore } from "./store"
import { cx } from "./util"

export function Sidebar({ route }: { route: Route }) {
  const { projects, sessions, connected } = useStore()
  const [closed, setClosed] = useState<Record<string, boolean>>({})
  const activeProject = "projectId" in route ? route.projectId : projects[0]?.id
  const activeSession = route.page === "session" || route.page === "wrapup" ? route.sessionId : null

  async function newSession(projectId: string) {
    try {
      const meta = await client.call("sessions.create", { projectId })
      go(href.session(projectId, meta.id))
    } catch (e) {
      useStore.getState().toast((e as Error).message)
    }
  }
  async function remove(projectId: string, id: string, title: string) {
    if (!confirm(`Delete "${title}"? The canvas and chat are removed. Saved decisions stay in the log.`)) return
    await client.call("sessions.delete", { sessionId: id })
    if (activeSession === id) go(href.project(projectId))
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-head">
        <a className="logo grow" href={href.home()}>
          <Logo /> Trellis
        </a>
        <button className="icon-btn" title="New design session" disabled={!activeProject} onClick={() => activeProject && newSession(activeProject)}>
          <Plus />
        </button>
      </div>
      <div className="side-scroll scroll">
        {projects.length === 0 && <div className="muted" style={{ padding: "12px 10px", fontSize: 13 }}>No projects yet. Run <span className="mono">trellis</span> inside a repo, or use Claude Code there once.</div>}
        {projects.map((p) => {
          const list = sessions[p.id] ?? []
          const isClosed = closed[p.id]
          return (
            <div key={p.id} className={cx("group", isClosed && "closed")}>
              <button className="group-head" onClick={() => setClosed({ ...closed, [p.id]: !isClosed })}>
                <Chevron />
                <span className="name" title={p.path}>{p.name}</span>
                <span
                  className="icon-btn"
                  style={{ width: 22, height: 22 }}
                  title="New session in this project"
                  onClick={(e) => {
                    e.stopPropagation()
                    void newSession(p.id)
                  }}
                >
                  <Plus />
                </span>
              </button>
              <div className="rows">
                {list.map((m) => (
                  <a key={m.id} className={cx("row", activeSession === m.id && "active")} href={href.session(p.id, m.id)}>
                    <span className={cx("dot", m.status)} title={m.status} />
                    <span className="title">{m.title}</span>
                    <span className="time">{relativeTime(m.updatedAt)}</span>
                    <button className="del icon-btn" style={{ width: 22, height: 22, position: "absolute", right: 6 }} title="Delete" onClick={(e) => { e.preventDefault(); void remove(p.id, m.id, m.title) }}>
                      <Trash />
                    </button>
                  </a>
                ))}
                {!list.length && <a className="row muted" href={href.project(p.id)}><span className="title" style={{ fontSize: 13 }}>No sessions yet</span></a>}
              </div>
            </div>
          )
        })}
      </div>
      <div className="side-foot">
        <a className={cx("foot-link grow", route.page === "decisions" && "active")} href={activeProject ? href.decisions(activeProject) : "#"} title="Decision log">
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
