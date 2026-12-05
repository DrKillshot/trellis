import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { gitCommit, gitPush, gitStatus } from "./gitops"

// Keep the machine's own git config out of it: identity and defaults come from the test repo only.
const saved = { g: process.env.GIT_CONFIG_GLOBAL, s: process.env.GIT_CONFIG_NOSYSTEM }
let root = ""
let work = ""
let remote = ""
let n = 0

const sh = (cwd: string, cmd: string) => {
  const r = Bun.spawnSync(["sh", "-c", cmd], { cwd, env: process.env })
  if (r.exitCode !== 0) throw new Error(`${cmd}\n${r.stderr.toString()}`)
  return r.stdout.toString().trim()
}
const put = (rel: string, text: string) => {
  const f = join(work, rel)
  mkdirSync(join(f, ".."), { recursive: true })
  writeFileSync(f, text)
}
const names = (rev: string) => sh(work, `git show --name-status --format= ${rev}`).split("\n").filter(Boolean).sort()

beforeAll(() => {
  process.env.GIT_CONFIG_GLOBAL = "/dev/null"
  process.env.GIT_CONFIG_NOSYSTEM = "1"
  root = mkdtempSync(join(tmpdir(), "trellis-git-"))
})
afterAll(() => {
  rmSync(root, { recursive: true, force: true })
  if (saved.g === undefined) delete process.env.GIT_CONFIG_GLOBAL
  else process.env.GIT_CONFIG_GLOBAL = saved.g
  if (saved.s === undefined) delete process.env.GIT_CONFIG_NOSYSTEM
  else process.env.GIT_CONFIG_NOSYSTEM = saved.s
})

/** A fresh repo with one pushed commit on main, and a bare remote to push to. */
beforeEach(() => {
  const dir = join(root, String(++n))
  work = join(dir, "work")
  remote = join(dir, "remote.git")
  mkdirSync(work, { recursive: true })
  sh(dir, `git init -q --bare -b main remote.git`)
  sh(work, `git init -q -b main && git config user.name Tester && git config user.email t@example.com`)
  put("a.txt", "one\ntwo\n")
  put("b.txt", "bee\n")
  sh(work, `git add -A && git commit -q -m init && git remote add origin ${remote} && git push -q -u origin main`)
})

test("status: clean repo on its tracked default branch", async () => {
  const s = await gitStatus(work)
  expect(s.git).toBe(true)
  expect(s.branch).toBe("main")
  expect(s.upstream).toBe("origin/main")
  expect(s.remote).toBe("origin")
  expect(s.ahead).toBe(0)
  expect(s.files).toEqual([])
  expect(s.onBase).toBe(true)
  expect(s.identity).toEqual({ name: "Tester", email: "t@example.com" })
})

test("status: not a repository", async () => {
  const plain = mkdtempSync(join(root, "plain-"))
  expect((await gitStatus(plain)).git).toBe(false)
})

test("status: changed, new and deleted files with line counts", async () => {
  put("a.txt", "one\ntwo\nthree\nfour\n")
  put("c.txt", "x\ny\nz\n")
  sh(work, "rm b.txt")
  const s = await gitStatus(work)
  const by = Object.fromEntries(s.files.map((f) => [f.path, f]))
  expect(by["a.txt"]).toMatchObject({ status: "M", add: 2, del: 0, staged: false })
  expect(by["c.txt"]).toMatchObject({ status: "A", add: 3, del: 0 })
  expect(by["b.txt"]).toMatchObject({ status: "D", add: 0, del: 1 })
})

test("commit: only the chosen files, with a multi-line message", async () => {
  put("a.txt", "changed\n")
  put("b.txt", "changed\n")
  put("c.txt", "new\n")
  const r = await gitCommit(work, "Add retry keys\n\nSecond paragraph.", ["a.txt", "c.txt"])
  expect(r.ok).toBe(true)
  if (r.ok) expect(r.files).toBe(2)
  expect(names("HEAD")).toEqual(["A\tc.txt", "M\ta.txt"])
  expect(sh(work, "git log -1 --format=%B")).toBe("Add retry keys\n\nSecond paragraph.")
  expect(sh(work, "git log -1 --format=%an")).toBe("Tester")
  // b.txt is still just a working-tree change.
  expect((await gitStatus(work)).files.map((f) => f.path)).toEqual(["b.txt"])
})

test("commit: leaves other staged files staged", async () => {
  put("a.txt", "changed\n")
  put("b.txt", "changed\n")
  sh(work, "git add b.txt")
  expect((await gitCommit(work, "Just a", ["a.txt"])).ok).toBe(true)
  expect(names("HEAD")).toEqual(["M\ta.txt"])
  expect(sh(work, "git diff --cached --name-only")).toBe("b.txt")
})

test("commit: deletions and renames", async () => {
  sh(work, "git mv a.txt moved.txt")
  sh(work, "rm b.txt")
  const s = await gitStatus(work)
  expect(s.files.find((f) => f.path === "moved.txt")?.status).toBe("R")
  expect((await gitCommit(work, "Rename and delete", ["moved.txt", "b.txt"])).ok).toBe(true)
  expect(sh(work, "git ls-files")).toBe("moved.txt")
  expect(await gitStatus(work).then((x) => x.files)).toEqual([])
})

test("commit: paths with spaces and non-ASCII names", async () => {
  put("my notes/ação final.md", "ok\n")
  const s = await gitStatus(work)
  expect(s.files.map((f) => f.path)).toEqual(["my notes/ação final.md"])
  expect((await gitCommit(work, "Notes", ["my notes/ação final.md"])).ok).toBe(true)
  expect(sh(work, "git ls-files")).toContain("final.md")
})

test("commit: refuses empty input, unknown paths and missing identity", async () => {
  put("a.txt", "changed\n")
  expect(await gitCommit(work, "   ", ["a.txt"])).toEqual({ ok: false, error: "Enter a commit message" })
  expect(await gitCommit(work, "x", [])).toEqual({ ok: false, error: "Select at least one file" })
  const stale = await gitCommit(work, "x", ["../outside.txt"])
  expect(stale.ok).toBe(false)
  const gone = await gitCommit(work, "x", ["b.txt"])
  expect(gone.ok).toBe(false)
  sh(work, "git config --unset user.name")
  const noId = await gitCommit(work, "x", ["a.txt"])
  expect(noId.ok).toBe(false)
  if (!noId.ok) expect(noId.error).toContain("user.name")
  expect(sh(work, "git rev-list --count HEAD")).toBe("1")
})

test("commit: a failing hook is reported with its own output", async () => {
  put("a.txt", "changed\n")
  const hook = join(work, ".git/hooks/pre-commit")
  writeFileSync(hook, '#!/bin/sh\necho "lint failed: no semicolons" >&2\nexit 1\n')
  chmodSync(hook, 0o755)
  const r = await gitCommit(work, "Try", ["a.txt"])
  expect(r.ok).toBe(false)
  if (!r.ok) expect(r.error).toContain("lint failed: no semicolons")
  expect(sh(work, "git rev-list --count HEAD")).toBe("1")
})

test("commit: conflicted files are refused", async () => {
  sh(work, "git checkout -q -b side && echo side > a.txt && git commit -qam side && git checkout -q main && echo main > a.txt && git commit -qam main")
  Bun.spawnSync(["git", "merge", "side"], { cwd: work, env: process.env })
  const s = await gitStatus(work)
  expect(s.files.find((f) => f.path === "a.txt")?.status).toBe("U")
  expect(s.merging).toBe(true)
  const r = await gitCommit(work, "x", ["a.txt"])
  expect(r.ok).toBe(false)
  if (!r.ok) expect(r.error).toContain("conflicts")
})

test("push: sends the commit and ahead goes back to zero", async () => {
  put("a.txt", "changed\n")
  await gitCommit(work, "Change a", ["a.txt"])
  expect((await gitStatus(work)).ahead).toBe(1)
  const r = await gitPush(work)
  expect(r).toEqual({ ok: true, upstream: "origin/main" })
  expect((await gitStatus(work)).ahead).toBe(0)
  expect(sh(remote, "git rev-list --count main")).toBe("2")
})

test("push: a new branch gets its upstream set", async () => {
  sh(work, "git checkout -q -b feature/retry")
  put("c.txt", "c\n")
  await gitCommit(work, "Add c", ["c.txt"])
  const before = await gitStatus(work)
  expect(before.upstream).toBeNull()
  expect(before.ahead).toBe(1)
  expect(before.onBase).toBe(false)
  const r = await gitPush(work)
  expect(r).toEqual({ ok: true, upstream: "origin/feature/retry" })
  expect((await gitStatus(work)).upstream).toBe("origin/feature/retry")
})

test("push: rejected when the remote moved on, and never forced", async () => {
  const other = join(root, "other" + n)
  sh(root, `git clone -q ${remote} ${other} && cd ${other} && git config user.name O && git config user.email o@example.com && echo theirs > theirs.txt && git add -A && git commit -qm theirs && git push -q`)
  const theirs = sh(remote, "git rev-parse main")
  put("a.txt", "mine\n")
  await gitCommit(work, "Mine", ["a.txt"])
  const r = await gitPush(work)
  expect(r.ok).toBe(false)
  if (!r.ok) {
    expect(r.rejected).toBe(true)
    expect(r.error).toContain("never force-pushes")
  }
  expect(sh(remote, "git rev-parse main")).toBe(theirs)
})

test("push: detached HEAD and missing remote are explained", async () => {
  sh(work, "git checkout -q --detach")
  const d = await gitPush(work)
  expect(d.ok).toBe(false)
  if (!d.ok) expect(d.error).toContain("detached")
  sh(work, "git checkout -q main && git remote remove origin")
  const none = await gitPush(work)
  expect(none.ok).toBe(false)
  if (!none.ok) expect(none.error).toContain("No remote")
})

test("a project inside a subfolder sees only its own files, project-relative", async () => {
  put("app/src/x.ts", "x\n")
  put("other/y.ts", "y\n")
  const app = join(work, "app")
  const s = await gitStatus(app)
  expect(s.files.map((f) => f.path)).toEqual(["src/x.ts"])
  expect((await gitCommit(app, "Add x", ["src/x.ts"])).ok).toBe(true)
  expect(names("HEAD")).toEqual(["A\tapp/src/x.ts"])
  expect((await gitStatus(work)).files.map((f) => f.path)).toEqual(["other/y.ts"])
})

test("the very first commit of a fresh repository works", async () => {
  const fresh = join(root, "fresh" + n)
  mkdirSync(fresh)
  sh(fresh, "git init -q -b main && git config user.name T && git config user.email t@example.com")
  writeFileSync(join(fresh, "one.txt"), "1\n")
  const s = await gitStatus(fresh)
  expect(s.files.map((f) => f.path)).toEqual(["one.txt"])
  expect((await gitCommit(fresh, "First", ["one.txt"])).ok).toBe(true)
  expect(sh(fresh, "git log --format=%s")).toBe("First")
})
