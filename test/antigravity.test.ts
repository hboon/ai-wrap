import { describe, expect, test } from "bun:test"
import { copyFileSync, mkdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { antigravityAdapter, antigravityConversation } from "../src/antigravity.ts"
import { antigravityPrice, summarizePricing } from "../src/pricing.ts"
import { discoverRoots, listLogFiles } from "../src/roots.ts"
import { scan } from "../src/scan.ts"
import { buildSummary, publicSummary } from "../src/summary.ts"
import { yearPeriod } from "../src/time.ts"
import { SECRET, SECRET_PATH, tempDir, writeJSONL } from "./helpers.ts"

const FIXTURES = join(import.meta.dir, "fixtures", "antigravity")
const NOW = Date.parse("2026-12-13T00:00:00Z")
const period2026 = yearPeriod(2026, "UTC", NOW)

function logsDir(root: string, conversation: string) {
  return join(root, "brain", conversation, ".system_generated", "logs")
}

/** Lays out the three accepted synthetic sessions as the CLI writes them, with both transcript copies. */
function fixtureRoot(root = tempDir()) {
  for (const i of [1, 2, 3]) {
    const logs = logsDir(root, `conversation-${i}`)
    mkdirSync(logs, { recursive: true })
    copyFileSync(join(FIXTURES, `case-${i}.jsonl`), join(logs, "transcript.jsonl"))
    copyFileSync(join(FIXTURES, `case-${i}.jsonl`), join(logs, "transcript_full.jsonl"))
  }
  return root
}

const planner = (o: { step: number; at?: string; input?: unknown; output?: unknown; cache?: unknown; model?: string; status?: string; tools?: unknown[] }) => ({
  step_index: o.step, source: "MODEL", type: "PLANNER_RESPONSE", status: o.status ?? "DONE",
  ...(o.at === undefined ? {} : { created_at: o.at }), ...(o.model === undefined ? { model: "gemini-4-hydrogen-low" } : { model: o.model }),
  ...("input" in o ? { input_tokens: o.input } : { input_tokens: 100 }),
  ...("output" in o ? { output_tokens: o.output } : { output_tokens: 10 }),
  ...("cache" in o ? { cache_read_tokens: o.cache } : { cache_read_tokens: 0 }),
  ...(o.tools ? { tool_calls: o.tools } : {}),
})
const start = (at?: string, source = "USER_EXPLICIT") => ({ step_index: 0, source, type: "USER_INPUT", status: "DONE", ...(at ? { created_at: at } : {}) })

async function read(paths: string[], period = period2026) {
  const adapter = antigravityAdapter(period)
  for (const path of paths) await adapter.readFile(path, 0)
  return adapter.summarize()
}

describe("Antigravity adapter", () => {
  test("the three accepted sessions match the CLI's own stream totals, with cache reads counted once", async () => {
    const root = fixtureRoot()
    const { roots } = await discoverRoots({ home: root, env: {}, claudeRoots: [], codexRoots: [], antigravityRoots: [root], useDefaults: false, providers: ["antigravity"] })
    const { files } = await listLogFiles(roots[0])
    // transcript_full.jsonl repeats transcript.jsonl and is skipped when both exist.
    expect(files.map((file) => file.path.endsWith("transcript.jsonl"))).toEqual([true, true, true])
    const result = await read(files.map((file) => file.path))
    // Stream result.usage across the three runs: input 36,003, output 574, cache reads 16,840 (beside input).
    expect(result.tokens).toEqual({ input: 36_003 + 16_840, output: 574, cacheRead: 16_840, cacheKnownInput: 36_003 + 16_840, reasoning: 0 })
    expect(result.reasoningReported).toBe(false)
    expect(result.toolRequests).toBe(3)
    expect(result.sessionStarts.sort()).toEqual(["09:56:58", "09:57:06", "09:57:14"].map((time) => Date.parse(`2026-12-12T${time}Z`)))
    expect(result.stats).toMatchObject({ files: 3, filesWithUsage: 3, usageRecords: 5, duplicateRecords: 0, incompleteRecords: 0, conflictingRecords: 0 })
    // gemini-4-hydrogen Standard: uncached 36,003 × $1.50, cache reads 16,840 × $0.075 (not again as input), output 574 × $7.50.
    expect(result.pricing.picodollars).toBe(54_004_500_000n + 1_263_000_000n + 4_305_000_000n)
    expect(summarizePricing([result.pricing])).toMatchObject({
      amountUSD: "0.06", pricedRecords: 5, unpricedRecords: 0, pricedTokens: 36_003 + 16_840 + 574, unrecordedThinkingRecords: 5,
    })

    const summary = buildSummary([{ provider: "antigravity", roots: 1, result }], period2026, NOW)
    // AI Wrap's total adds cache reads to the CLI's own total (input + output = 36,577).
    expect(summary.totalTokens).toBe(36_577 + 16_840)
    expect(summary.cachePercent).toBe(32)
    expect(summary.providers[0]).toMatchObject({ name: "Antigravity", sessions: 3, reasoning: null, toolRequests: 3, firstDate: "2026-12-12", lastDate: "2026-12-12" })
  })

  test("a backup copy in another root and replayed lines do not double count", async () => {
    const a = fixtureRoot()
    const b = fixtureRoot()
    const paths = [a, b].flatMap((root) => [1, 2, 3].map((i) => join(logsDir(root, `conversation-${i}`), "transcript.jsonl")))
    const replay = join(tempDir(), "brain", "conversation-2", ".system_generated", "logs", "transcript.jsonl")
    const lines = readFileSync(join(FIXTURES, "case-2.jsonl"), "utf8")
    writeJSONL(replay, [], { raw: [lines.trim(), lines.trim()] })
    const result = await read([...paths, replay])
    expect(result.tokens.input + result.tokens.output).toBe(36_577 + 16_840)
    expect(result.toolRequests).toBe(3)
    expect(result.sessionStarts).toHaveLength(3)
    expect(result.stats.duplicateRecords).toBe(5 + 2 * 2)
  })

  test("only transcript_full.jsonl is read when it is the sole copy", async () => {
    const root = tempDir()
    const logs = logsDir(root, "only-full")
    mkdirSync(logs, { recursive: true })
    copyFileSync(join(FIXTURES, "case-1.jsonl"), join(logs, "transcript_full.jsonl"))
    const { roots } = await discoverRoots({ home: root, env: {}, claudeRoots: [], codexRoots: [], antigravityRoots: [join(root, "brain")], useDefaults: false, providers: ["antigravity"] })
    const { files } = await listLogFiles(roots[0])
    expect(files).toHaveLength(1)
    expect((await read(files.map((file) => file.path))).tokens.output).toBe(69)
  })

  test("missing, malformed, unfinished and conflicting records stay unknown instead of becoming zero", async () => {
    const file = join(logsDir(tempDir(), "c"), "transcript.jsonl")
    writeJSONL(file, [
      start(undefined),
      planner({ step: 1, at: "2026-03-01T00:00:00Z", input: 100, output: 10, cache: 0 }),
      planner({ step: 2, at: "2026-03-01T00:00:01Z", input: undefined, output: 7, cache: 50 }),
      planner({ step: 3, at: "2026-03-01T00:00:02Z", input: 20, output: 5, cache: undefined }),
      planner({ step: 4, input: 999, output: 999 }),
      planner({ step: 5, at: "2026-03-01T00:00:03Z", input: -1, output: "9", cache: 1.5 }),
      planner({ step: 6, at: "2026-03-01T00:00:04Z", status: "ACTIVE" }),
      planner({ step: 12, at: "2025-03-01T00:00:04Z", status: "ERROR" }),
      planner({ step: 7, at: "2026-03-01T00:00:05Z", status: "ACTIVE", input: 40, output: 4 }),
      planner({ step: 7, at: "2026-03-01T00:00:05Z", input: 40, output: 4, cache: 60 }),
      planner({ step: 8, at: "2026-03-01T00:00:06Z", input: 30, output: 3 }),
      planner({ step: 8, at: "2026-03-01T00:00:06Z", input: 31, output: 3 }),
      planner({ step: 9, at: "2026-03-01T00:00:07Z", input: 1, output: 1, model: "" }),
      { step_index: "10", source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", input_tokens: 5 },
    ], { raw: ['{"type":"PLANNER_RESPONSE", broken', '{"type":"PLANNER_RESPONSE","step_index":11,"input_tok'], trailingNewline: false })
    const result = await read([file])
    // Counted: step 1 (with an explicit zero cache read), 2 (output only), 3 (no cache data), 5 (no counts), 7, 9.
    expect(result.tokens).toEqual({ input: 100 + 20 + (40 + 60) + 1, output: 10 + 7 + 5 + 4 + 1, cacheRead: 60, cacheKnownInput: 100 + 100 + 1, reasoning: 0 })
    // Steps 2, 3 and 5 lack counts, step 4 lacks a time, step 6 never finished; step 8 copies disagree.
    expect(result.stats).toMatchObject({ incompleteRecords: 5, conflictingRecords: 1, duplicateRecords: 1 })
    expect(result.stats.lines).toMatchObject({ corrupt: 1, truncatedTail: 1 })
    expect(result.sessionStarts).toEqual([])
    // Only steps 1 and 7 have every count and a priced model; nothing missing is priced as zero.
    expect(summarizePricing([result.pricing])).toMatchObject({ pricedRecords: 2, unpricedRecords: 4, unpricedTokens: 7 + 25 + 0 + 2 })
  })

  test("each step is dated and attributed on its own; only an explicit completed first input starts a session", async () => {
    const dir = tempDir()
    const late = join(logsDir(dir, "new-year"), "transcript.jsonl")
    const agent = join(logsDir(dir, "agent-started"), "transcript.jsonl")
    writeJSONL(late, [
      start("2026-12-31T23:59:00Z"),
      planner({ step: 1, at: "2026-12-31T23:59:30Z", output: 1, model: "gemini-4-hydrogen-high" }),
      planner({ step: 2, at: "2027-01-01T00:00:30Z", output: 2, model: "gemini-4-hydrogen-low" }),
    ])
    writeJSONL(agent, [start("2026-06-01T00:00:00Z", "SYSTEM"), planner({ step: 1, at: "2026-06-01T00:00:01Z", output: 4 })])
    const result = await read([late, agent], yearPeriod(2026, "UTC", Date.parse("2027-02-01T00:00:00Z")))
    expect(result.tokens.output).toBe(1 + 4)
    expect(result.stats.outsidePeriodRecords).toBe(1)
    expect(result.sessionStarts).toEqual([Date.parse("2026-12-31T23:59:00Z")])
    expect([result.firstUsageMs, result.lastUsageMs]).toEqual([Date.parse("2026-06-01T00:00:01Z"), Date.parse("2026-12-31T23:59:30Z")])
    // In Singapore both the start and the late step fall in 2027.
    const singapore = await read([late, agent], yearPeriod(2027, "Asia/Singapore", Date.parse("2027-02-01T00:00:00Z")))
    expect(singapore.tokens.output).toBe(1 + 2)
    expect(buildSummary([{ provider: "antigravity", roots: 1, result: singapore }], yearPeriod(2027, "Asia/Singapore", Date.parse("2027-02-01T00:00:00Z")), Date.parse("2027-02-01T00:00:00Z")).sessions).toBe(1)
  })

  test("only gemini-4-hydrogen and its documented thinking levels are priced, at one rate", () => {
    // Case 2's second step: 2,253 uncached × $1.50 + 8,413 cache reads × $0.075 + 83 output × $7.50.
    const quote = { picodollars: 3_379_500_000n + 630_975_000n + 622_500_000n, unrecordedThinking: true }
    for (const model of ["gemini-4-hydrogen", "gemini-4-hydrogen-low", "gemini-4-hydrogen-medium", "gemini-4-hydrogen-high", "gemini-4-hydrogen-xhigh"]) {
      expect(antigravityPrice(model, 2_253, 83, 8_413)).toEqual(quote)
    }
    expect(antigravityPrice("gemini-4-hydrogen-low", 2_253, 83, undefined)).toBeUndefined()
    for (const model of ["gemini-4-hydrogen-thinking", "gemini-4-hydrogen-extra", "Gemini-4-Hydrogen-Low", "models/gemini-4-hydrogen-low", "gemini-4-neon-low", "gemini-4-argon-high", "gpt-6.3-astra", undefined]) {
      expect(antigravityPrice(model, 2_253, 83, 8_413)).toBeUndefined()
    }
  })

  test("conversation IDs come from the brain layout and fall back to the folder", () => {
    expect(antigravityConversation(join("/x", "brain", "abc", ".system_generated", "logs", "transcript.jsonl"))).toBe("id:abc")
    expect(antigravityConversation(join("/copy", "transcript.jsonl"))).toBe(`dir:${join("/copy")}`)
  })

  test("prompts, answers, tool arguments, paths and IDs never reach the output", async () => {
    const home = tempDir()
    const file = join(logsDir(join(home, ".gemini", "antigravity-cli"), "private-conversation-id"), "transcript.jsonl")
    writeJSONL(file, [
      { ...start("2026-05-01T00:00:00Z"), content: SECRET, cwd: SECRET_PATH },
      { ...planner({ step: 1, at: "2026-05-01T00:00:01Z", tools: [{ name: "read_file", args: { path: SECRET_PATH } }, { args: {} }] }), response: SECRET },
    ])
    const { roots } = await discoverRoots({ home, env: {}, claudeRoots: [], codexRoots: [], useDefaults: true, providers: ["antigravity"] })
    expect(roots.map((root) => root.origin)).toEqual(["default"])
    const { summary } = await scan(roots, ["antigravity"], period2026, NOW)
    expect(summary.providers[0]).toMatchObject({ sessions: 1, toolRequests: 1, input: 100, output: 10 })
    const json = JSON.stringify(publicSummary(summary))
    for (const leak of [SECRET, SECRET_PATH, "private-conversation-id", "read_file"]) expect(json).not.toContain(leak)
  })
})
