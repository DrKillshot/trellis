import { useEffect, useState } from "react"
import { Folder, X } from "./icons"
import { go, href } from "./router"
import { rememberProject, useStore } from "./store"
import { cx } from "./util"
import { client } from "./ws"

interface Listing {
  path: string
  parent: string | null
  home: string
  isRepo: boolean
  dirs: { name: string; path: string; isRepo: boolean }[]
}

async function addAndGo(path: string) {
  const p = await client.call("projects.add", { path })
  await useStore.getState().loadProjects()
  rememberProject(p.id)
  go(href.project(p.id))
}

/** Opens the native folder picker (Finder on macOS); falls back to the in-app browser elsewhere. */
export async function openFolder() {
  const st = useStore.getState()
  try {
    const r = await client.call<{ supported: boolean; path?: string | null }>("fs.pick")
    if (!r.supported) return useStore.setState({ folderDialog: true })
    if (r.path) await addAndGo(r.path)
  } catch (e) {
    st.toast((e as Error).message)
  }
}

export function FolderDialog() {
  const open = useStore((s) => s.folderDialog)
  const [list, setList] = useState<Listing | null>(null)
  const [hidden, setHidden] = useState(false)
  const [sel, setSel] = useState<string | null>(null)
  const pick = useStore((s) => s.folderPick)
  const close = () => useStore.setState({ folderDialog: false, folderPick: null })
  const load = (path?: string) =>
    client.call<Listing>("fs.list", { path, showHidden: hidden }).then((l) => {
      setList(l)
      setSel(null)
    }).catch((e) => useStore.getState().toast(e.message))
  useEffect(() => {
    if (open) void load(list?.path)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, hidden])
  if (!open) return null

  const crumbs: { name: string; path: string }[] = []
  if (list) {
    const parts = list.path.split("/").filter(Boolean)
    crumbs.push({ name: "/", path: "/" })
    parts.forEach((p, i) => crumbs.push({ name: p, path: "/" + parts.slice(0, i + 1).join("/") }))
  }
  const target = sel ?? list?.path

  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="dialog" style={{ width: "min(640px, 100%)" }}>
        <div className="dialog-head">
          <h3 className="grow">{pick ? "Choose a location" : "Open a folder"}</h3>
          <button className="icon-btn" onClick={close}><X /></button>
        </div>
        <div className="fp-path">
          {list && <button onClick={() => load(list.home)}>Home</button>}
          {crumbs.map((c, i) => (
            <span key={c.path} style={{ display: "inline-flex", alignItems: "center" }}>
              {i > 1 && <span className="muted">/</span>}
              <button onClick={() => load(c.path)}>{c.name}</button>
            </span>
          ))}
        </div>
        <div className="fp-list scroll">
          {list?.parent && (
            <button className="fp-row" onClick={() => load(list.parent!)}><Folder /> <span className="muted">..</span></button>
          )}
          {list?.dirs.map((d) => (
            <button key={d.path} className={cx("fp-row", sel === d.path && "sel")} onClick={() => setSel(d.path)} onDoubleClick={() => load(d.path)}>
              <Folder /> <span className="grow" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{d.name}</span>
              {d.isRepo && <span className="badge">git</span>}
            </button>
          ))}
          {list && !list.dirs.length && <div className="muted" style={{ padding: 16 }}>No folders here.</div>}
        </div>
        <div className="dialog-foot">
          <label className="muted" style={{ display: "flex", gap: 6, alignItems: "center", marginRight: "auto", fontSize: 12.5 }}>
            <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} /> Show hidden
          </label>
          <span className="muted mono" style={{ fontSize: 12, maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{target}</span>
          <button className="btn primary" disabled={!target} onClick={() => {
            if (!target) return
            if (pick) {
              pick(target)
              return close()
            }
            addAndGo(target).then(close).catch((e) => useStore.getState().toast(e.message))
          }}>{pick ? "Choose" : "Open"}</button>
        </div>
      </div>
    </div>
  )
}
