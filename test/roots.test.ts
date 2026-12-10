import { expect, test } from "bun:test"
import { copyFileSync, linkSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { dedupeFiles, fileIdentity, listLogFiles, type LogFile, type ResolvedRoot } from "../src/roots.ts"
import { tempDir } from "./helpers.ts"

test("adjacent high 64-bit NTFS-shaped IDs retain distinct files; missing IDs fall back to paths", () => {
  const id = (32n << 48n) + 100n
  expect(Number(id)).toBe(Number(id + 1n))
  const make = (name: string, identity: string | null): LogFile => ({ provider: "codex", path: name, size: 1, identity })
  const a = make("a", fileIdentity({ dev: 1n, ino: id }))
  const b = make("b", fileIdentity({ dev: 1n, ino: id + 1n }))
  const hardlink = make("link", a.identity)
  const zero = make("zero", fileIdentity({ dev: 1n, ino: 0n }))
  const missing = make("missing", fileIdentity({ dev: 1n }))
  const noDevice = make("no-device", fileIdentity({ dev: 0n, ino: id }))
  expect(a.identity).not.toBe(b.identity)
  expect([zero.identity, missing.identity, noDevice.identity]).toEqual([null, null, null])
  expect(dedupeFiles([a, b, hardlink, zero, missing, noDevice, zero])).toEqual({
    files: [a, b, zero, missing, noDevice], duplicates: 2,
  })
})

test("real hardlinks deduplicate, but identical copies are read separately", async () => {
  const dir = tempDir()
  const original = join(dir, "original.jsonl")
  writeFileSync(original, "{}\n")
  linkSync(original, join(dir, "hardlink.jsonl"))
  copyFileSync(original, join(dir, "copy.jsonl"))
  const root: ResolvedRoot = { provider: "claude", origin: "test", explicit: true, path: dir, realPath: dir, logDirs: [dir] }
  const { files, skipped } = await listLogFiles(root)
  expect(skipped).toBe(0)
  expect(files).toHaveLength(3)
  expect(files.every((file) => file.size === 3)).toBe(true)
  const unique = dedupeFiles(files)
  expect(unique.files).toHaveLength(2)
  expect(unique.duplicates).toBe(1)
})

test("file symlinks are skipped where supported", async () => {
  const dir = tempDir()
  const outside = join(tempDir(), "outside.jsonl")
  writeFileSync(outside, "{}\n")
  try {
    symlinkSync(outside, join(dir, "linked.jsonl"), "file")
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (process.platform === "win32" && (code === "EPERM" || code === "EACCES")) {
      console.warn("File symlink fixture unavailable: Windows requires symlink permission; directory junctions are tested separately.")
      return
    }
    throw error
  }
  const root: ResolvedRoot = { provider: "claude", origin: "test", explicit: true, path: dir, realPath: dir, logDirs: [dir] }
  expect(await listLogFiles(root)).toEqual({ files: [], skipped: 1 })
})
