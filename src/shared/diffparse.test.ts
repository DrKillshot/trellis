import { describe, expect, test } from "bun:test"
import { locate, makeAnchor, parseDiff, snippet } from "./diffparse"

const DIFF = `diff --git a/src/a.ts b/src/a.ts
index 111..222 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,4 +1,5 @@
 import x from "x"
-const a = 1
+const a = 2
+const b = 3
 export { a }
 // end
diff --git a/new.txt b/new.txt
new file mode 100644
index 0000000..333
--- /dev/null
+++ b/new.txt
@@ -0,0 +1,2 @@
+hello
+world
\\ No newline at end of file
diff --git a/old name.ts b/new name.ts
similarity index 90%
rename from old name.ts
rename to new name.ts
diff --git a/img.png b/img.png
index 1..2 100644
Binary files a/img.png and b/img.png differ
diff --git a/gone.ts b/gone.ts
deleted file mode 100644
--- a/gone.ts
+++ /dev/null
@@ -1,1 +0,0 @@
-bye
`

describe("parseDiff", () => {
  const files = parseDiff(DIFF)
  test("files and statuses", () => {
    expect(files.map((f) => [f.path, f.status])).toEqual([
      ["src/a.ts", "modified"],
      ["new.txt", "added"],
      ["new name.ts", "renamed"],
      ["img.png", "modified"],
      ["gone.ts", "deleted"],
    ])
    expect(files[2]!.oldPath).toBe("old name.ts")
    expect(files[3]!.binary).toBe(true)
  })
  test("line numbers and counts", () => {
    const a = files[0]!
    expect([a.added, a.removed]).toEqual([2, 1])
    const l = a.hunks[0]!.lines
    expect(l[0]).toMatchObject({ kind: "ctx", old: 1, new: 1 })
    expect(l[1]).toMatchObject({ kind: "del", old: 2 })
    expect(l[2]).toMatchObject({ kind: "add", new: 2 })
    expect(l[4]).toMatchObject({ kind: "ctx", old: 3, new: 4 })
    expect(files[1]!.hunks[0]!.lines).toHaveLength(2)
  })
})

describe("anchors", () => {
  const f = parseDiff(DIFF)[0]!
  test("anchor follows the line when code is inserted above it", () => {
    const anchor = makeAnchor(f, "new", 3)!
    expect(anchor.text).toBe("const b = 3")
    const moved = parseDiff(DIFF.replace('+const a = 2', '+// new\n+const a = 2'))[0]!
    expect(locate(moved, "new", 3, anchor)).toBe(4)
  })
  test("anchor is lost when the line is gone", () => {
    const anchor = makeAnchor(f, "new", 3)!
    const gone = parseDiff(DIFF.replace("+const b = 3\n", ""))[0]!
    expect(locate(gone, "new", 3, anchor)).toBeNull()
    expect(locate(undefined, "new", 3, anchor)).toBeNull()
  })
  test("old side comments find deleted lines", () => {
    const anchor = makeAnchor(f, "old", 2)!
    expect(anchor.text).toBe("const a = 1")
    expect(locate(f, "old", 2, anchor)).toBe(2)
  })
  test("duplicates resolve to the nearest line with matching context", () => {
    const d = `diff --git a/x b/x
--- a/x
+++ b/x
@@ -1,0 +1,6 @@
+a
+}
+b
+c
+}
+d
`
    const file = parseDiff(d)[0]!
    const anchor = makeAnchor(file, "new", 5)!
    expect(locate(file, "new", 5, anchor)).toBe(5)
  })
  test("snippet marks the line", () => {
    expect(snippet(f, "new", 3)).toContain("+ const b = 3   <-- here")
  })
})
