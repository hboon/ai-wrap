import { expect, test } from "bun:test"
import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { gzipSync, zstdCompressSync } from "node:zlib"
import { jsonRecords, newLineStats } from "../src/lines.ts"
import { tempDir } from "./helpers.ts"

async function read(name: string, bytes: Buffer) {
  const file = join(tempDir(), name)
  writeFileSync(file, bytes)
  const stats = newLineStats()
  const values = []
  for await (const record of jsonRecords(file, ["value"], stats)) values.push(record.value)
  return { values, stats }
}

const first = Buffer.from('{"value":1}\r\n')
const second = Buffer.from('{"value":2}\r\n')
const both = Buffer.concat([first, second])

test("plain, gzip, concatenated gzip and single-frame zstd support CRLF", async () => {
  for (const [name, bytes] of [
    ["plain.jsonl", both],
    ["single.jsonl.gz", gzipSync(both)],
    ["multiple.jsonl.gz", Buffer.concat([gzipSync(first), gzipSync(second)])],
    ["single.jsonl.zst", zstdCompressSync(both)],
  ] as const) {
    expect(await read(name, bytes)).toEqual({ values: [1, 2], stats: { ...newLineStats(), lines: 2 } })
  }
})

test("concatenated zstd frames are fully decoded or explicitly flagged incomplete", async () => {
  const { values, stats } = await read("multiple.jsonl.zst", Buffer.concat([zstdCompressSync(first), zstdCompressSync(second)]))
  if (values.length === 2) {
    expect(values).toEqual([1, 2])
    expect(stats.readError).toBe(false)
  } else {
    expect(values).toEqual([1])
    expect(stats.readError).toBe(true)
  }
})
