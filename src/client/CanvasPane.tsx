import { CaptureUpdateAction, Excalidraw, restoreElements, restoreLibraryItems } from "@excalidraw/excalidraw"
import "@excalidraw/excalidraw/index.css"
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { bump } from "../shared/elements"
import { iconFixes } from "../shared/icons"
import { mergeElements } from "../shared/merge"
import type { El } from "../shared/types"
import { captureCanvas, flushCanvas, setCanvasApi, setCanvasFlusher } from "./canvasBridge"
import { Plus, Refresh, Target } from "./icons"
import type { BoxLink } from "../shared/types"
import { sceneBus, useStore } from "./store"
import { client } from "./ws"

;(window as any).EXCALIDRAW_ASSET_PATH = "/excalidraw-assets/"

interface View {
  scrollX: number
  scrollY: number
  zoom: number
}

export default function CanvasPane({ sessionId }: { sessionId: string }) {
  const open = useStore((s) => s.open)!
  const activity = useStore((s) => s.activity)
  const changes = useStore((s) => s.changes)
  const attach = useStore((s) => s.attach)
  const toast = useStore((s) => s.toast)
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null)
  const sent = useRef(new Map<string, number>())
  const dirty = useRef(new Map<string, El>())
  const timer = useRef<Timer | undefined>(undefined)
  const first = useRef(true)
  const [selected, setSelected] = useState<string[]>([])
  const [view, setView] = useState<View>({ scrollX: 0, scrollY: 0, zoom: 1 })
  const [els, setEls] = useState<El[]>([])
  const review = useStore((s) => s.review)
  const focusBox = useStore((s) => s.focusBox)
  const [links, setLinks] = useState<BoxLink[]>([])
  const build = open.meta.mode === "build"
  // How each box maps onto code on disk. Refreshed when boxes, their paths, or the files change.
  const linkKey = els.filter((e) => !e.isDeleted && e.customData?.kind === "node").map((e) => `${e.id}:${(e.customData?.paths as string[] | undefined)?.join(",") ?? ""}`).join("|") + `#${review?.files.length ?? 0}`
  useEffect(() => {
    if (!build) return setLinks([])
    const t = setTimeout(() => {
      client.call<BoxLink[]>("boxes.links", { sessionId }).then(setLinks).catch(() => {})
    }, 600)
    return () => clearTimeout(t)
  }, [build, linkKey, sessionId])
  const changedBy = useMemo(() => {
    const m = new Map<string, number>()
    for (const f of review?.files ?? []) for (const id of f.nodeIds) m.set(id, (m.get(id) ?? 0) + 1)
    return m
  }, [review])
  const initial = useMemo(() => {
    const restored = restoreElements(open.elements as any, null)
    for (const e of restored) sent.current.set(e.id, e.version)
    return { elements: restored, appState: { scrollToContent: true, theme: "dark" as const }, scrollToContent: true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId])

  const flush = useCallback((): Promise<void> => {
    clearTimeout(timer.current)
    const batch = [...dirty.current.values()]
    dirty.current.clear()
    if (!batch.length) return Promise.resolve()
    return client.call("scene.update", { sessionId, elements: batch }).then(() => {}, () => {})
  }, [sessionId])
  useEffect(() => {
    setCanvasFlusher(flush)
    return () => setCanvasFlusher(null)
  }, [flush])

  // Edits from the browser go to the server, debounced.
  const onChange = useCallback(
    (all: readonly any[], appState: any) => {
      const sel = Object.keys(appState.selectedElementIds ?? {})
      const ids = new Set<string>()
      for (const id of sel) {
        const e = all.find((x) => x.id === id)
        ids.add(e?.containerId ?? id)
      }
      setSelected((prev) => (prev.length === ids.size && prev.every((p) => ids.has(p)) ? prev : [...ids]))
      setView((v) => (v.scrollX === appState.scrollX && v.scrollY === appState.scrollY && v.zoom === appState.zoom.value ? v : { scrollX: appState.scrollX, scrollY: appState.scrollY, zoom: appState.zoom.value }))
      if (first.current) {
        first.current = false
        for (const e of all) sent.current.set(e.id, e.version)
        setEls(all as El[])
        return
      }
      let changed = false
      for (const e of all) {
        if (sent.current.get(e.id) !== e.version) {
          sent.current.set(e.id, e.version)
          dirty.current.set(e.id, JSON.parse(JSON.stringify(e)))
          changed = true
        }
      }
      setEls(all as El[])
      // Icons follow their box when the user drags it, and go when it is deleted.
      const fixes = iconFixes(all as El[])
      if (fixes.length) {
        const byId = new Map(fixes.map((f) => [f.id, bump(f)]))
        setTimeout(() => {
          const api = apiRef.current
          if (!api) return
          api.updateScene({ elements: api.getSceneElementsIncludingDeleted().map((e) => byId.get(e.id) ?? e) as any, captureUpdate: CaptureUpdateAction.NEVER })
        }, 0)
      }
      if (changed) {
        clearTimeout(timer.current)
        timer.current = setTimeout(flush, 350)
      }
    },
    [flush],
  )

  useEffect(
    () => () => {
      clearTimeout(timer.current)
      flush()
      setCanvasApi(null)
    },
    [flush],
  )

  // Edits from the agent come in over the bus.
  useEffect(() => {
    const onScene = (ev: Event) => {
      const api = apiRef.current
      if (!api) return
      const incoming = restoreElements((ev as CustomEvent<El[]>).detail as any, null) as unknown as El[]
      const { merged, changed } = mergeElements(api.getSceneElementsIncludingDeleted() as unknown as El[], incoming)
      if (!changed.length) return
      for (const e of changed) sent.current.set(e.id, e.version)
      api.updateScene({ elements: merged as any, captureUpdate: CaptureUpdateAction.NEVER })
      if (changed.some((e) => !e.isDeleted)) api.scrollToContent(undefined, { fitToViewport: true, viewportZoomFactor: 0.85, animate: true, duration: 400 } as any)
    }
    const onBridge = async (ev: Event) => {
      const { reqId, selection } = (ev as CustomEvent).detail
      const png = await captureCanvas(selection?.length ? selection : undefined).catch(() => null)
      client.call("bridge.respond", { reqId, png }).catch(() => {})
    }
    sceneBus.addEventListener("scene", onScene)
    sceneBus.addEventListener("bridge", onBridge)
    return () => {
      sceneBus.removeEventListener("scene", onScene)
      sceneBus.removeEventListener("bridge", onBridge)
    }
  }, [])

  const rect = (id: string) => {
    const e = els.find((x) => x.id === id && !x.isDeleted)
    if (!e) return null
    return { left: (e.x + view.scrollX) * view.zoom - 6, top: (e.y + view.scrollY) * view.zoom - 6, width: e.width * view.zoom + 12, height: e.height * view.zoom + 12 }
  }

  const openDecisions = open.transcript.filter((i) => i.kind === "decision" && i.status === "open") as Extract<(typeof open.transcript)[number], { kind: "decision" }>[]
  const running = open.meta.status === "running"
  const frames = els.filter((e) => e.type === "frame" && !e.isDeleted)
  const alive = els.filter((e) => !e.isDeleted).length

  return (
    <>
      <Excalidraw
        key={sessionId}
        initialData={initial as any}
        theme="dark"
        excalidrawAPI={(api) => {
          if (apiRef.current === api) return
          apiRef.current = api
          setCanvasApi(api)
          // Icon libraries from ~/.trellis/libraries show up in Excalidraw's Library panel.
          client
            .call<{ items: { id: string; name: string; elements: any[] }[] }>("libraries.get", {})
            .then((r) => {
              if (!r.items.length) return
              const items = restoreLibraryItems(r.items.map((i) => ({ id: i.id, name: i.name, status: "published", created: 0, elements: i.elements })) as any, "published")
              return api.updateLibrary({ libraryItems: items, merge: false, openLibraryMenu: false, defaultStatus: "published" })
            })
            .catch(() => {})
          // Fit once the pane has its real size; at mount it can still be zero.
          setTimeout(() => api.scrollToContent(undefined, { fitToViewport: true, viewportZoomFactor: 0.85 } as any), 150)
        }}
        onChange={onChange}
        UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: false as any, toggleTheme: false } }}
      />
      {!alive && <div className="empty-canvas"><div>Draw here, or ask Claude to sketch it.<br />Anything you draw is visible to the agent.</div></div>}
      <div className="overlay">
        {activity.nodeIds.map((id) => {
          const r = rect(id)
          return r ? <div key={id} className="glow" style={r} /> : null
        })}
        {(changes?.byNode ?? []).map((n) => {
          const r = rect(n.nodeId)
          return r && !running ? <div key={n.nodeId} className="glow changed" style={r} title={`${n.files.length} file(s) changed`} /> : null
        })}
        {build &&
          links.map((l) => {
            const r = rect(l.id)
            if (!r) return null
            const changed = changedBy.get(l.id) ?? 0
            const state = !l.paths.length ? "none" : changed ? "changed" : l.matched ? "ok" : "missing"
            const text = state === "none" ? "No code linked" : state === "changed" ? `${changed} file${changed === 1 ? "" : "s"} changed` : state === "ok" ? `${l.matched} file${l.matched === 1 ? "" : "s"}` : "Not built yet"
            const title = state === "none" ? "This box is not linked to any code yet. Ask the agent to link it." : `${l.paths.join(", ")}${l.sample.length ? `\n${l.sample.join("\n")}` : ""}`
            return (
              <button key={l.id} className={`link-chip ${state}`} style={{ left: r.left + 6, top: r.top + r.height - 4 }} title={title} disabled={state === "none"} onClick={() => focusBox(l.id)}>
                {text}
              </button>
            )
          })}
        {frames.map((f) => {
          const r = rect(f.id)
          if (!r) return null
          const kind = f.customData?.kind
          const key = String(f.customData?.key ?? "")
          const itemId = String(f.customData?.decisionItemId ?? "")
          if (kind === "optionFrame" && openDecisions.some((d) => d.id === itemId) && !running) {
            return (
              <div key={f.id} className="frame-actions" style={{ left: r.left + r.width - 92, top: r.top - 30 }}>
                <button className="btn sm primary" onClick={() => flushCanvas().then(() => client.call("decision.choose", { sessionId, itemId, key })).catch((e) => toast(e.message))}>Choose {key}</button>
              </div>
            )
          }
          return null
        })}
      </div>
      <div className="canvas-bar">
        {selected.length > 0 && (
          <span className="chip">
            <Target /> {selected.length} selected
            <button onClick={() => attach(selected)} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <Plus /> Add to message
            </button>
          </span>
        )}
        {!running && changes && changes.total > 0 && (
          <span className="chip amber">
            {changes.total} file{changes.total === 1 ? "" : "s"} changed
            <button onClick={() => client.call("changes.lookAgain", { sessionId }).catch((e) => toast(e.message))} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <Refresh /> Look again
            </button>
          </span>
        )}
        {activity.warnings.map((w) => <span key={w} className="chip amber">{w}</span>)}
      </div>
    </>
  )
}
