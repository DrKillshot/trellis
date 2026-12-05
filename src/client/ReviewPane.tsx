import { useEffect, useMemo, useRef, useState } from "react"
import type { DiffLine } from "../shared/diffparse"
import type { Decision, ReviewComment, ReviewFile } from "../shared/types"
import CommitBox from "./CommitBox"
import { Md } from "./Markdown"
import { highlightLine, languageFor, loadLanguage } from "./highlight"
import { Chevron, Plus, Trash } from "./icons"
import { useStore } from "./store"
import { cx } from "./util"
import { client } from "./ws"

const ROW_CAP = 500
const STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: "Pending", cls: "amber" },
  sent: { label: "Sent", cls: "info" },
  addressed: { label: "Addressed", cls: "ok" },
  replied: { label: "Replied", cls: "mute" },
}

type Target = { file: string; line: number; side: "new" | "old" }
const same = (a: Target | null, b: Target) => !!a && a.file === b.file && a.line === b.line && a.side === b.side

export default function ReviewPane({ sessionId }: { sessionId: string }) {
  const review = useStore((s) => s.review)
  const since = useStore((s) => s.reviewSince)
  const view = useStore((s) => s.reviewView)
  const setView = useStore((s) => s.setReviewView)
  const loadReview = useStore((s) => s.loadReview)
  const running = useStore((s) => s.open?.meta.status === "running")
  const toast = useStore((s) => s.toast)
  const [composer, setComposer] = useState<Target | null>(null)
  const [decisions, setDecisions] = useState<Decision[]>([])
  const [note, setNote] = useState("")
  const [sending, setSending] = useState(false)
  const projectId = useStore((s) => s.open?.meta.projectId)

  useEffect(() => {
    void loadReview()
  }, [loadReview])
  useEffect(() => {
    if (projectId) client.call<Decision[]>("decisions.list", { projectId }).then(setDecisions).catch(() => {})
  }, [projectId])

  const act = (p: Promise<unknown>) => p.catch((e: Error) => toast(e.message))

  const byFile = useMemo(() => {
    const m = new Map<string, ReviewComment[]>()
    for (const c of review?.comments ?? []) m.set(c.file, [...(m.get(c.file) ?? []), c])
    return m
  }, [review])

  const groups = useMemo(() => {
    if (!review) return []
    const labels = new Map(review.boxes.map((b) => [b.id, b.label]))
    const out: { key: string; title: string; files: ReviewFile[] }[] = []
    const add = (key: string, title: string, f: ReviewFile) => {
      let g = out.find((x) => x.key === key)
      if (!g) out.push((g = { key, title, files: [] }))
      g.files.push(f)
    }
    const anyBox = review.files.some((f) => f.nodeIds.length)
    for (const f of review.files) {
      const id = f.nodeIds[0]
      if (id && labels.has(id)) add(id, labels.get(id)!, f)
      else add("_", anyBox ? "Not linked to a box" : "Changed files", f)
    }
    // Linked groups first, in the order they appear on the canvas.
    return out.sort((a, b) => Number(a.key === "_") - Number(b.key === "_"))
  }, [review])

  /** Comments that sit on a line the list can actually show. */
  const placed = useMemo(() => {
    const ids = new Set<string>()
    for (const c of review?.comments ?? []) {
      const f = review?.files.find((x) => x.path === c.file)
      if (f && !c.outdated && f.hunks.some((h) => h.lines.some((l) => (c.side === "new" ? l.kind !== "del" && l.new === c.line : l.kind === "del" && l.old === c.line)))) ids.add(c.id)
    }
    return ids
  }, [review])

  if (!review) return <div className="review"><div className="muted pad">Loading changes…</div></div>
  if (!review.git) return <div className="review"><div className="review-empty"><b>No git history here</b><span>Trellis shows the agent's code changes by comparing against git. Open a project that is a git repository.</span></div></div>

  const adds = review.files.reduce((a, f) => a + f.added, 0)
  const dels = review.files.reduce((a, f) => a + f.removed, 0)
  const viewedCount = review.files.filter((f) => f.viewed).length

  async function send() {
    setSending(true)
    try {
      const r = await client.call<{ count: number; queued: boolean }>("review.send", { sessionId, note: note.trim() || undefined })
      setNote("")
      toast(r.queued ? `Review queued: ${r.count} comment${r.count === 1 ? "" : "s"}. The agent gets it when it finishes this step.` : `Review sent: ${r.count} comment${r.count === 1 ? "" : "s"}.`)
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setSending(false)
    }
  }

  const props = { decisions, composer, setComposer, act, sessionId, byFile, view }
  return (
    <div className="review">
      <div className="review-head">
        <div className="seg">
          <button className={cx(view === "local" && "on")} onClick={() => view !== "local" && setView("local")} title="What the agent changed in this session">Agent changes</button>
          <button className={cx(view === "branch" && "on")} onClick={() => view !== "branch" && setView("branch")} title="Everything on this branch against its base: what the MR will show">Whole branch</button>
        </div>
        <span className="grow" />
        {running && <span className="live"><i /> Agent is working</span>}
        <span className="muted small">
          {review.files.length} file{review.files.length === 1 ? "" : "s"} · <b className="stat-add">+{adds}</b> <b className="stat-del">−{dels}</b>
          {review.files.length > 0 && ` · ${viewedCount} viewed`}
        </span>
      </div>
      {view === "local" ? (
        <div className="review-sub">
          <div className="seg sm">
            <button className={cx(since === "all" && "on")} onClick={() => void loadReview("all")}>All changes</button>
            <button className={cx(since === "review" && "on")} disabled={!review.hasLastReview} onClick={() => void loadReview("review")} title={review.hasLastReview ? "Only what changed after you last sent a review" : "Send a review first"}>Since last review</button>
          </div>
          <span className="grow" />
          <button className="link" title="Treat what is on disk right now as the starting point. Everything before this disappears from the list." onClick={() => confirm("Start the review from now? Changes made so far will no longer be listed.") && act(client.call("review.reset", { sessionId }))}>Reset baseline</button>
        </div>
      ) : (
        review.branch && (
          <div className="review-sub">
            <span className="mono branch-name" title="The branch you are on">{review.branch.name}</span>
            <span className="muted">compared with</span>
            <select className="base-pick" value={review.branch.base ?? ""} onChange={(e) => act(client.call("review.base", { sessionId, branch: e.target.value }))} title="The branch the MR will target">
              {!review.branch.base && <option value="">Pick a base…</option>}
              {review.branch.branches.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
            {review.branch.mergeBase && <span className="muted small">since {review.branch.mergeBase.slice(0, 7)}</span>}
            <span className="grow" />
            {(review.pendingAll ?? 0) > review.pending && <span className="muted small">{(review.pendingAll ?? 0) - review.pending} more in the other view</span>}
          </div>
        )
      )}
      {view === "branch" && review.branch?.error && <div className="review-filter">{review.branch.error}</div>}
      {view === "branch" && review.branch?.onBase && !review.branch.error && <div className="review-filter">You are on {review.branch.base ?? "the base branch"} itself, so only uncommitted changes show up.</div>}

      {review.ignored.length > 0 && (
        <div className="review-hidden">
          Hidden:
          {review.ignored.map((g) => (
            <span key={g} className="tag">{g}<button title="Show again" onClick={() => act(client.call("review.ignore", { sessionId, pattern: g, on: false }))}>×</button></span>
          ))}
          {review.hidden > 0 && <span className="muted">{review.hidden} file{review.hidden === 1 ? "" : "s"}</span>}
        </div>
      )}
      <div className="review-body">
        {review.files.length === 0 && (
          <div className="review-empty">
            <b>{view === "branch" ? "No differences from the base branch" : since === "review" ? "Nothing new since your last review" : "No code changes yet"}</b>
            <span>{view === "branch" ? "Nothing on this branch differs from its base yet." : since === "review" ? "The agent has not touched anything since you sent your comments." : "When the agent edits code in Build mode, the changes show up here as it works."}</span>
          </div>
        )}
        {groups.map((g) => (
          <section key={g.key} className="review-group">
            <h4>{g.title} <span className="muted">{g.files.length}</span></h4>
            {g.files.map((f) => (
              <FileCard key={f.path} file={f} {...props} />
            ))}
          </section>
        ))}
        <Elsewhere comments={review.comments.filter((c) => !placed.has(c.id))} act={act} sessionId={sessionId} />
      </div>

      {review.pending > 0 && (
        <div className="review-bar">
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Overall note for the agent (optional)" onKeyDown={(e) => e.key === "Enter" && !sending && void send()} />
          <span className="muted small">{review.pending} pending comment{review.pending === 1 ? "" : "s"}</span>
          <button className="btn primary sm" disabled={sending} onClick={() => void send()}>Send review</button>
        </div>
      )}
      <CommitBox sessionId={sessionId} view={view} tick={review} />
    </div>
  )
}

interface CardProps {
  decisions: Decision[]
  composer: Target | null
  setComposer: (t: Target | null) => void
  act: (p: Promise<unknown>) => void
  sessionId: string
  byFile: Map<string, ReviewComment[]>
  view: "local" | "branch"
}

function FileCard({ file, ...p }: { file: ReviewFile } & CardProps) {
  const [folded, setFolded] = useState<boolean | null>(null)
  const [all, setAll] = useState(false)
  const collapsed = folded ?? file.viewed
  const comments = p.byFile.get(file.path) ?? []
  const open = comments.filter((c) => c.status === "pending").length
  const rows = useMemo(() => file.hunks.flatMap((h): { header?: string; line?: DiffLine }[] => [{ header: h.header }, ...h.lines.map((line) => ({ line }))]), [file])
  const capped = !all && rows.length > ROW_CAP
  const lang = languageFor(file.path)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let live = true
    if (lang && !collapsed) void loadLanguage(lang).then(() => live && setReady(true))
    return () => {
      live = false
    }
  }, [lang, collapsed])
  const lang2 = ready ? lang : null
  const label = file.status === "renamed" ? `${file.oldPath} → ${file.path}` : file.path
  const dir = label.includes("/") ? label.slice(0, label.lastIndexOf("/") + 1) : ""
  const base = label.slice(dir.length)

  return (
    <div className={cx("rf", file.viewed && "viewed")}>
      <div className="rf-head" onClick={() => setFolded(!collapsed)}>
        <Chevron cls={collapsed ? "" : "open"} />
        <span className={cx("rf-status", file.status)} title={file.status}>{file.status === "added" ? "A" : file.status === "deleted" ? "D" : file.status === "renamed" ? "R" : "M"}</span>
        <span className="rf-path"><span className="muted">{dir}</span>{base}</span>
        {open > 0 && <span className="tag amber">{open}</span>}
        <button className="link hide" title="Hide a folder from this list for the whole project" onClick={(e) => { e.stopPropagation(); const first = file.path.split("/")[0]!; const def = file.path.includes("/") ? (first.startsWith(".") ? first : file.path.slice(0, file.path.lastIndexOf("/"))) : file.path; const g = prompt("Hide files in this folder or matching this pattern:", def); if (g?.trim()) p.act(client.call("review.ignore", { sessionId: p.sessionId, pattern: g.trim(), on: true })) }}>Hide</button>
        <span className="rf-stat"><b className="stat-add">+{file.added}</b> <b className="stat-del">−{file.removed}</b></span>
        <label className="viewed" onClick={(e) => e.stopPropagation()}>
          <input type="checkbox" checked={file.viewed} onChange={(e) => { setFolded(null); p.act(client.call("review.viewed", { sessionId: p.sessionId, path: file.path, viewed: e.target.checked, view: p.view })) }} /> Viewed
        </label>
      </div>
      {!collapsed && (
        <div className="rf-body">
          {file.binary && <div className="rf-note">Binary file</div>}
          {file.tooLarge && <div className="rf-note">This file's diff is too large to show here.</div>}
          {!file.binary && !file.tooLarge && file.hunks.length === 0 && <div className="rf-note">{file.status === "renamed" ? "Renamed without changes" : "No textual changes"}</div>}
          {rows.length > 0 && (
            <div className="rf-scroll">
              <table className="diff">
                <tbody>
                  {(capped ? rows.slice(0, ROW_CAP) : rows).map((r, i) =>
                    r.header ? (
                      <tr key={i} className="hunk"><td colSpan={4}>{r.header}</td></tr>
                    ) : (
                      <Row key={i} file={file} line={r.line!} lang={lang2} {...p} />
                    ),
                  )}
                </tbody>
              </table>
            </div>
          )}
          {capped && <button className="rf-more" onClick={() => setAll(true)}>Show the other {rows.length - ROW_CAP} lines</button>}
        </div>
      )}
    </div>
  )
}

function Row({ file, line, lang, ...p }: { file: ReviewFile; line: DiffLine; lang: string | null } & CardProps) {
  const side: "new" | "old" = line.kind === "del" ? "old" : "new"
  const n = side === "new" ? line.new! : line.old!
  const target: Target = { file: file.path, line: n, side }
  const here = (p.byFile.get(file.path) ?? []).filter((c) => !c.outdated && c.side === side && c.line === n)
  const composing = same(p.composer, target)
  const html = useMemo(() => (lang ? highlightLine(line.text, lang) : null), [lang, line.text])
  return (
    <>
      <tr className={cx("ln", line.kind, here.length > 0 && "has")}>
        <td className="num">{line.old ?? ""}</td>
        <td className="num">{line.new ?? ""}</td>
        <td className="gut"><button title="Comment on this line" onClick={() => p.setComposer(composing ? null : target)}><Plus /></button></td>
        <td className="code"><span className="sign">{line.kind === "add" ? "+" : line.kind === "del" ? "−" : " "}</span>{html !== null ? <span dangerouslySetInnerHTML={{ __html: html || " " }} /> : line.text || " "}</td>
      </tr>
      {(here.length > 0 || composing) && (
        <tr className="cm-row">
          <td colSpan={4}>
            {here.map((c) => <Thread key={c.id} c={c} {...p} />)}
            {composing && <Composer target={target} {...p} />}
          </td>
        </tr>
      )}
    </>
  )
}

function Composer({ target, decisions, setComposer, act, sessionId, view }: { target: Target } & CardProps) {
  const [text, setText] = useState("")
  const [dec, setDec] = useState("")
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => ref.current?.focus(), [])
  const submit = () => {
    if (!text.trim()) return
    act(client.call("review.add", { sessionId, ...target, text, decisionId: dec || undefined, view }).then(() => setComposer(null)))
  }
  return (
    <div className="cm composing">
      <textarea ref={ref} value={text} rows={3} placeholder="Leave a comment for the agent. Markdown works: `code`, **bold**, lists, code blocks." onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") submit(); if (e.key === "Escape") setComposer(null) }} />
      <div className="cm-actions">
        {decisions.length > 0 && (
          <select value={dec} onChange={(e) => setDec(e.target.value)} title="Tie this comment to a decision">
            <option value="">No related decision</option>
            {decisions.map((d) => <option key={d.id} value={d.id}>{d.id} · {d.title}</option>)}
          </select>
        )}
        <span className="grow" />
        <button className="btn sm ghost" onClick={() => setComposer(null)}>Cancel</button>
        <button className="btn sm primary" disabled={!text.trim()} onClick={submit}>Add comment</button>
      </div>
    </div>
  )
}

function Thread({ c, decisions, act, sessionId }: { c: ReviewComment } & Pick<CardProps, "decisions" | "act" | "sessionId">) {
  const [editing, setEditing] = useState(false)
  const [replying, setReplying] = useState(false)
  const [text, setText] = useState(c.text)
  const [reply, setReply] = useState("")
  const st = STATUS[c.status]!
  const dec = decisions.find((d) => d.id === c.decisionId)
  return (
    <div className={cx("cm", c.status)}>
      <div className="cm-top">
        <b>You</b>
        <span className={cx("tag", st.cls)}>{st.label}</span>
        {dec && <span className="tag dec" title={dec.title}>{dec.id} · {dec.title}</span>}
        <span className="grow" />
        {c.status === "pending" && !editing && <button className="link" onClick={() => setEditing(true)}>Edit</button>}
        <button className="icon-btn" title="Delete" onClick={() => act(client.call("review.delete", { sessionId, id: c.id }))}><Trash /></button>
      </div>
      {editing ? (
        <div>
          <textarea value={text} rows={3} onChange={(e) => setText(e.target.value)} />
          <div className="cm-actions"><span className="grow" /><button className="btn sm ghost" onClick={() => setEditing(false)}>Cancel</button><button className="btn sm primary" onClick={() => act(client.call("review.edit", { sessionId, id: c.id, text }).then(() => setEditing(false)))}>Save</button></div>
        </div>
      ) : (
        <div className="cm-text"><Md text={c.text} /></div>
      )}
      {c.thread.map((m, i) => (
        <div key={i} className={cx("cm-msg", m.who)}>
          <b>{m.who === "agent" ? "Claude" : "You"}</b>
          <div className="cm-md"><Md text={m.text} /></div>
        </div>
      ))}
      {c.status !== "pending" && !replying && <button className="link" onClick={() => setReplying(true)}>Reply</button>}
      {replying && (
        <div>
          <textarea autoFocus value={reply} rows={2} placeholder="Follow up. It goes out with your next review." onChange={(e) => setReply(e.target.value)} />
          <div className="cm-actions"><span className="grow" /><button className="btn sm ghost" onClick={() => setReplying(false)}>Cancel</button><button className="btn sm primary" disabled={!reply.trim()} onClick={() => act(client.call("review.reply", { sessionId, id: c.id, text: reply }).then(() => { setReplying(false); setReply("") }))}>Add reply</button></div>
        </div>
      )}
    </div>
  )
}

/** Comments whose line is not on screen: the code moved away, or the file is outside the current view. */
function Elsewhere({ comments, act, sessionId }: { comments: ReviewComment[]; act: CardProps["act"]; sessionId: string }) {
  if (!comments.length) return null
  return (
    <section className="review-group">
      <h4>Comments not on a visible line <span className="muted">{comments.length}</span></h4>
      {comments.map((c) => (
        <div key={c.id} className="rf">
          <div className="rf-head static"><span className="rf-path">{c.file}<span className="muted">:{c.line}</span></span>{c.outdated && <span className="tag mute">Code changed</span>}</div>
          <div className="rf-body"><pre className="orig">{c.anchor.text}</pre><Thread c={c} decisions={[]} act={act} sessionId={sessionId} /></div>
        </div>
      ))}
    </section>
  )
}
