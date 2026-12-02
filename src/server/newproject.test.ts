import { expect, test } from "bun:test"
import { existsSync, mkdtempSync, mkdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { checkNew, createProjectFolder } from "./newproject"

test("checkNew explains what is wrong with a name or location", () => {
  const base = mkdtempSync(join(tmpdir(), "np-"))
  expect(checkNew("", base).error).toContain("name")
  expect(checkNew("../evil", base).error).toContain("letters")
  expect(checkNew("a b", base).error).toContain("letters")
  mkdirSync(join(base, "taken"))
  expect(checkNew("taken", base).error).toContain("already exists")
  const ok = checkNew("order-service", base)
  expect([ok.error, ok.path]).toEqual([null, join(base, "order-service")])
})

test("creates the folder and a git repository, creating missing parents", async () => {
  const base = join(mkdtempSync(join(tmpdir(), "np-")), "deep", "er")
  const path = await createProjectFolder("shop", base, true)
  expect(existsSync(join(path, ".git"))).toBe(true)
  const plain = await createProjectFolder("plain", base, false)
  expect(existsSync(join(plain, ".git"))).toBe(false)
  await expect(createProjectFolder("shop", base, true)).rejects.toThrow("already exists")
})
