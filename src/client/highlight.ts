import hljs from "highlight.js/lib/core"

/** Each language is its own lazy chunk, loaded the first time a file of that kind is opened. */
const LOADERS: Record<string, () => Promise<{ default: any }>> = {
  typescript: () => import("highlight.js/lib/languages/typescript"),
  javascript: () => import("highlight.js/lib/languages/javascript"),
  json: () => import("highlight.js/lib/languages/json"),
  java: () => import("highlight.js/lib/languages/java"),
  python: () => import("highlight.js/lib/languages/python"),
  go: () => import("highlight.js/lib/languages/go"),
  rust: () => import("highlight.js/lib/languages/rust"),
  css: () => import("highlight.js/lib/languages/css"),
  scss: () => import("highlight.js/lib/languages/scss"),
  xml: () => import("highlight.js/lib/languages/xml"),
  markdown: () => import("highlight.js/lib/languages/markdown"),
  yaml: () => import("highlight.js/lib/languages/yaml"),
  bash: () => import("highlight.js/lib/languages/bash"),
  sql: () => import("highlight.js/lib/languages/sql"),
  kotlin: () => import("highlight.js/lib/languages/kotlin"),
  csharp: () => import("highlight.js/lib/languages/csharp"),
  ruby: () => import("highlight.js/lib/languages/ruby"),
  php: () => import("highlight.js/lib/languages/php"),
  c: () => import("highlight.js/lib/languages/c"),
  cpp: () => import("highlight.js/lib/languages/cpp"),
  swift: () => import("highlight.js/lib/languages/swift"),
  dockerfile: () => import("highlight.js/lib/languages/dockerfile"),
  ini: () => import("highlight.js/lib/languages/ini"),
  groovy: () => import("highlight.js/lib/languages/groovy"),
  graphql: () => import("highlight.js/lib/languages/graphql"),
  lua: () => import("highlight.js/lib/languages/lua"),
}
const EXT: Record<string, string> = {
  ts: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript",
  js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
  json: "json", jsonc: "json", java: "java", py: "python", go: "go", rs: "rust",
  css: "css", scss: "scss", html: "xml", htm: "xml", xml: "xml", svg: "xml", vue: "xml", plist: "xml",
  md: "markdown", mdx: "markdown", yml: "yaml", yaml: "yaml", sh: "bash", bash: "bash", zsh: "bash",
  sql: "sql", kt: "kotlin", kts: "kotlin", cs: "csharp", rb: "ruby", php: "php",
  c: "c", h: "c", cpp: "cpp", cc: "cpp", hpp: "cpp", swift: "swift", toml: "ini", ini: "ini", properties: "ini", env: "ini",
  gradle: "groovy", groovy: "groovy", graphql: "graphql", gql: "graphql", lua: "lua",
}

export function languageFor(path: string): string | null {
  const name = path.split("/").pop()!.toLowerCase()
  if (name === "dockerfile") return "dockerfile"
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1) : ""
  return EXT[ext] ?? null
}

const loading = new Map<string, Promise<void>>()
export function loadLanguage(lang: string): Promise<void> {
  if (hljs.getLanguage(lang)) return Promise.resolve()
  let p = loading.get(lang)
  if (!p) {
    p = LOADERS[lang]!().then((m) => void hljs.registerLanguage(lang, m.default)).catch(() => {})
    loading.set(lang, p)
  }
  return p
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
/** One line to HTML. Lines are coloured on their own, so a block comment or string spanning lines is only right on its first line. */
export function highlightLine(text: string, lang: string): string {
  if (!text.trim() || text.length > 600) return esc(text)
  try {
    return hljs.highlight(text, { language: lang, ignoreIllegals: true }).value
  } catch {
    return esc(text)
  }
}
