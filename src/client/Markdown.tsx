import { useEffect, useMemo, useState, type ReactNode } from "react"

type Block =
  | { t: "h1" | "h2" | "h3" | "h4" | "p" | "mermaid" | "code" | "quote"; text: string }
  | { t: "ul" | "ol"; items: string[] }
  | { t: "table"; head: string[]; rows: string[][] }
  | { t: "hr" }

export function parseMd(src: string): Block[] {
  const out: Block[] = []
  const lines = src.replace(/\r\n/g, "\n").split("\n")
  const para: string[] = []
  const flush = () => {
    if (para.length) out.push({ t: "p", text: para.join("\n") })
    para.length = 0
  }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!
    if (l.startsWith("```")) {
      flush()
      const lang = l.slice(3).trim()
      const buf: string[] = []
      while (++i < lines.length && !lines[i]!.startsWith("```")) buf.push(lines[i]!)
      out.push({ t: lang === "mermaid" ? "mermaid" : "code", text: buf.join("\n") })
    } else if (/^#{1,4} /.test(l)) {
      flush()
      const n = l.indexOf(" ")
      out.push({ t: (["h1", "h2", "h3", "h4"] as const)[n - 1]!, text: l.slice(n + 1) })
    } else if (/^\s*[-*] /.test(l)) {
      flush()
      const items = [l.replace(/^\s*[-*] /, "")]
      while (/^\s*[-*] /.test(lines[i + 1] ?? "")) items.push(lines[++i]!.replace(/^\s*[-*] /, ""))
      out.push({ t: "ul", items })
    } else if (/^\s*\d+[.)] /.test(l)) {
      flush()
      const items = [l.replace(/^\s*\d+[.)] /, "")]
      while (/^\s*\d+[.)] /.test(lines[i + 1] ?? "")) items.push(lines[++i]!.replace(/^\s*\d+[.)] /, ""))
      out.push({ t: "ol", items })
    } else if (l.startsWith("> ")) {
      flush()
      const buf = [l.slice(2)]
      while ((lines[i + 1] ?? "").startsWith("> ")) buf.push(lines[++i]!.slice(2))
      out.push({ t: "quote", text: buf.join("\n") })
    } else if (/^(-{3,}|\*{3,})$/.test(l.trim())) {
      flush()
      out.push({ t: "hr" })
    } else if (l.startsWith("|") && (lines[i + 1] ?? "").startsWith("|")) {
      flush()
      const cells = (s: string) => s.replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"))
      const rows: string[][] = []
      while (i < lines.length && lines[i]!.startsWith("|")) rows.push(cells(lines[i++]!))
      i--
      out.push({ t: "table", head: rows[0] ?? [], rows: rows.slice(2) })
    } else if (!l.trim()) flush()
    else para.push(l)
  }
  flush()
  return out
}

const safeUrl = (u: string) => (/^(https?:|mailto:)/i.test(u) ? u : null)

function inline(s: string): ReactNode[] {
  const re = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\)|(?<![\w*])\*[^*\n]+\*(?![\w*])|(?<!\w)_[^_\n]+_(?!\w))/g
  return s.split(re).map((p, i) => {
    if (!p) return null
    if (p.startsWith("`") && p.endsWith("`") && p.length > 2) return <code key={i}>{p.slice(1, -1)}</code>
    if (p.startsWith("**") && p.endsWith("**") && p.length > 4) return <strong key={i}>{inline(p.slice(2, -2))}</strong>
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(p)
    if (link) {
      const href = safeUrl(link[2]!)
      return href ? <a key={i} href={href} target="_blank" rel="noreferrer">{link[1]}</a> : link[1]
    }
    if ((p.startsWith("*") && p.endsWith("*") && p.length > 2) || (p.startsWith("_") && p.endsWith("_") && p.length > 2)) return <em key={i}>{p.slice(1, -1)}</em>
    // single newlines inside a paragraph are line breaks
    return p.split("\n").flatMap((line, k) => (k ? [<br key={`${i}b${k}`} />, line] : [line]))
  })
}

export function Md({ text, className }: { text: string; className?: string }) {
  const [svgs, setSvgs] = useState<Record<number, string>>({})
  const blocks = useMemo(() => parseMd(text), [text])
  useEffect(() => {
    if (!blocks.some((b) => b.t === "mermaid")) return
    let cancelled = false
    void import("mermaid").then(async ({ default: mermaid }) => {
      mermaid.initialize({ startOnLoad: false, theme: "neutral", securityLevel: "strict" })
      const out: Record<number, string> = {}
      for (const [i, b] of blocks.entries()) {
        if (b.t !== "mermaid") continue
        try {
          out[i] = (await mermaid.render(`m${Date.now()}_${i}`, b.text)).svg
        } catch {
          /* show the source instead */
        }
      }
      if (!cancelled) setSvgs(out)
    })
    return () => {
      cancelled = true
    }
  }, [blocks])
  return (
    <div className={className ?? "md"}>
      {blocks.map((b, i) => {
        switch (b.t) {
          case "h1": return <h1 key={i}>{inline(b.text)}</h1>
          case "h2": return <h2 key={i}>{inline(b.text)}</h2>
          case "h3": return <h3 key={i}>{inline(b.text)}</h3>
          case "h4": return <h4 key={i}>{inline(b.text)}</h4>
          case "p": return <p key={i}>{inline(b.text)}</p>
          case "quote": return <blockquote key={i}>{inline(b.text)}</blockquote>
          case "hr": return <hr key={i} />
          case "ul": return <ul key={i}>{b.items.map((it, k) => <li key={k}>{inline(it)}</li>)}</ul>
          case "ol": return <ol key={i}>{b.items.map((it, k) => <li key={k}>{inline(it)}</li>)}</ol>
          case "table":
            return (
              <div key={i} className="md-table"><table><thead><tr>{b.head.map((h, k) => <th key={k}>{inline(h)}</th>)}</tr></thead><tbody>{b.rows.map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j}>{inline(c)}</td>)}</tr>)}</tbody></table></div>
            )
          case "mermaid": return svgs[i] ? <div key={i} className="mermaid-img" dangerouslySetInnerHTML={{ __html: svgs[i]! }} /> : <pre key={i}><code>{b.text}</code></pre>
          case "code": return <pre key={i}><code>{b.text}</code></pre>
        }
      })}
    </div>
  )
}
