import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { trellisHome } from "./paths"

type Raw = Record<string, any>
export interface LibItem {
  id: string
  name: string
  lib: string
  elements: Raw[]
}
export interface Icon {
  name: string
  aliases: string[]
  elements: Raw[]
}

/**
 * Which items of the libraries people use are real icons. The files carry no item names, so this is curated by library file and position.
 * Anything not listed is still in the Library panel; it just cannot be named by the agent.
 */
const CURATED: { file: RegExp; i: number; name: string; aliases: string[] }[] = [
  { file: /system-design/i, i: 1, name: "app server", aliases: ["application server", "server", "service", "api", "backend"] },
  { file: /system-design/i, i: 2, name: "server cluster", aliases: ["multi instance server", "servers", "replicas", "instances"] },
  { file: /system-design/i, i: 5, name: "database", aliases: ["db", "sql", "datastore", "data store", "postgres", "mysql"] },
  { file: /system-design/i, i: 6, name: "relational db", aliases: ["rdbms", "relational database"] },
  { file: /system-design/i, i: 7, name: "object storage", aliases: ["blob", "s3", "bucket", "file storage"] },
  { file: /system-design/i, i: 8, name: "cold storage", aliases: ["glacier"] },
  { file: /system-design/i, i: 9, name: "document db", aliases: ["mongo", "mongodb", "document database", "nosql"] },
  { file: /system-design/i, i: 10, name: "columnar db", aliases: ["cassandra", "column store", "warehouse"] },
  { file: /system-design/i, i: 11, name: "graph db", aliases: ["neo4j", "graph database"] },
  { file: /system-design/i, i: 12, name: "stack storage", aliases: ["storage"] },
  { file: /system-design/i, i: 13, name: "cache", aliases: ["redis", "memcached", "key value", "kv"] },
  { file: /system-design/i, i: 14, name: "auth", aliases: ["iam", "identity", "login", "oauth", "auth service"] },
  { file: /system-design/i, i: 15, name: "dns", aliases: ["name server"] },
  { file: /system-design/i, i: 16, name: "load balancer", aliases: ["lb", "proxy", "gateway", "nginx"] },
  { file: /system-design/i, i: 17, name: "queue", aliases: ["message queue", "message q", "mq", "kafka", "rabbitmq", "sqs", "broker"] },
  { file: /system-design/i, i: 18, name: "pipeline", aliases: ["etl", "stream"] },
  { file: /system-design/i, i: 19, name: "cloud", aliases: ["internet", "external"] },
  { file: /system-design/i, i: 20, name: "cdn", aliases: ["edge"] },
  { file: /system-design/i, i: 21, name: "archive", aliases: ["backup"] },
  { file: /system-design/i, i: 22, name: "mobile", aliases: ["phone", "ios", "android", "mobile app"] },
  { file: /system-design/i, i: 23, name: "web app", aliases: ["web application", "browser", "frontend", "website", "ui"] },
  { file: /hexagonal/i, i: 7, name: "clock", aliases: ["current time", "time", "timer"] },
  { file: /hexagonal/i, i: 8, name: "random", aliases: ["randomness", "rng"] },
  { file: /hexagonal/i, i: 9, name: "web service", aliases: ["webservice", "http client", "remote api"] },
  { file: /hexagonal/i, i: 10, name: "message", aliases: ["event", "email", "notification"] },
  { file: /hexagonal/i, i: 12, name: "unit test", aliases: ["test", "tests"] },
]

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()

export function libDir() {
  return process.env.TRELLIS_LIBS || join(trellisHome(), "libraries")
}

let cache: { dir: string; stamp: string; items: LibItem[]; icons: Icon[] } | null = null

/** Reads every .excalidrawlib in the libraries folder (v1 and v2 formats). Cached until a file changes. */
export function loadLibraries(): { items: LibItem[]; icons: Icon[] } {
  const dir = libDir()
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".excalidrawlib")).sort() : []
  const stamp = files.map((f) => `${f}:${readFileSync(join(dir, f)).length}`).join("|")
  if (cache && cache.dir === dir && cache.stamp === stamp) return cache
  const items: LibItem[] = []
  const icons: Icon[] = []
  for (const f of files) {
    let doc: Raw
    try {
      doc = JSON.parse(readFileSync(join(dir, f), "utf8"))
    } catch {
      continue
    }
    const lib = f.replace(/\.excalidrawlib$/, "")
    const raw: { name?: string; elements: Raw[] }[] = Array.isArray(doc.libraryItems)
      ? doc.libraryItems.map((it: Raw) => (Array.isArray(it) ? { elements: it } : { name: it.name, elements: it.elements ?? [] }))
      : (doc.library ?? []).map((els: Raw[]) => ({ elements: els }))
    raw.forEach((it, i) => {
      const elements = it.elements.filter((e) => !e.isDeleted)
      if (!elements.length) return
      const cur = CURATED.find((c) => c.file.test(f) && c.i === i)
      const texts = elements.filter((e) => e.type === "text").map((e) => String(e.text).replace(/\s+/g, " ").trim()).filter((t) => t && t.length < 28)
      const name = cur?.name ?? it.name ?? (texts[0] ? texts.slice(0, 2).join(" · ") : `${lib} ${i + 1}`)
      items.push({ id: `${lib}:${i}`, name, lib, elements })
      if (cur) icons.push({ name: cur.name, aliases: cur.aliases, elements })
    })
  }
  cache = { dir, stamp, items, icons }
  return cache
}

/** Finds an icon by name or alias. Exact first, then whole-word, then substring. */
export function findIcon(ref: string | undefined): Icon | undefined {
  if (!ref) return undefined
  const q = norm(ref)
  if (!q) return undefined
  const { icons } = loadLibraries()
  const names = (i: Icon) => [i.name, ...i.aliases].map(norm)
  return (
    icons.find((i) => names(i).includes(q)) ??
    icons.find((i) => names(i).some((n) => ` ${q} `.includes(` ${n} `))) ??
    icons.find((i) => names(i).some((n) => n.includes(q) && q.length > 2))
  )
}

export const iconNames = () => loadLibraries().icons.map((i) => i.name)
