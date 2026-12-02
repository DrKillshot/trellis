import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { client } from "./ws"
import { Composer } from "./Composer"
import { RecordDialog } from "./RecordDialog"
import { Doc, Layout } from "./icons"
import { go, href } from "./router"
import { useStore } from "./store"
import { Transcript } from "./Transcript"
import { cx } from "./util"

const CanvasPane = lazy(() => import("./CanvasPane"))

function loadWidth(): number {
  try {
    return Number(localStorage.getItem("trellis.canvas")) || 0
  } catch {
    return 0
  }
}

export function SessionView({ projectId, sessionId }: { projectId: string; sessionId: string }) {
  const open = useStore((s) => s.open)
  const loading = useStore((s) => s.openLoading)
  const project = useStore((s) => s.projects.find((p) => p.id === projectId))
  const openSession = useStore((s) => s.openSession)
  const [showCanvas, setShowCanvas] = useState(true)
  const [width, setWidth] = useState(loadWidth)
  const [drag, setDrag] = useState(false)
  const body = useRef<HTMLDivElement>(null)

  // Always reload on entry: the copy in memory can be older than what the server has (canvas edits, agent drawing).
  const [fresh, setFresh] = useState<string | null>(null)
  const connected = useStore((s) => s.connected)
  useEffect(() => {
    if (!connected) return
    let live = true
    setFresh(null)
    void openSession(sessionId).then(() => live && setFresh(sessionId))
    return () => {
      live = false
    }
  }, [sessionId, openSession, connected])

  // Look for code changes when the window regains focus.
  useEffect(() => {
    const f = () => void useStore.getState().refreshChanges()
    window.addEventListener("focus", f)
    const t = setInterval(f, 30_000)
    return () => {
      window.removeEventListener("focus", f)
      clearInterval(t)
    }
  }, [])

  if (!open || open.meta.id !== sessionId || fresh !== sessionId) return <div className="main"><div className="muted" style={{ margin: "auto" }}>{loading ? "Opening…" : "Session not found"}</div></div>

  const total = body.current?.clientWidth ?? 1200
  const canvasW = Math.min(Math.max(width || Math.round(total * 0.56), 320), Math.max(320, total - 380))

  function startDrag(e: React.PointerEvent) {
    e.preventDefault()
    setDrag(true)
    const startX = e.clientX
    const start = canvasW
    const move = (ev: PointerEvent) => setWidth(start + (startX - ev.clientX))
    const up = () => {
      setDrag(false)
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      setWidth((w) => {
        try {
          localStorage.setItem("trellis.canvas", String(w))
        } catch {
          /* private mode */
        }
        return w
      })
    }
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
  }

  const rename = () => {
    const t = prompt("Rename session", open.meta.title)
    if (t?.trim()) void client.call("sessions.patch", { sessionId, title: t.trim() })
  }

  return (
    <div className="main">
      <div className="topbar">
        <div className="crumb grow">
          <a href={href.project(projectId)}>{project?.name ?? "project"}</a> /
          <b onDoubleClick={rename} title="Double-click to rename">{open.meta.title}</b>
        </div>
        <button className={cx("btn sm ghost")} onClick={() => setShowCanvas(!showCanvas)} title="Toggle canvas"><Layout /> Canvas</button>
        <button className="btn sm" onClick={() => go(href.wrapup(projectId, sessionId))}><Doc /> Wrap up</button>
      </div>
      <div className="session" ref={body}>
        <div className={cx("chat", !showCanvas && "full")}>
          <Transcript />
          <Composer />
        </div>
        {showCanvas && (
          <>
            <div className={cx("splitter", drag && "drag")} onPointerDown={startDrag} />
            <div className="canvas-pane" style={{ width: canvasW }}>
              <Suspense fallback={<div className="canvas-loading">Loading canvas…</div>}>
                <CanvasPane sessionId={sessionId} />
              </Suspense>
            </div>
          </>
        )}
      </div>
      <RecordDialog sessionId={sessionId} />
    </div>
  )
}
