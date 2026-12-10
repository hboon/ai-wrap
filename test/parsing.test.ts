import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { claudeAdapter } from "../src/claude.ts"
import { codexAdapter } from "../src/codex.ts"
import { yearPeriod } from "../src/time.ts"
import { claudeAssistant, claudeUser, codexMeta, codexRecord, codexTokenCount, tempDir, writeJSONL } from "./helpers.ts"

const NOW = Date.parse("2026-12-09T00:00:00Z")
const period2026 = yearPeriod(2026, "UTC", NOW)

async function readAll(adapter: ReturnType<typeof claudeAdapter>, paths: string[]) {
  for (const path of paths) await adapter.readFile(path, 0)
  return adapter.summarize()
}

describe("Claude Code adapter", () => {
  test("merges streamed records per message and keeps the largest output", async () => {
    const dir = tempDir()
    const file = join(dir, "p", "s1.jsonl")
    writeJSONL(file, [
      claudeUser({ session: "s1", at: "2026-03-01T10:00:00Z" }),
      claudeAssistant({ session: "s1", id: "m1", at: "2026-03-01T10:00:01Z", input: 100, output: 2, cacheCreate: 50, cacheRead: 1000 }),
      claudeAssistant({ session: "s1", id: "m1", at: "2026-03-01T10:00:02Z", input: 100, output: 40, cacheCreate: 50, cacheRead: 1000 }),
      claudeAssistant({ session: "s1", id: "m1", at: "2026-03-01T10:00:03Z", input: 100, output: 7, cacheCreate: 50, cacheRead: 1000 }),
    ])
    const result = await readAll(claudeAdapter(period2026), [file])
    // Anthropic input = uncached + cache writes + cache reads.
    expect(result.tokens).toEqual({ input: 1150, output: 40, cacheRead: 1000, cacheKnownInput: 1150, reasoning: 0 })
    expect(result.stats.duplicateRecords).toBe(2)
    expect(result.sessionStarts).toEqual([Date.parse("2026-03-01T10:00:00Z")])
  })

  test("a mirrored root and a forked transcript do not double count", async () => {
    const dir = tempDir()
    const records = [claudeUser({ session: "s1", at: "2026-02-01T00:00:00Z" }), claudeAssistant({ session: "s1", id: "m1", at: "2026-02-01T00:00:01Z", input: 10, output: 5, cacheRead: 90 })]
    writeJSONL(join(dir, "a", "p", "s1.jsonl"), records)
    writeJSONL(join(dir, "b", "p", "s1.jsonl"), records)
    writeJSONL(join(dir, "a", "p", "s2.jsonl"), [
      ...records.map((r) => ({ ...r, sessionId: "s2" })),
      claudeAssistant({ session: "s2", id: "m2", at: "2026-02-02T00:00:00Z", input: 1, output: 1, cacheRead: 0 }),
    ])
    const result = await readAll(claudeAdapter(period2026), [join(dir, "a", "p", "s1.jsonl"), join(dir, "b", "p", "s1.jsonl"), join(dir, "a", "p", "s2.jsonl")])
    expect(result.tokens.input).toBe(100 + 1)
    expect(result.tokens.output).toBe(6)
    expect(result.sessionStarts.length).toBe(2)
  })

  test("subagent sidechains add usage but not sessions; synthetic and API-error records are ignored", async () => {
    const dir = tempDir()
    const main = join(dir, "p", "s1.jsonl")
    const sub = join(dir, "p", "s1", "subagents", "agent-x.jsonl")
    writeJSONL(main, [claudeUser({ session: "s1", at: "2026-05-01T00:00:00Z" }), claudeAssistant({ session: "s1", id: "synthetic", at: "2026-05-01T00:00:01Z", model: "<synthetic>" })])
    writeJSONL(sub, [
      claudeUser({ session: "s1", at: "2026-04-01T00:00:00Z", sidechain: true }),
      claudeAssistant({ session: "s1", id: "sub1", at: "2026-05-01T00:01:00Z", sidechain: true, input: 3, output: 4, cacheRead: 0 }),
      { ...claudeAssistant({ session: "s1", id: "err", at: "2026-05-01T00:02:00Z", input: 999 }), isApiErrorMessage: true },
    ])
    const result = await readAll(claudeAdapter(period2026), [main, sub])
    expect(result.tokens.input).toBe(3)
    expect(result.sessionStarts).toEqual([Date.parse("2026-05-01T00:00:00Z")])
  })

  test("missing cache fields count toward tokens but not the cache share", async () => {
    const dir = tempDir()
    const file = join(dir, "p", "s.jsonl")
    writeJSONL(file, [
      claudeAssistant({ session: "s", id: "old", at: "2026-01-05T00:00:00Z", input: 100, output: 1, cacheRead: null }),
      claudeAssistant({ session: "s", id: "new", at: "2026-01-06T00:00:00Z", input: 10, output: 1, cacheRead: 30 }),
    ])
    const result = await readAll(claudeAdapter(period2026), [file])
    expect(result.tokens.input).toBe(140)
    expect(result.tokens.cacheKnownInput).toBe(40)
    expect(result.tokens.cacheRead).toBe(30)
  })

  test("corrupt lines are skipped and an unfinished last line is counted separately", async () => {
    const dir = tempDir()
    const file = join(dir, "p", "s.jsonl")
    writeJSONL(file, [claudeAssistant({ session: "s", id: "a", at: "2026-06-01T00:00:00Z", input: 1, output: 1 })], {
      raw: ['{"type":"assistant", broken', '{"type":"assistant","message":{"id":"cut'],
      trailingNewline: false,
    })
    const result = await readAll(claudeAdapter(period2026), [file])
    expect(result.tokens.output).toBe(1)
    expect(result.stats.lines.corrupt).toBe(1)
    expect(result.stats.lines.truncatedTail).toBe(1)
  })

  test("the year boundary follows the chosen time zone", async () => {
    const dir = tempDir()
    const file = join(dir, "p", "s.jsonl")
    // 17:30 UTC on Dec 31, 2025 is already Jan 1, 2026 in Singapore.
    writeJSONL(file, [claudeUser({ session: "s", at: "2025-12-31T17:30:00Z" }), claudeAssistant({ session: "s", id: "a", at: "2025-12-31T17:30:05Z", input: 7, output: 3 })])
    const singapore = await readAll(claudeAdapter(yearPeriod(2026, "Asia/Singapore", NOW)), [file])
    const utc = await readAll(claudeAdapter(yearPeriod(2026, "UTC", NOW)), [file])
    expect(singapore.tokens.input).toBe(7)
    expect(utc.tokens.input).toBe(0)
    expect(utc.stats.outsidePeriodRecords).toBe(1)
  })
})

describe("Codex adapter", () => {
  test("cumulative snapshots count increases once, skip repeats and recover from resets", async () => {
    const dir = tempDir()
    const file = join(dir, "rollout-a.jsonl")
    writeJSONL(file, [
      codexMeta({ id: "a", at: "2026-02-01T00:00:00Z" }),
      codexTokenCount("2026-02-01T00:00:01Z", [100, 80, 10, 4], [100, 80, 10, 4]),
      codexTokenCount("2026-02-01T00:00:02Z", [100, 80, 10, 4], [100, 80, 10, 4]),
      codexTokenCount("2026-02-01T00:00:03Z", [250, 200, 30, 9], [150, 120, 20, 5]),
      // Totals drop after a reset: fall back to the event's own usage.
      codexTokenCount("2026-02-01T00:00:04Z", [40, 0, 5, 0], [40, 0, 5, 0]),
      { timestamp: "2026-02-01T00:00:05Z", type: "event_msg", payload: { type: "token_count", info: null } },
    ])
    const adapter = codexAdapter(period2026)
    await adapter.readFile(file, 0)
    const result = adapter.summarize()
    expect(result.tokens).toEqual({ input: 290, output: 35, cacheRead: 200, cacheKnownInput: 290, reasoning: 9 })
    expect(result.sessionStarts).toEqual([Date.parse("2026-02-01T00:00:00Z")])
  })

  test("a first snapshot with an earlier baseline counts only its own usage", async () => {
    const dir = tempDir()
    const file = join(dir, "rollout-resumed.jsonl")
    writeJSONL(file, [codexMeta({ id: "r", at: "2026-01-10T00:00:00Z" }), codexTokenCount("2026-01-10T00:00:01Z", [5000, 4000, 300], [50, 40, 3])])
    const adapter = codexAdapter(period2026)
    await adapter.readFile(file, 0)
    expect(adapter.summarize().tokens.input).toBe(50)
  })

  test("usage records win from the first one on and are deduplicated by response ID across files", async () => {
    const dir = tempDir()
    const first = join(dir, "rollout-1.jsonl")
    const copy = join(dir, "rollout-1-copy.jsonl.zst")
    const records = [
      codexMeta({ id: "x", at: "2026-03-01T00:00:00Z" }),
      codexTokenCount("2026-03-01T00:00:01Z", [10, 5, 1], [10, 5, 1]),
      codexRecord("2026-03-01T00:00:02Z", "resp_1", [20, 15, 2]),
      codexTokenCount("2026-03-01T00:00:02Z", [30, 20, 3], [20, 15, 2]),
      codexRecord("2026-03-01T00:00:03Z", "resp_2", [40, 30, 4]),
      codexTokenCount("2026-03-01T00:00:03Z", [70, 50, 7], [40, 30, 4]),
    ]
    writeJSONL(first, records)
    writeJSONL(copy, records, { zstd: true })
    const adapter = codexAdapter(period2026)
    await adapter.readFile(first, 0)
    await adapter.readFile(copy, 0)
    const result = adapter.summarize()
    expect(result.tokens.input).toBe(10 + 20 + 40)
    expect(result.tokens.output).toBe(7)
    expect(result.sessionStarts.length).toBe(1)
    expect(result.stats.duplicateRecords).toBe(3)
  })

  test("subagent rollouts skip replayed parent history and are not session starts", async () => {
    const dir = tempDir()
    const file = join(dir, "rollout-sub.jsonl")
    writeJSONL(file, [
      codexMeta({ id: "child", at: "2026-04-01T00:00:00Z", subagent: true, historyStart: 3 }),
      codexTokenCount("2026-03-31T00:00:00Z", [900, 800, 90], [900, 800, 90], 1),
      codexRecord("2026-03-31T00:00:00Z", "parent_resp", [900, 800, 90], 2),
      codexRecord("2026-04-01T00:00:01Z", "child_resp", [12, 6, 3], 4),
    ])
    const adapter = codexAdapter(period2026)
    await adapter.readFile(file, 0)
    const result = adapter.summarize()
    expect(result.tokens.input).toBe(12)
    expect(result.sessionStarts).toEqual([])
    expect(result.stats.replayedRecords).toBe(2)
  })

  test("a fork that replays snapshots without a marker does not double count them", async () => {
    const dir = tempDir()
    const parent = join(dir, "rollout-parent.jsonl")
    const fork = join(dir, "rollout-fork.jsonl")
    const shared = [codexTokenCount("2026-05-01T00:00:01Z", [100, 50, 10], [100, 50, 10]), codexTokenCount("2026-05-01T00:00:02Z", [300, 200, 30], [200, 150, 20])]
    writeJSONL(parent, [codexMeta({ id: "p", at: "2026-05-01T00:00:00Z" }), ...shared])
    writeJSONL(fork, [codexMeta({ id: "f", at: "2026-05-02T00:00:00Z" }), ...shared, codexTokenCount("2026-05-02T00:00:01Z", [310, 205, 31], [10, 5, 1])])
    const adapter = codexAdapter(period2026)
    await adapter.readFile(parent, 0)
    await adapter.readFile(fork, 0)
    const result = adapter.summarize()
    expect(result.tokens.input).toBe(310)
    expect(result.sessionStarts.length).toBe(2)
  })

  test("a truncated zstd file keeps what was read and is reported", async () => {
    const dir = tempDir()
    const full = join(dir, "rollout-full.jsonl.zst")
    writeJSONL(full, [codexMeta({ id: "z", at: "2026-07-01T00:00:00Z" }), codexTokenCount("2026-07-01T00:00:01Z", [10, 0, 1], [10, 0, 1])], { zstd: true })
    const { readFileSync, writeFileSync } = await import("node:fs")
    const bytes = readFileSync(full)
    const cut = join(dir, "rollout-cut.jsonl.zst")
    writeFileSync(cut, bytes.subarray(0, Math.floor(bytes.length / 2)))
    const adapter = codexAdapter(period2026)
    await adapter.readFile(cut, 0)
    const result = adapter.summarize()
    expect(result.stats.unreadableFiles + result.stats.lines.truncatedTail).toBeGreaterThan(0)
  })

  test("a snapshot written before its matching usage record counts once", async () => {
    const dir = tempDir()
    const file = join(dir, "rollout-order.jsonl")
    writeJSONL(file, [
      codexMeta({ id: "o", at: "2026-08-01T00:00:00Z" }),
      codexTokenCount("2026-08-01T00:00:01Z", [7, 0, 1], [7, 0, 1]),
      codexTokenCount("2026-08-01T00:00:02Z", [27, 10, 3], [20, 10, 2]),
      codexRecord("2026-08-01T00:00:02Z", "r1", [20, 10, 2]),
      codexTokenCount("2026-08-01T00:00:03Z", [67, 40, 7], [40, 30, 4]),
      codexRecord("2026-08-01T00:00:03Z", "r2", [40, 30, 4]),
    ])
    const adapter = codexAdapter(period2026)
    await adapter.readFile(file, 0)
    const result = adapter.summarize()
    // The first snapshot has no record and counts; the others duplicate r1 and r2.
    expect(result.tokens.input).toBe(7 + 20 + 40)
    expect(result.tokens.output).toBe(1 + 2 + 4)
  })

  test("only the snapshot directly before matching records is treated as the same usage", async () => {
    const dir = tempDir()
    const file = join(dir, "rollout-turns.jsonl")
    writeJSONL(file, [
      codexMeta({ id: "t", at: "2026-08-02T00:00:00Z" }),
      // An older turn with the same size as a later record still counts.
      codexTokenCount("2026-08-02T00:00:01Z", [10, 0, 1], [10, 0, 1]),
      codexTokenCount("2026-08-02T00:00:02Z", [40, 0, 4], [30, 0, 3]),
      // This snapshot covers the whole turn that the next two records split by response.
      codexRecord("2026-08-02T00:00:03Z", "turn_a", [10, 0, 1]),
      codexRecord("2026-08-02T00:00:04Z", "turn_b", [20, 0, 2]),
    ])
    const adapter = codexAdapter(period2026)
    await adapter.readFile(file, 0)
    expect(adapter.summarize().tokens.input).toBe(10 + 10 + 20)
  })

  test("replayed history is skipped even when session_meta comes later in the file", async () => {
    const dir = tempDir()
    const file = join(dir, "rollout-late-meta.jsonl")
    writeJSONL(file, [
      codexTokenCount("2026-03-31T00:00:00Z", [900, 800, 90], [900, 800, 90], 1),
      codexRecord("2026-03-31T00:00:00Z", "parent_resp_late", [900, 800, 90], 2),
      codexMeta({ id: "child-late", at: "2026-04-01T00:00:00Z", subagent: true, historyStart: 3 }),
      codexRecord("2026-04-01T00:00:01Z", "child_resp_late", [12, 6, 3], 4),
    ])
    const adapter = codexAdapter(period2026)
    await adapter.readFile(file, 0)
    expect(adapter.summarize().tokens.input).toBe(12)
  })

  test("an unreadable gzip log is reported instead of stopping the run", async () => {
    const dir = tempDir()
    const file = join(dir, "rollout-invalid.jsonl.gz")
    const { writeFileSync } = await import("node:fs")
    writeFileSync(file, Buffer.from("not a gzip stream"))
    const adapter = codexAdapter(period2026)
    await adapter.readFile(file, 0)
    expect(adapter.summarize().stats.unreadableFiles).toBe(1)
  })

  test("a missing compressed log reports the underlying read error", async () => {
    const adapter = codexAdapter(period2026)
    await adapter.readFile(join(tempDir(), "rollout-missing.jsonl.gz"), 0)
    expect(adapter.summarize().stats.unreadableFiles).toBe(1)
  })
})

describe("Claude Code records without IDs", () => {
  test("are skipped because streamed copies cannot be told apart", async () => {
    const dir = tempDir()
    const file = join(dir, "p", "s.jsonl")
    const record = claudeAssistant({ session: "s", id: "x", at: "2026-06-01T00:00:00Z", input: 100, output: 1 })
    const anonymous = { ...record, requestId: undefined, message: { ...record.message, id: undefined } }
    writeJSONL(file, [anonymous, anonymous])
    const result = await readAll(claudeAdapter(period2026), [file])
    expect(result.tokens.input).toBe(0)
    expect(result.stats.unidentifiedRecords).toBe(2)
  })
})
