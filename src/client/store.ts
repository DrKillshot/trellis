import { create } from "zustand"
import type { ChangeReport, Decision, El, ProjectInfo, ReviewView, SessionMeta, Settings, TranscriptItem } from "../shared/types"
import { mergeElements } from "../shared/merge"
import { client } from "./ws"

export interface OpenSession {
  meta: SessionMeta
  transcript: TranscriptItem[]
  elements: El[]
  projectPath: string
}
export interface Toast {
  id: number
  text: string
}

interface State {
  connected: boolean
  projects: ProjectInfo[]
  sessions: Record<string, SessionMeta[]>
  open: OpenSession | null
  openLoading: boolean
  activity: { nodeIds: string[]; files: string[]; warnings: string[] }
  changes: ChangeReport | null
  settings: Settings
  toasts: Toast[]
  // composer state shared between canvas and chat
  attached: string[]
  reviewing: string | null
  folderDialog: boolean
  /** When set, the folder dialog hands the chosen path to this instead of opening it as a project. */
  folderPick: ((path: string) => void) | null
  newProjectDialog: boolean
  sidebarOpen: boolean
  toggleSidebar: () => void
  review: ReviewView | null
  reviewSince: "all" | "review"
  /** "local" = what the agent changed; "branch" = the whole branch against its base, like the MR. */
  reviewView: "local" | "branch"
  setReviewView: (v: "local" | "branch") => void
  loadReview: (since?: "all" | "review") => Promise<void>
  currentProject: string | null
  loadProjects: () => Promise<void>
  loadSessions: (projectId: string) => Promise<void>
  openSession: (sessionId: string) => Promise<void>
  closeSession: () => void
  attach: (ids: string[]) => void
  clearAttached: () => void
  toast: (text: string) => void
  refreshChanges: () => Promise<void>
}

let toastSeq = 0
let reviewTimer: Timer | undefined
/** The agent can touch many files a second; look at the diff at most about twice a second. */
function scheduleReview() {
  clearTimeout(reviewTimer)
  reviewTimer = setTimeout(() => void useStore.getState().loadReview(), 500)
}

export const useStore = create<State>((set, get) => ({
  connected: false,
  projects: [],
  sessions: {},
  open: null,
  openLoading: false,
  activity: { nodeIds: [], files: [], warnings: [] },
  changes: null,
  settings: { model: "default" },
  toasts: [],
  attached: [],
  reviewing: null,
  folderDialog: false,
  folderPick: null,
  newProjectDialog: false,
  sidebarOpen: (() => { try { return localStorage.getItem("trellis.sidebar") !== "closed" } catch { return true } })(),
  toggleSidebar: () => {
    const open = !get().sidebarOpen
    try { localStorage.setItem("trellis.sidebar", open ? "open" : "closed") } catch { /* private mode */ }
    set({ sidebarOpen: open })
  },
  review: null,
  reviewSince: "all",
  reviewView: "local",
  setReviewView(v) {
    const id = get().open?.meta.id
    try {
      if (id) localStorage.setItem(`trellis.reviewView.${id}`, v)
    } catch {
      /* private mode */
    }
    set({ reviewView: v, review: null })
    void get().loadReview()
  },
  currentProject: (() => { try { return localStorage.getItem("trellis.project") } catch { return null } })(),
  async loadProjects() {
    const [projects, settings] = await Promise.all([client.call<ProjectInfo[]>("projects.list"), client.call<Settings>("settings.get")])
    set({ projects, settings })
    await Promise.all(projects.slice(0, 12).map((p) => get().loadSessions(p.id)))
  },
  async loadSessions(projectId) {
    const list = await client.call<SessionMeta[]>("sessions.list", { projectId })
    set((s) => ({ sessions: { ...s.sessions, [projectId]: list } }))
  },
  async openSession(sessionId) {
    set({ openLoading: true, changes: null, review: null, reviewSince: "all", reviewView: (() => { try { return localStorage.getItem(`trellis.reviewView.${sessionId}`) === "branch" ? "branch" : "local" } catch { return "local" } })(), attached: [], reviewing: null, activity: { nodeIds: [], files: [], warnings: [] } })
    try {
      const data = await client.call<OpenSession>("sessions.open", { sessionId })
      set({ open: data, openLoading: false })
      void get().refreshChanges()
      void get().loadReview()
    } catch (err) {
      set({ openLoading: false, open: null })
      get().toast((err as Error).message)
    }
  },
  async loadReview(since) {
    const open = get().open
    if (!open) return
    const want = since ?? get().reviewSince
    if (since) set({ reviewSince: since })
    try {
      const view = get().reviewView
      const r = await client.call<ReviewView>("review.get", { sessionId: open.meta.id, since: want, view })
      if (get().open?.meta.id === open.meta.id && get().reviewSince === want && get().reviewView === view) set({ review: r })
    } catch {
      /* not connected */
    }
  },
  closeSession: () => set({ open: null, changes: null }),
  attach: (ids) => set((s) => ({ attached: [...new Set([...s.attached, ...ids])] })),
  clearAttached: () => set({ attached: [] }),
  toast(text) {
    const id = ++toastSeq
    set((s) => ({ toasts: [...s.toasts, { id, text }] }))
    setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), 5000)
  },
  async refreshChanges() {
    const open = get().open
    if (!open || !open.meta.lastCheck) return set({ changes: null })
    try {
      const r = await client.call<ChangeReport>("changes.check", { sessionId: open.meta.id })
      if (get().open?.meta.id === open.meta.id) set({ changes: r })
    } catch {
      /* not connected */
    }
  },
}))

/** Mutations that arrive from the server. */
export const sceneBus = new EventTarget()

client.onStatus((up) => {
  useStore.setState({ connected: up })
  if (up) {
    void useStore.getState().loadProjects()
    const open = useStore.getState().open
    if (open) void useStore.getState().openSession(open.meta.id)
  }
})

client.onEvent((event, data) => {
  const st = useStore.getState()
  switch (event) {
    case "session.meta": {
      const meta = data as SessionMeta
      useStore.setState((s) => {
        const list = s.sessions[meta.projectId] ?? []
        const next = list.some((m) => m.id === meta.id) ? list.map((m) => (m.id === meta.id ? { ...m, ...meta, changedFiles: m.changedFiles } : m)) : [meta, ...list]
        return {
          sessions: { ...s.sessions, [meta.projectId]: next.sort((a, b) => b.updatedAt - a.updatedAt) },
          open: s.open && s.open.meta.id === meta.id ? { ...s.open, meta } : s.open,
        }
      })
      if (st.open?.meta.id === meta.id && meta.status !== "running") void st.refreshChanges()
      break
    }
    case "session.deleted":
      useStore.setState((s) => ({ sessions: { ...s.sessions, [data.projectId]: (s.sessions[data.projectId] ?? []).filter((m) => m.id !== data.id) } }))
      break
    case "item": {
      if (st.open?.meta.id !== data.sessionId) break
      const item = data.item as TranscriptItem
      if (item.kind === "record" && item.status === "draft" && !st.open?.transcript.some((x) => x.id === item.id)) useStore.setState({ reviewing: item.id })
      useStore.setState((s) => {
        if (!s.open) return s
        const i = s.open.transcript.findIndex((x) => x.id === item.id)
        const transcript = i >= 0 ? s.open.transcript.map((x, k) => (k === i ? item : x)) : [...s.open.transcript, item]
        return { open: { ...s.open, transcript } }
      })
      break
    }
    case "scene":
      if (st.open?.meta.id === data.sessionId) {
        useStore.setState((s) => (s.open ? { open: { ...s.open, elements: mergeElements(s.open.elements, data.elements).merged } } : s))
        sceneBus.dispatchEvent(new CustomEvent("scene", { detail: data.elements }))
      }
      break
    case "review":
      if (st.open?.meta.id === data.sessionId) scheduleReview()
      break
    case "activity":
      if (st.open?.meta.id === data.sessionId) useStore.setState({ activity: { nodeIds: data.nodeIds, files: data.files, warnings: data.warnings } })
      break
    case "bridge.request":
      if (st.open?.meta.id === data.sessionId) sceneBus.dispatchEvent(new CustomEvent("bridge", { detail: data }))
      else void client.call("bridge.respond", { reqId: data.reqId, png: null })
      break
    case "error":
      st.toast(data.message)
      break
  }
})

export type { Decision }

export function rememberProject(id: string) {
  useStore.setState({ currentProject: id })
  try {
    localStorage.setItem("trellis.project", id)
  } catch {
    /* private mode */
  }
}
