import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { GitCommitResult, GitFile, GitPushResult, GitStatus } from "../shared/types"
import { Chevron } from "./icons"
import { cx } from "./util"
import { client } from "./ws"

type Note = { kind: "ok" | "warn" | "err"; text: string; rebase?: boolean } | null
const LETTER: Record<GitFile["status"], string> = { M: "M", A: "A", D: "D", R: "R", U: "!", "?": "A" }
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`

/**
 * Commit and push straight from the Changes tab: no agent turn, so no tokens.
 * The file list is git's own (what a commit would really contain), pre-ticked with what the agent edited.
 */
export default function CommitBox({ sessionId, view, tick }: { sessionId: string; view: "local" | "branch"; tick: unknown }) {
  const [st, setSt] = useState<GitStatus | null>(null)
  /** Explicit ticks and un-ticks. Anything not here follows the default: the agent's files and whatever is already staged. */
  const [choice, setChoice] = useState<Map<string, boolean>>(new Map())
  const [message, setMessage] = useState("")
  const [open, setOpen] = useState(true)
  const [busy, setBusy] = useState<"commit" | "push" | null>(null)
  const [note, setNote] = useState<Note>(null)
  const all = useRef<HTMLInputElement>(null)
  const inflight = useRef(false)

  const load = useCallback(async () => {
    if (inflight.current) return
    inflight.current = true
    try {
      setSt(await client.call<GitStatus>("git.status", { sessionId }))
    } catch {
      /* the next review event tries again */
    } finally {
      inflight.current = false
    }
  }, [sessionId])

  useEffect(() => {
    setSt(null)
    setChoice(new Map())
    setMessage("")
    setNote(null)
  }, [sessionId])
  useEffect(() => {
    void load()
  }, [load, tick])

  const files = st?.files ?? []
  const isOn = (f: GitFile) => choice.get(f.path) ?? (f.status !== "U" && (!!f.agent || f.staged))
  const picked = useMemo(() => files.filter(isOn), [files, choice]) // eslint-disable-line react-hooks/exhaustive-deps
  const everything = files.length > 0 && picked.length === files.length
  useEffect(() => {
    if (all.current) all.current.indeterminate = picked.length > 0 && picked.length < files.length
  }, [picked.length, files.length])

  if (!st || !st.git) return null
  const hasCommits = st.ahead > 0 || !st.upstream
  // Nothing to commit and nothing to push: stay out of the way.
  if (!files.length && !(st.ahead > 0)) return null
  // The whole-branch view only ever pushes: there is nothing to do when everything is already up.
  if (view === "branch" && st.ahead === 0) return null
  const where = st.upstream ?? (st.remote && st.branch ? `${st.remote}/${st.branch}` : null)

  const set = (path: string, on: boolean) => setChoice((m) => new Map(m).set(path, on))
  const setAll = (on: boolean) => setChoice(new Map(files.map((f) => [f.path, on && f.status !== "U"])))

  async function push(): Promise<boolean> {
    setBusy("push")
    try {
      const r = await client.call<GitPushResult>("git.push", { sessionId })
      if (r.ok) return true
      setNote({ kind: r.rejected ? "warn" : "err", text: r.error, rebase: r.rejected })
      return false
    } catch (e) {
      setNote({ kind: "err", text: (e as Error).message })
      return false
    } finally {
      setBusy(null)
    }
  }

  async function commit(thenPush: boolean) {
    if (!message.trim()) return setNote({ kind: "err", text: "Enter a commit message" })
    if (!picked.length) return setNote({ kind: "err", text: "Select at least one file" })
    setNote(null)
    setBusy("commit")
    let made: Extract<GitCommitResult, { ok: true }> | null = null
    try {
      const r = await client.call<GitCommitResult>("git.commit", { sessionId, message, paths: picked.map((f) => f.path) })
      if (!r.ok) {
        setBusy(null)
        return setNote({ kind: "err", text: r.error })
      }
      made = r
    } catch (e) {
      setBusy(null)
      return setNote({ kind: "err", text: (e as Error).message })
    }
    setMessage("")
    setChoice(new Map())
    const what = `Committed ${made.commit} (${plural(made.files, "file")})`
    if (!thenPush) {
      setBusy(null)
      setNote({ kind: "ok", text: `${what}. Not pushed yet.` })
    } else if (await push()) {
      const s = await client.call<GitStatus>("git.status", { sessionId }).catch(() => null)
      setNote({ kind: "ok", text: `${what} and pushed to ${s?.upstream ?? where}.` })
    } else {
      setNote((n) => (n ? { ...n, text: `${what}. ${n.text}` } : n))
    }
    await load()
  }

  async function pushOnly() {
    setNote(null)
    if (await push()) {
      const s = await client.call<GitStatus>("git.status", { sessionId }).catch(() => null)
      setNote({ kind: "ok", text: `Pushed to ${s?.upstream ?? where}.` })
    }
    await load()
  }

  /** The one place this panel can spend tokens, and only when pressed. */
  async function askRebase() {
    try {
      await client.call("session.send", { sessionId, text: "My push was rejected: the remote branch has commits I do not have. Fetch, rebase this branch onto it, resolve any conflicts, and tell me when it is ready to push. Do not push or force-push yourself.", selection: [], imageBase64: null })
      setNote({ kind: "ok", text: "Asked Claude to rebase. Switch to Canvas to follow along." })
    } catch (e) {
      setNote({ kind: "err", text: (e as Error).message })
    }
  }
  const noteView = note && (
    <div className={cx("cbox-note", note.kind)}>
      {note.text}
      {note.rebase && <> <button className="link" onClick={() => void askRebase()} title="Sends one message to the agent, which uses tokens">Ask Claude to rebase</button></>}
    </div>
  )

  const identity = st.identity
  const head = (
    <div className="cbox-branch">
      <span className="mono cbox-name" title="The branch you are on">{st.branch ?? `detached at ${st.detached ?? "?"}`}</span>
      {st.ahead > 0 && <span className="tag mute">{st.ahead} ahead</span>}
      {st.behind > 0 && <span className="tag amber">{st.behind} behind</span>}
      <span className="mono muted small cbox-up">{st.upstream ?? "no upstream"}</span>
      <span className="grow" />
      {view === "local" && files.length > 0 && (
        <button className="cbox-toggle" onClick={() => setOpen((o) => !o)} title={open ? "Hide the file list" : "Show the file list"} aria-expanded={open}>
          <Chevron cls={open ? "down" : ""} />
        </button>
      )}
    </div>
  )

  const banners: { kind: "info" | "warn" | "err"; text: string }[] = []
  if (st.onBase && files.length > 0 && view === "local") banners.push({ kind: "warn", text: `You are on ${st.branch}, the base branch. A commit here skips the review.` })
  if (!st.branch && st.detached) banners.push({ kind: "warn", text: "Detached HEAD: you can commit, but there is no branch to push. Create one first." })
  if (st.merging) banners.push({ kind: "warn", text: "A merge is in progress. Finish it before committing selected files." })
  if (!identity && files.length > 0) banners.push({ kind: "err", text: 'Git does not know who you are. Run git config --global user.name "Your Name" and git config --global user.email "you@example.com".' })
  if (!st.upstream && st.branch && st.remote && view === "local") banners.push({ kind: "info", text: `Push will set ${st.remote}/${st.branch} as the upstream for this branch.` })
  if (!st.remote) banners.push({ kind: "info", text: "No remote is set up, so there is nowhere to push yet." })

  // Whole branch, or a clean tree: pushing is all there is to do.
  if (view === "branch" || !files.length) {
    return (
      <div className="cbox">
        {head}
        {banners.filter((b) => b.kind !== "info" || !st.remote).map((b, i) => <div key={i} className={cx("cbox-banner", b.kind)}>{b.text}</div>)}
        <div className="cbox-act">
          <span className="muted small">{hasCommits && st.ahead > 0 ? `${plural(st.ahead, "commit")} not pushed` : ""}</span>
          <span className="grow" />
          <button className="btn primary sm" disabled={busy !== null || !st.remote || !st.branch || st.ahead === 0} onClick={() => void pushOnly()}>
            {busy === "push" ? "Pushing…" : st.ahead > 0 ? `Push ${st.ahead}` : "Push"}
          </button>
        </div>
        {noteView}
      </div>
    )
  }

  return (
    <div className="cbox">
      {head}
      {banners.map((b, i) => <div key={i} className={cx("cbox-banner", b.kind)}>{b.text}</div>)}
      {open && (
        <div className="cbox-files">
          <label className="cbox-row cbox-all">
            <input ref={all} type="checkbox" checked={everything} onChange={(e) => setAll(e.target.checked)} aria-label="Select all files" />
            <span className="cbox-grow">{everything ? `All ${files.length} files selected` : picked.length === 0 ? "No files selected" : `${picked.length} of ${files.length} files selected`}</span>
            {choice.size > 0 && <button className="link" onClick={(e) => { e.preventDefault(); setChoice(new Map()) }} title="Tick what the agent edited, and whatever you staged yourself">Back to the default</button>}
          </label>
          <div className="cbox-list">
            {files.map((f) => (
              <label key={f.path} className={cx("cbox-row", !f.agent && "dim")}>
                <input type="checkbox" checked={isOn(f)} disabled={f.status === "U"} onChange={(e) => set(f.path, e.target.checked)} aria-label={`Include ${f.path}`} />
                <span className={cx("cbox-st", f.status)} title={{ M: "Changed", A: "New", D: "Deleted", R: "Renamed", U: "Merge conflict", "?": "New" }[f.status]}>{LETTER[f.status]}</span>
                <span className="mono cbox-path cbox-grow" title={f.path}>{f.path}</span>
                {f.staged && <span className="tag mute" title="You staged this one yourself">staged</span>}
                <span className="mono stat-add">+{f.add}</span>
                <span className="mono stat-del">−{f.del}</span>
              </label>
            ))}
          </div>
        </div>
      )}
      <div className="cbox-form">
        <textarea
          className="cbox-msg"
          rows={2}
          value={message}
          onChange={(e) => { setMessage(e.target.value); if (note?.kind === "err") setNote(null) }}
          placeholder="Commit message"
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !busy) {
              e.preventDefault()
              void commit(true)
            }
          }}
        />
        <div className="cbox-act">
          <span className="muted small cbox-who">{identity ? `Committing as ${identity.name}` : ""}</span>
          <span className="grow" />
          <button className="btn sm" disabled={busy !== null} onClick={() => void commit(false)}>{busy === "commit" ? "Committing…" : "Commit"}</button>
          <button className="btn primary sm" disabled={busy !== null || !st.remote || !st.branch} onClick={() => void commit(true)} title={!st.remote ? "No remote to push to" : "Commit, then push. ⌘↵"}>
            {busy === "push" ? "Pushing…" : "Commit and push"}
          </button>
        </div>
        {noteView}
      </div>
    </div>
  )
}
