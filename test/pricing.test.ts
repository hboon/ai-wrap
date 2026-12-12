import { expect, test } from "bun:test"
import { statSync } from "node:fs"
import { join } from "node:path"
import { claudeAdapter } from "../src/claude.ts"
import { codexAdapter } from "../src/codex.ts"
import { claudePrice, codexPrice, emptyPricing, longCacheWrite, PRICE_AS_OF, recordPrice, summarizePricing, usd } from "../src/pricing.ts"
import { buildSummary, publicSummary } from "../src/summary.ts"
import { yearPeriod } from "../src/time.ts"
import { tempDir, writeJSONL } from "./helpers.ts"

test("Claude prices uncached input, reads, both write durations and output separately", () => {
  expect(claudePrice("claude-opus-5-5", 100, 10, 200, 300, 100, "standard", "standard", "global")?.picodollars)
    .toBe(2_440_000_000n)
  expect(claudePrice("claude-opus-5-5", 100, 10, 200, 300, 100, "standard", "fast", "global")?.picodollars)
    .toBe(4_880_000_000n)
  expect(claudePrice("claude-opus-5-5", 100, 10, 200, 300, undefined, "batch", undefined, undefined))
    .toMatchObject({ picodollars: 1_070_000_000n, assumedFiveMinuteWrite: true })
  expect(longCacheWrite({ ephemeral_5m_input_tokens: 200, ephemeral_1h_input_tokens: 100 }, 299, "ephemeral_5m_input_tokens", "ephemeral_1h_input_tokens"))
    .toBeNull()
})

test("long-context thresholds use the whole input and the snapshot rate", () => {
  expect(claudePrice("claude-haiku-5-5", 1, 10, 99_998, 1, 0, undefined, undefined, undefined)?.picodollars)
    .toBe(1_005_205_000n)
  expect(claudePrice("claude-haiku-5-5", 1, 10, 99_999, 1, 0, undefined, undefined, undefined)?.picodollars)
    .toBe(5_026_075_000n)
  expect(codexPrice("gpt-5.6", 272_000, 10, 271_900, "standard", 0)?.picodollars)
    .toBe(136_750_000_000n)
  expect(codexPrice("gpt-5.6-sol", 272_001, 10, 271_900, "priority", 0)?.picodollars)
    .toBe(546_720_000_000n)
  expect(codexPrice("gpt-5.4", 272_001, 10, 271_900, "fast", 0)).toBeUndefined()
})

test("Codex prices cached input and paid writes as subsets of input", () => {
  expect(codexPrice("gpt-6.2-sol", 1_000, 200, 600, "standard", 300, 100)?.picodollars)
    .toBe(3_260_000_000n)
  expect(codexPrice("gpt-6.2-sol", 1_000, 200, 600, "batch", 300))
    .toMatchObject({ picodollars: 1_505_000_000n, assumedThirtyMinuteWrite: true })
  expect(codexPrice("gpt-6.2-sol", 1_000, 200, 600, "ultrafast", 0)?.picodollars)
    .toBe(8_580_000_000n)
  expect(codexPrice("gpt-6.2-sol", 1_000, 200, 600, "flex", 0)).toBeUndefined()
  expect(codexPrice("gpt-5.3-codex", 1_000, 200, 600, "standard", 300)?.picodollars)
    .toBe(3_605_000_000n)
  expect(codexPrice("gpt-5.3-codex", 1_000, 200, 600, "fast", 0)?.picodollars)
    .toBe(7_210_000_000n)
})

test("coverage distinguishes empty, zero, partial and unpriced values", () => {
  const pricing = emptyPricing()
  expect(summarizePricing([pricing]).amountUSD).toBeNull()
  recordPrice(pricing, 0, codexPrice("gpt-5.4", 0, 0, undefined, "standard", 0))
  expect(summarizePricing([pricing]).amountUSD).toBe("0.00")
  for (const quote of [
    codexPrice("gpt-5.3-spark", 100, 20, 0, "standard", 0),
    codexPrice("gpt-5.4", 100, 20, undefined, "standard", 0),
    codexPrice("gpt-5.4", 100, 20, 91, "standard", 10),
    claudePrice("claude-opus-5", 100, 20, 0, undefined, undefined, undefined, undefined, undefined),
  ]) {
    expect(quote).toBeUndefined()
    recordPrice(pricing, 120, quote)
  }
  expect(summarizePricing([pricing])).toMatchObject({ amountUSD: null, pricedRecords: 1, unpricedRecords: 4, unpricedTokens: 480 })
})

test("visible USD rounds once to whole dollars without converting the amount to a number", () => {
  expect(usd("999.49")).toBe("$999")
  expect(usd("999.50")).toBe("$1,000")
  expect(usd("1.99", 0.25)).toBe("$0")
  expect(usd("1.00", 0.5)).toBe("$1")
  expect(usd("900719925474099267.50")).toBe("$900,719,925,474,099,268")
  expect(usd(null)).toBe("—")
})

test("deduplicated Claude and Codex records share one dated USD subtotal", async () => {
  const dir = tempDir()
  const now = Date.parse("2027-01-01T00:00:00Z")
  const period = yearPeriod(2026, "UTC", now)
  const claude = claudeAdapter(period)
  const codex = codexAdapter(period)
  const timestamp = "2026-01-01T00:02:00Z"
  const usage = {
    input_tokens: 100_000, output_tokens: 5_000, cache_read_input_tokens: 500_000, cache_creation_input_tokens: 100_000,
    cache_creation: { ephemeral_5m_input_tokens: 90_000, ephemeral_1h_input_tokens: 10_000 },
  }
  const makeClaude = (id: string, model: string, output: number) => ({
    type: "assistant", timestamp, message: { id, model, usage: { ...usage, output_tokens: output } },
  })
  const claudeFile = join(dir, "claude.jsonl")
  writeJSONL(claudeFile, [
    makeClaude("a", "claude-opus-5-5", 1_000),
    makeClaude("a", "claude-opus-5-5", 5_000),
    makeClaude("b", "private-model", 5_000),
  ])
  const codexFile = join(dir, "rollout-synthetic.jsonl")
  const turn = { type: "turn_context", timestamp, payload: { turn_id: "same-turn", model: "gpt-6.2-sol", service_tier: "fast" } }
  const response = {
    type: "token_usage_record", timestamp,
    payload: { turn_id: "same-turn", response_id: "c", usage: {
      input_tokens: 140_000, cached_input_tokens: 120_000, cache_write_input_tokens: 10_000,
      output_tokens: 20_000, reasoning_output_tokens: 15_000,
    } },
  }
  writeJSONL(codexFile, [
    turn, response, response,
    { ...response, payload: { ...response.payload, response_id: "d", turn_id: "different-turn" } },
    { ...response, timestamp: "2025-12-31T23:59:59Z", payload: { ...response.payload, response_id: "e" } },
  ])
  await claude.readFile(claudeFile, statSync(claudeFile).size)
  await codex.readFile(codexFile, statSync(codexFile).size)
  const summary = publicSummary(buildSummary([
    { provider: "claude", roots: 1, result: claude.summarize() },
    { provider: "codex", roots: 1, result: codex.summarize() },
  ], period, now))
  expect(summary.totalTokens).toBe(1_730_000)
  expect(summary.pricing).toMatchObject({
    asOf: PRICE_AS_OF, basis: "api-rate-equivalent", currency: "USD", amountUSD: "1.64",
    pricedTokens: 865_000, unpricedTokens: 865_000, pricedRecords: 2, unpricedRecords: 2,
    assumedThirtyMinuteWriteRecords: 1,
  })
  expect(JSON.stringify(summary)).not.toContain("private-model")
})

test("duplicate Codex copies fill in missing metadata in either read order", async () => {
  const dir = tempDir()
  const timestamp = "2026-06-01T00:00:00Z"
  const period = yearPeriod(2026, "UTC", Date.parse("2027-01-01T00:00:00Z"))
  const context = { type: "turn_context", timestamp, payload: { turn_id: "turn", model: "gpt-6.2-sol" } }
  const response = {
    type: "token_usage_record", timestamp,
    payload: { turn_id: "turn", response_id: "one", usage: {
      input_tokens: 100_000, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 1_000,
    } },
  }
  const first = join(dir, "rollout-compact.jsonl")
  const second = join(dir, "rollout-context.jsonl")
  const conflicting = join(dir, "rollout-conflicting.jsonl")
  writeJSONL(first, [response])
  writeJSONL(second, [context, response])
  writeJSONL(conflicting, [{ ...response, payload: { ...response.payload, model: "private-model" } }])
  for (const paths of [[first, second], [second, first], [first, conflicting, second]]) {
    const adapter = codexAdapter(period)
    for (const file of paths) await adapter.readFile(file, statSync(file).size)
    const result = adapter.summarize()
    expect(result.tokens.input + result.tokens.output).toBe(101_000)
    expect(result.stats.duplicateRecords).toBe(paths.length - 1)
    expect(summarizePricing([result.pricing])).toMatchObject(paths.length === 2
      ? { amountUSD: "0.21", pricedRecords: 1, unpricedRecords: 0 }
      : { amountUSD: null, pricedRecords: 0, unpricedRecords: 1 })
  }
})

test("a Claude cache write split stays attached to its reported total", async () => {
  const dir = tempDir()
  const file = join(dir, "claude.jsonl")
  const period = yearPeriod(2026, "UTC", Date.parse("2027-01-01T00:00:00Z"))
  const timestamp = "2026-06-01T00:00:00Z"
  const adapter = claudeAdapter(period)
  const makeRecord = (write: number, split?: unknown, speed?: unknown, id = "same-message") => ({
    type: "assistant", timestamp, message: {
      model: "claude-opus-5-5", id, usage: {
        input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0,
        cache_creation_input_tokens: write, cache_creation: split, service_tier: "standard", speed,
      },
    },
  })
  writeJSONL(file, [
    makeRecord(100_000, { ephemeral_5m_input_tokens: 90_000, ephemeral_1h_input_tokens: 10_000 }),
    makeRecord(200_000),
    makeRecord(100_000, undefined, true, "malformed-tier"),
  ])
  await adapter.readFile(file, statSync(file).size)
  expect(summarizePricing([adapter.summarize().pricing])).toMatchObject({
    amountUSD: "1.00", assumedFiveMinuteWriteRecords: 1, pricedTokens: 200_000, unpricedTokens: 100_000,
  })
})

test("Codex GPT-6.3 Astra uses its exact published rates and tiers, with no alias or Ultrafast", async () => {
  // Uncached 100 × $8, reads 600 × $0.40, 30-minute writes 200 × $10, 12-hour writes 100 × $20, output 200 × $40.
  expect(codexPrice("gpt-6.3-astra", 1_000, 200, 600, "standard", 300, 100)?.picodollars).toBe(13_040_000_000n)
  expect(codexPrice("gpt-6.3-astra", 1_000, 200, 600, "fast", 300, 100)?.picodollars).toBe(26_080_000_000n)
  expect(codexPrice("gpt-6.3-astra", 1_000, 200, 600, "batch", 300, 100)?.picodollars).toBe(6_520_000_000n)
  // Above 272K the whole request takes the long-context rates ($16 / $60 / $0.80).
  expect(codexPrice("gpt-6.3-astra", 272_001, 10, 271_900, undefined, 0))
    .toMatchObject({ picodollars: 219_736_000_000n, assumedStandardTier: true })
  for (const tier of ["ultrafast", "flex"]) expect(codexPrice("gpt-6.3-astra", 1_000, 200, 600, tier, 0)).toBeUndefined()
  for (const model of ["gpt-6.3", "openai.gpt-6.3-astra", "gpt-6.3-astra-healthcare", "GPT-6.3-Astra"]) {
    expect(codexPrice(model, 1_000, 200, 600, "standard", 0)).toBeUndefined()
  }

  const file = join(tempDir(), "rollout-astra.jsonl")
  const timestamp = "2026-12-12T10:00:00Z"
  writeJSONL(file, [
    { type: "turn_context", timestamp, payload: { turn_id: "turn", model: "gpt-6.3-astra", service_tier: "priority" } },
    { type: "token_usage_record", timestamp, payload: { turn_id: "turn", response_id: "astra", usage: {
      input_tokens: 1_000, cached_input_tokens: 600, cache_write_input_tokens: 300, output_tokens: 200, reasoning_output_tokens: 150,
      input_tokens_details: { cache_write_tokens: 300, cache_write_tokens_details: { ttl_30m_tokens: 200, ttl_12h_tokens: 100 } },
    } } },
  ])
  const adapter = codexAdapter(yearPeriod(2026, "UTC", Date.parse("2027-01-01T00:00:00Z")))
  await adapter.readFile(file, statSync(file).size)
  expect(summarizePricing([adapter.summarize().pricing])).toMatchObject({ amountUSD: "0.03", pricedRecords: 1, unpricedRecords: 0, asOf: "2026-12-12" })
})
