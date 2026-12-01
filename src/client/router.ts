import { useSyncExternalStore } from "react"

export type Route =
  | { page: "home" }
  | { page: "project"; projectId: string }
  | { page: "session"; projectId: string; sessionId: string }
  | { page: "wrapup"; projectId: string; sessionId: string }
  | { page: "decisions"; projectId: string }
  | { page: "settings" }

export function parse(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent)
  if (parts[0] === "p" && parts[1]) {
    if (parts[2] === "s" && parts[3]) return parts[4] === "wrapup" ? { page: "wrapup", projectId: parts[1], sessionId: parts[3] } : { page: "session", projectId: parts[1], sessionId: parts[3] }
    if (parts[2] === "decisions") return { page: "decisions", projectId: parts[1] }
    return { page: "project", projectId: parts[1] }
  }
  if (parts[0] === "settings") return { page: "settings" }
  return { page: "home" }
}

export const href = {
  home: () => "#/",
  project: (p: string) => `#/p/${encodeURIComponent(p)}`,
  session: (p: string, s: string) => `#/p/${encodeURIComponent(p)}/s/${s}`,
  wrapup: (p: string, s: string) => `#/p/${encodeURIComponent(p)}/s/${s}/wrapup`,
  decisions: (p: string) => `#/p/${encodeURIComponent(p)}/decisions`,
  settings: () => "#/settings",
}

const subscribe = (cb: () => void) => {
  window.addEventListener("hashchange", cb)
  return () => window.removeEventListener("hashchange", cb)
}
export const go = (h: string) => {
  location.hash = h
}
export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => location.hash)
  return parse(hash)
}
