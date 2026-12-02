/** Unified-diff parsing and comment re-anchoring. Pure, no dependencies. */

export interface DiffLine {
  kind: "ctx" | "add" | "del"
  text: string
  old?: number
  new?: number
}
export interface DiffHunk {
  header: string
  lines: DiffLine[]
}
export type FileStatus = "added" | "deleted" | "modified" | "renamed"
export interface DiffFile {
  path: string
  oldPath?: string
  status: FileStatus
  binary: boolean
  tooLarge?: boolean
  hunks: DiffHunk[]
  added: number
  removed: number
}

const stripPrefix = (p: string) => p.replace(/^"|"$/g, "").replace(/^[ab]\//, "")

export function parseDiff(text: string): DiffFile[] {
  const files: DiffFile[] = []
  let cur: DiffFile | null = null
  let hunk: DiffHunk | null = null
  let o = 0
  let n = 0
  for (const raw of text.split("\n")) {
    if (raw.startsWith("diff --git ")) {
      const m = raw.match(/^diff --git (.+?) b\/(.+)$/)
      const path = m ? m[2]! : raw.slice(11)
      cur = { path: stripPrefix("b/" + path), status: "modified", binary: false, hunks: [], added: 0, removed: 0 }
      files.push(cur)
      hunk = null
      continue
    }
    if (!cur) continue
    if (!hunk || raw.startsWith("@@")) {
      if (raw.startsWith("@@")) {
        const m = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/)
        if (m) {
          o = Number(m[1])
          n = Number(m[2])
          hunk = { header: raw, lines: [] }
          cur.hunks.push(hunk)
        }
        continue
      }
      if (raw.startsWith("new file mode")) cur.status = "added"
      else if (raw.startsWith("deleted file mode")) cur.status = "deleted"
      else if (raw.startsWith("rename from ")) {
        cur.status = "renamed"
        cur.oldPath = raw.slice(12)
      } else if (raw.startsWith("rename to ")) cur.path = raw.slice(10)
      else if (raw.startsWith("Binary files") || raw.startsWith("GIT binary patch")) cur.binary = true
      else if (raw.startsWith("+++ ") && raw !== "+++ /dev/null") cur.path = stripPrefix(raw.slice(4))
      else if (raw.startsWith("--- ") && raw !== "--- /dev/null" && cur.status === "deleted") cur.path = stripPrefix(raw.slice(4))
      continue
    }
    if (raw.startsWith("\\")) continue // "\ No newline at end of file"
    const c = raw[0]
    if (c === "+") {
      hunk.lines.push({ kind: "add", text: raw.slice(1), new: n++ })
      cur.added++
    } else if (c === "-") {
      hunk.lines.push({ kind: "del", text: raw.slice(1), old: o++ })
      cur.removed++
    } else if (c === " ") {
      hunk.lines.push({ kind: "ctx", text: raw.slice(1), old: o++, new: n++ })
    }
  }
  return files
}

// ---------- comment anchors ----------

export interface Anchor {
  text: string
  before: string[]
  after: string[]
}
export type Side = "new" | "old"

const flat = (f: DiffFile) => f.hunks.flatMap((h) => h.lines)
const onSide = (l: DiffLine, side: Side) => (side === "new" ? l.kind !== "del" : l.kind === "del")
const numOf = (l: DiffLine, side: Side) => (side === "new" ? l.new : l.old)

/** Remember what a line looked like, so the comment can follow it when the file moves. */
export function makeAnchor(file: DiffFile, side: Side, line: number): Anchor | null {
  const rows = flat(file)
  const i = rows.findIndex((l) => onSide(l, side) && numOf(l, side) === line)
  if (i < 0) return null
  return { text: rows[i]!.text, before: rows.slice(Math.max(0, i - 2), i).map((l) => l.text), after: rows.slice(i + 1, i + 3).map((l) => l.text) }
}

/** Find the line a comment belongs to now. Null means the code it was about is gone. */
export function locate(file: DiffFile | undefined, side: Side, line: number, anchor: Anchor): number | null {
  if (!file) return null
  const rows = flat(file)
  let best: { n: number; score: number } | null = null
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!
    if (!onSide(r, side) || r.text !== anchor.text) continue
    const num = numOf(r, side)!
    let score = -Math.min(Math.abs(num - line), 500)
    const before = rows.slice(Math.max(0, i - anchor.before.length), i).map((l) => l.text)
    const after = rows.slice(i + 1, i + 1 + anchor.after.length).map((l) => l.text)
    score += 1000 * anchor.before.filter((t, k) => before[before.length - anchor.before.length + k] === t).length
    score += 1000 * anchor.after.filter((t, k) => after[k] === t).length
    if (!best || score > best.score) best = { n: num, score }
  }
  if (!best) return null
  // A bare repeat of a common line ("}") far from where the comment was is not the same line.
  const blank = anchor.text.trim().length < 3
  if (blank && best.score < 0 && Math.abs(best.n - line) > 5) return null
  return best.n
}

/** A few diff lines around a line, for telling the agent what the comment is about. */
export function snippet(file: DiffFile, side: Side, line: number, around = 2): string {
  const rows = flat(file)
  const i = rows.findIndex((l) => onSide(l, side) && numOf(l, side) === line)
  if (i < 0) return ""
  const from = Math.max(0, i - around)
  return rows
    .slice(from, i + around + 1)
    .map((l, k) => `${l.kind === "add" ? "+" : l.kind === "del" ? "-" : " "} ${l.text}${from + k === i ? "   <-- here" : ""}`.trimEnd())
    .join("\n")
}
