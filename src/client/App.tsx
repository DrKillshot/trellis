import { useEffect } from "react"
import { FolderDialog } from "./FolderDialog"
import { NewProjectDialog } from "./NewProjectDialog"
import { Decisions, Home, ProjectHome, Settings, WrapUp } from "./Pages"
import { SessionView } from "./SessionView"
import { Sidebar } from "./Sidebar"
import { useRoute } from "./router"
import { useStore } from "./store"
import { client } from "./ws"

export function App() {
  const route = useRoute()
  const connected = useStore((s) => s.connected)
  const toasts = useStore((s) => s.toasts)
  useEffect(() => client.connect(), [])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "b") {
        e.preventDefault()
        useStore.getState().toggleSidebar()
      }
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  }, [])
  return (
    <div className="app">
      <Sidebar route={route} />
      {!connected && <div className="toasts"><div className="toast">Connecting to the Trellis server…</div></div>}
      {route.page === "home" && <Home />}
      {route.page === "project" && <ProjectHome projectId={route.projectId} />}
      {route.page === "session" && <SessionView projectId={route.projectId} sessionId={route.sessionId} />}
      {route.page === "wrapup" && <WrapUp projectId={route.projectId} sessionId={route.sessionId} />}
      {route.page === "decisions" && <Decisions projectId={route.projectId} />}
      {route.page === "settings" && <Settings />}
      <FolderDialog />
      <NewProjectDialog />
      <div className="toasts">{toasts.map((t) => <div key={t.id} className="toast">{t.text}</div>)}</div>
    </div>
  )
}
