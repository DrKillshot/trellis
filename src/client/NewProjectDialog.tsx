import { useEffect, useRef, useState } from "react"
import { X } from "./icons"
import { go, href } from "./router"
import { rememberProject, useStore } from "./store"
import { client } from "./ws"

interface Check {
  base: string
  path: string
  error: string | null
}

const LAST = "trellis.newProjectBase"
const read = () => {
  try {
    return localStorage.getItem(LAST) ?? ""
  } catch {
    return ""
  }
}

export function NewProjectDialog() {
  const open = useStore((s) => s.newProjectDialog)
  const toast = useStore((s) => s.toast)
  const [name, setName] = useState("")
  const [base, setBase] = useState(read)
  const [git, setGit] = useState(true)
  const [check, setCheck] = useState<Check | null>(null)
  const [busy, setBusy] = useState(false)
  const [touched, setTouched] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const close = () => useStore.setState({ newProjectDialog: false })

  useEffect(() => {
    if (!open) return
    setName("")
    setTouched(false)
    setBase(read())
    setTimeout(() => nameRef.current?.focus(), 30)
  }, [open])

  // What would be created, and whether it can be. Asked of the server because only it can see the disk.
  useEffect(() => {
    if (!open) return
    let live = true
    const t = setTimeout(() => {
      client.call<Check>("projects.checkNew", { name, base }).then((c) => live && setCheck(c)).catch(() => {})
    }, 150)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [open, name, base])

  if (!open) return null

  async function choose() {
    try {
      const r = await client.call<{ supported: boolean; path?: string | null }>("fs.pick")
      if (r.supported) {
        if (r.path) setBase(r.path)
        return
      }
      useStore.setState({ folderDialog: true, folderPick: (p) => setBase(p) })
    } catch (e) {
      toast((e as Error).message)
    }
  }

  async function create() {
    if (busy || !check || check.error) return setTouched(true)
    setBusy(true)
    try {
      const p = await client.call<{ id: string }>("projects.create", { name, base, git })
      try {
        localStorage.setItem(LAST, check.base)
      } catch {
        /* private mode */
      }
      await useStore.getState().loadProjects()
      rememberProject(p.id)
      close()
      go(href.project(p.id))
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const showError = check?.error && (touched || name.trim() !== "") ? check.error : null
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog" style={{ width: "min(480px, 100%)" }} onKeyDown={(e) => e.key === "Escape" && close()}>
        <div className="dialog-head">
          <h3 className="grow">New project</h3>
          <button className="icon-btn" onClick={close}><X /></button>
        </div>
        <div className="dialog-body">
          <div className="field">
            <label>Name</label>
            <input ref={nameRef} className="input" value={name} placeholder="order-service" spellCheck={false} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void create()} />
          </div>
          <div className="field">
            <label>Location</label>
            <div style={{ display: "flex", gap: 8 }}>
              <input className="input" value={base} placeholder="~/Projects" spellCheck={false} onChange={(e) => setBase(e.target.value)} />
              <button className="btn" onClick={() => void choose()}>Choose…</button>
            </div>
          </div>
          <div className="np-path mono">
            <span className="muted">Creates</span> {check ? check.path : "…"}
          </div>
          {showError && <div className="np-error">{showError}</div>}
          <div className="field">
            <label style={{ fontWeight: 400, fontSize: 13, color: "hsl(var(--foreground))" }}>
              <input type="checkbox" checked={git} onChange={(e) => setGit(e.target.checked)} /> Start a git repository
            </label>
            <span className="muted" style={{ fontSize: 12, marginLeft: 22 }}>Review and Build from this need one.</span>
          </div>
        </div>
        <div className="dialog-foot">
          <button className="btn" onClick={close}>Cancel</button>
          <button className="btn primary" disabled={busy || !name.trim() || !!check?.error} onClick={() => void create()}>Create project</button>
        </div>
      </div>
    </div>
  )
}
