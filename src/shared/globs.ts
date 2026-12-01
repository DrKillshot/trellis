/** Tiny glob matcher for linking boxes to code paths. Pure, no deps. */

export function normalizePath(p: string): string {
  return p.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "")
}

export function globToRegExp(pattern: string): RegExp {
  const p = normalizePath(pattern)
  const hasGlob = /[*?]/.test(p)
  let out = ""
  for (let i = 0; i < p.length; i++) {
    const c = p[i]!
    if (c === "*") {
      if (p[i + 1] === "*") {
        i++
        if (p[i + 1] === "/") {
          i++
          out += "(?:.*/)?"
        } else {
          out += ".*"
        }
      } else {
        out += "[^/]*"
      }
    } else if (c === "?") {
      out += "[^/]"
    } else {
      out += c.replace(/[.+^${}()|[\]\\]/g, "\\$&")
    }
  }
  // A plain path means "this file, or anything inside this folder".
  return new RegExp(hasGlob ? `^${out}$` : `^${out}(?:/.*)?$`)
}

export function matchesAny(patterns: string[], path: string): boolean {
  const target = normalizePath(path)
  return patterns.some((pat) => globToRegExp(pat).test(target))
}
