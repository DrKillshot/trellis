import type { ReactNode } from "react"

const I = ({ children, size }: { children: ReactNode; size?: number }) => (
  <svg className="i" viewBox="0 0 24 24" style={size ? { width: size, height: size } : undefined}>
    {children}
  </svg>
)
export const Plus = () => <I><path d="M12 5v14M5 12h14" /></I>
export const Chevron = ({ cls = "" }: { cls?: string }) => <svg className={`i chev ${cls}`} viewBox="0 0 24 24"><path d="m9 6 6 6-6 6" /></svg>
export const Trash = () => <I><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12h10l1-12M9 7V4h6v3" /></I>
export const Gear = () => <I><circle cx="12" cy="12" r="3" /><path d="M19 12a7 7 0 0 0-.1-1.2l2-1.5-2-3.4-2.3.9a7 7 0 0 0-2-1.2L14 3h-4l-.6 2.6a7 7 0 0 0-2 1.2l-2.3-.9-2 3.4 2 1.5a7 7 0 0 0 0 2.4l-2 1.5 2 3.4 2.3-.9a7 7 0 0 0 2 1.2L10 21h4l.6-2.6a7 7 0 0 0 2-1.2l2.3.9 2-3.4-2-1.5c.1-.4.1-.8.1-1.2Z" /></I>
export const Send = () => <I><path d="M12 19V5M5 12l7-7 7 7" /></I>
export const Stop = () => <svg className="i" viewBox="0 0 24 24" style={{ fill: "currentColor", stroke: "none" }}><rect x="6" y="6" width="12" height="12" rx="2" /></svg>
export const Folder = () => <I><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z" /></I>
export const File = () => <I size={14}><path d="M7 3h7l4 4v14H7zM14 3v4h4" /></I>
export const Pencil = () => <I size={14}><path d="m4 20 4-1 11-11-3-3L5 16zM14 6l3 3" /></I>
export const Search = () => <I size={14}><circle cx="11" cy="11" r="6" /><path d="m20 20-4-4" /></I>
export const Terminal = () => <I size={14}><path d="m5 8 4 4-4 4M12 17h7" /></I>
export const Canvas = () => <I size={14}><rect x="4" y="4" width="7" height="6" rx="1.5" /><rect x="13" y="14" width="7" height="6" rx="1.5" /><path d="M11 7h2a3 3 0 0 1 3 3v4" /></I>
export const Check = () => <I size={14}><path d="m5 12 5 5 9-10" /></I>
export const X = () => <I size={14}><path d="M6 6l12 12M18 6 6 18" /></I>
export const Layout = () => <I><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M14 4v16" /></I>
export const Log = () => <I><path d="M5 5h14M5 10h14M5 15h9M5 20h6" /></I>
export const Doc = () => <I><path d="M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5" /></I>
export const Hammer = () => <I><path d="m14 7 3-3 3 3-3 3M14 7 4 17l3 3 10-10M14 7l3 3" /></I>
export const Refresh = () => <I size={14}><path d="M20 11a8 8 0 0 0-14-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14 4l2-2M20 20v-5h-5" /></I>
export const Target = () => <I size={14}><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" /></I>
export const Lock = () => <I size={14}><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></I>
export const Download = () => <I size={14}><path d="M12 4v11M7 11l5 5 5-5M5 20h14" /></I>
export const Copy = () => <I size={14}><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h8" /></I>
export const Logo = ({ big }: { big?: boolean }) => (
  <svg className={big ? "i big" : "i"} viewBox="0 0 24 24" style={big ? { width: 40, height: 40, color: "hsl(var(--logo))" } : { color: "hsl(var(--logo))" }}>
    <path d="M6 5v14M12 5v14M18 5v14M4 9h16M4 15h16" />
  </svg>
)
export const PanelLeft = () => <I><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></I>
export const Expand = () => <I><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></I>
export const Shrink = () => <I><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /></I>
export const Slash = () => <I size={13}><path d="M16 4 8 20" /></I>
