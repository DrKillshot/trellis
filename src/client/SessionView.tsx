import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { client } from "./ws"
import { Composer } from "./Composer"
import { RecordDialog } from "./RecordDialog"
import { Doc, Expand, Layout, Shrink } from "./icons"
import { getCanvasApi } from "./canvasBridge"
import { go, href } from "./router"
import { useStore } from "./store"
import { Transcript } from "./Transcript"
import { cx } from "./util"

const CanvasPane = lazy(() => import("./CanvasPane"))
const ReviewPane = lazy(() => import("./ReviewPane"))

/** Share of the working area the canvas takes. Half and half unless the user has dragged it. */
function loadRatio(): number {
  try {
    const r = Number(localStorage.getItem("trellis.canvasRatio"))
    return r >= 0.2 && r <= 0.8 ? r : 0.5
  } catch {
    return 0.5
  }
}

export function SessionView({ projectId, sessionId }: { projectId: string; sessionId: string }) {
  const open = useStore((s) => s.open)
  const loading = useStore((s) => s.openLoading)
  const project = useStore((s) => s.projects.find((p) => p.id === projectId))
  const openSession = useStore((s) => s.openSession)
  const [showCanvas, setShowCanvas] = useState(true)
  const [pane, setPane] = useState<"canvas" | "changes">("canvas")
  const paneRequest = useStore((st) => st.paneRequest)
  useEffect(() => {
    if (!paneRequest) return
    setPane("changes")
    setShowCanvas(true)
    void useStore.getState().loadReview()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paneRequest])
  const review = useStore((s) => s.review)
  const [ratio, setRatio] = useState(loadRatio)
  const [drag, setDrag] = useState(false)
  const [full, setFull] = useState(false)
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

  // Full screen: Esc leaves it, Ctrl/Cmd+Shift+F toggles it.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && full && !(e.target as HTMLElement | null)?.closest?.("input, textarea, select, dialog")) setFull(false)
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault()
        setFull((f) => !f)
      }
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  }, [full])
  useEffect(() => setFull(false), [sessionId])
  // The canvas has a new size: fit the drawing to it again.
  useEffect(() => {
    const t = setTimeout(() => getCanvasApi()?.scrollToContent(undefined, { fitToViewport: true, viewportZoomFactor: 0.85, animate: true, duration: 250 } as any), 120)
    return () => clearTimeout(t)
  }, [full])

  if (!open || open.meta.id !== sessionId || fresh !== sessionId) return <div className="main"><div className="muted" style={{ margin: "auto" }}>{loading ? "Opening…" : "Session not found"}</div></div>

  function startDrag(e: React.PointerEvent) {
    e.preventDefault()
    const box = body.current
    if (!box) return
    setDrag(true)
    const rect = box.getBoundingClientRect()
    const clamp = (r: number) => Math.min(Math.max(r, 320 / rect.width), 1 - 360 / rect.width)
    let latest = ratio
    // The ratio follows the pointer's position, so the divider stays under the cursor from the first pixel.
    const move = (ev: PointerEvent) => {
      latest = clamp((rect.right - ev.clientX) / rect.width)
      setRatio(latest)
    }
    const up = () => {
      setDrag(false)
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      try {
        localStorage.setItem("trellis.canvasRatio", String(latest))
      } catch {
        /* private mode */
      }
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
        <div className="seg">
          <button className={cx(showCanvas && pane === "canvas" && "on")} onClick={() => { setPane("canvas"); setShowCanvas(true) }}>Canvas</button>
          <button className={cx(showCanvas && pane === "changes" && "on")} onClick={() => { setPane("changes"); setShowCanvas(true); void useStore.getState().loadReview() }}>
            Changes{review && review.files.length > 0 && <span className="count">{review.pending || review.files.length}</span>}
          </button>
        </div>
        <button className="icon-btn" onClick={() => { setShowCanvas(true); setFull(true) }} title="Full screen (Ctrl/Cmd+Shift+F)"><Expand /></button>
        <button className="icon-btn" onClick={() => setShowCanvas(!showCanvas)} title={showCanvas ? "Hide the side panel" : "Show the side panel"}><Layout /></button>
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
            <div className={cx("canvas-pane", full && "full")} style={full ? undefined : { width: `calc(${ratio * 100}% - 4px)` }}>
              {full && <button className="exit-full" onClick={() => setFull(false)}><Shrink /> Exit full screen <kbd>Esc</kbd></button>}
              <Suspense fallback={<div className="canvas-loading">Loading canvas…</div>}>
                <CanvasPane sessionId={sessionId} />
                {pane === "changes" && <ReviewPane sessionId={sessionId} />}
              </Suspense>
            </div>
          </>
        )}
      </div>
      <RecordDialog sessionId={sessionId} />
    </div>
  )
}
