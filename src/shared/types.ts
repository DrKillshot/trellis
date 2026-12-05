import type { DiffFile } from "./diffparse"
// Domain types shared by the server and the client. No Bun/node imports here.

export type SessionStatus = "idle" | "running" | "waiting" | "done" | "failed"
export type SessionMode = "design" | "build"

export interface ProjectInfo {
  id: string
  name: string
  path: string
  lastActiveAt: number
}

export interface CheckState {
  head: string | null
  dirty: string[]
  at: number
}

export interface ChangeReport {
  total: number
  files: string[]
  byNode: { nodeId: string; label: string; files: string[] }[]
}

export interface SessionSummary {
  context: string
  rules: string[]
  openQuestions: string[]
  updatedAt: number
}

export interface RejectedOption {
  decisionKey: string
  key: string
  title: string
}

export interface SessionUsage {
  costUsd: number
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  turns: number
  runs: number
  seconds: number
}

export interface SessionMeta {
  id: string
  projectId: string
  title: string
  status: SessionStatus
  mode: SessionMode
  model: string
  /** "ask": the engineer approves commands and edits. "skip": the agent runs without asking. */
  permissions?: "ask" | "skip"
  createdAt: number
  updatedAt: number
  started: boolean
  /** The Claude conversation this session talks to. A new one starts after /clear. */
  agentId?: string
  /** True after /clear until the agent has run once in the new conversation. */
  fresh?: boolean
  usage?: SessionUsage
  wrapped: boolean
  decisionCount: number
  summary?: SessionSummary
  lastCheck?: CheckState
  /** Filled by the server for lists: files changed since the last check. */
  changedFiles?: number
}

/** A minimal Excalidraw element. Extra fields are carried through untouched. */
export interface El {
  id: string
  type: string
  x: number
  y: number
  width: number
  height: number
  version: number
  versionNonce: number
  isDeleted: boolean
  frameId?: string | null
  containerId?: string | null
  boundElements?: { id: string; type: string }[] | null
  customData?: Record<string, unknown>
  [key: string]: unknown
}

export interface DecisionOption {
  key: string
  title: string
  note: string
  pros: string[]
  cons: string[]
}

/** An option as kept in the record: every option that was considered, with its trade-offs. */
export interface ConsideredOption {
  key: string
  title: string
  pros: string[]
  cons: string[]
}

export interface SlashCommandInfo {
  name: string
  description: string
  argumentHint: string
  builtin?: boolean
}

export type TranscriptItem =
  | { kind: "user"; id: string; at: number; text: string; selection?: string[]; hasImage?: boolean }
  | { kind: "assistant"; id: string; at: number; text: string }
  | {
      kind: "tool"
      id: string
      at: number
      endedAt?: number
      name: string
      label: string
      detail?: string
      status: "running" | "done" | "error"
      canvas: boolean
      file?: string
      added?: number
      removed?: number
    }
  | {
      kind: "decision"
      id: string
      at: number
      question: string
      options: DecisionOption[]
      status: "open" | "chosen"
      chosenKey?: string
    }
  | {
      kind: "record"
      id: string
      at: number
      decisionKey: string
      title: string
      chosen: { key: string; title: string }
      fields: RecordFields
      status: "draft" | "saved"
      savedId?: string
    }
  | { kind: "note"; id: string; at: number; text: string; tone?: "info" | "warn" | "success" }
  | {
      kind: "permission"
      id: string
      at: number
      requestId: string
      tool: string
      summary: string
      status: "pending" | "allowed" | "denied"
    }

export interface RecordFields {
  why: string
  rejected: { key: string; title: string; reason: string }[]
  revisitIf: string
  rules: string[]
  /** What follows from the choice, good and bad. */
  consequences: string[]
  options: ConsideredOption[]
}

export interface Decision {
  id: string
  seq: number
  title: string
  question: string
  chosen: { key: string; title: string }
  why: string
  rejected: { key: string; title: string; reason: string }[]
  revisitIf: string
  rules: string[]
  /** Absent on decisions saved before these existed. */
  consequences?: string[]
  options?: ConsideredOption[]
  sessionId: string
  createdAt: number
}

export interface Settings {
  model: string
}

export interface Activity {
  nodeIds: string[]
  files: string[]
  warnings: string[]
}

export const PERMISSIONS: { id: "ask" | "skip"; label: string }[] = [
  { id: "ask", label: "Ask before acting" },
  { id: "skip", label: "Skip permissions" },
]

export const MODELS: { id: string; label: string }[] = [
  { id: "default", label: "Default" },
  { id: "claude-sonnet-5-5", label: "Sonnet 5.5" },
  { id: "claude-opus-5-5", label: "Opus 5.5" },
  { id: "claude-haiku-5-5", label: "Haiku 5.5" },
]

// ---------- code review ----------

export interface ThreadMsg {
  who: "you" | "agent"
  text: string
  at: number
}
/** pending: not sent yet. sent: the agent has it. addressed: the agent says it changed the code. replied: the agent answered without a change. */
export type CommentStatus = "pending" | "sent" | "addressed" | "replied"
export interface ReviewComment {
  id: string
  file: string
  line: number
  side: "new" | "old"
  anchor: { text: string; before: string[]; after: string[] }
  text: string
  status: CommentStatus
  /** The code this was about is gone from the diff. */
  outdated?: boolean
  decisionId?: string
  thread: ThreadMsg[]
  createdAt: number
  sentAt?: number
  /** Which view it was written in: "branch" is the whole-branch diff, anything else the agent's local changes. */
  view?: "local" | "branch"
}

export interface BranchInfo {
  /** The branch you are on, or a short commit id when detached. */
  name: string
  /** What it is compared with, and the commit the two split at. */
  base: string | null
  mergeBase: string | null
  /** You are on the base branch itself, so only uncommitted work differs. */
  onBase: boolean
  /** Local and remote branches to pick a base from. */
  branches: string[]
  error?: string
}

export interface ReviewFile extends DiffFile {
  viewed: boolean
  nodeIds: string[]
}
export interface ReviewView {
  git: boolean
  since: "all" | "review"
  hasLastReview: boolean
  files: ReviewFile[]
  boxes: { id: string; label: string }[]
  comments: ReviewComment[]
  pending: number
  /** Folders the engineer chose to hide, and how many changed files that hides. */
  ignored: string[]
  hidden: number
  scope: "agent" | "all"
  view: "local" | "branch"
  /** Only in the branch view. */
  branch?: BranchInfo
  /** Pending comments in both views, since one review sends them all. */
  pendingAll?: number
  /** Changed files on disk that the agent did not touch (not listed in the agent scope). */
  others: number
}

/** One changed file as git sees it right now, project-relative. */
export interface GitFile {
  path: string
  /** M changed, A new, D deleted, R renamed, U conflicted */
  status: "M" | "A" | "D" | "R" | "U" | "?"
  add: number
  del: number
  staged: boolean
  /** The agent edited it in this session. Filled in by the server. */
  agent?: boolean
}

export interface GitStatus {
  git: boolean
  /** null while detached */
  branch: string | null
  detached?: string
  upstream: string | null
  remote: string | null
  /** Commits not on the upstream (or on no remote at all, when there is no upstream). */
  ahead: number
  /** As of the last fetch. Trellis does not fetch by itself. */
  behind: number
  /** You are on the repository's default branch. */
  onBase: boolean
  merging: boolean
  files: GitFile[]
  identity: { name: string; email: string } | null
}

export type GitCommitResult = { ok: true; commit: string; files: number } | { ok: false; error: string }
export type GitPushResult = { ok: true; upstream: string } | { ok: false; error: string; rejected?: boolean }
