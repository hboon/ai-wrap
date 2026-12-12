// First-party USD per million tokens. See PRICING.md for source and snapshot policy.
type TokenRates = readonly [input: number, output: number, read: number]
type CodexRates = {
  standard: TokenRates
  long?: TokenRates
  batch: boolean
  fast?: number
  fastLong?: boolean
  ultrafast?: number
  flex?: boolean
  paidCacheWrites?: boolean
}

function gptLong(standard: TokenRates, fast = 2, fastLong = true, ultrafast?: number): CodexRates {
  const [input, output, read] = standard
  return { standard, long: [input * 2, output * 1.5, read * 2], batch: true, fast, fastLong, ultrafast, flex: true, paidCacheWrites: true }
}

function gpt(standard: TokenRates, batch: boolean, fast?: number, flex = false): CodexRates {
  return { standard, batch, fast, flex }
}

const gpt56Sol = gptLong([5, 30, 0.5])
const codex51 = gpt([1.25, 10, 0.125], false)
const codex52 = gpt([1.75, 14, 0.175], false)
const codex = new Map<string, CodexRates>([
  // Same Standard, long-context, Fast and Batch rates as 6.2 Astra; no Ultrafast or Flex.
  ["gpt-6.3-astra", { ...gptLong([8, 40, 0.4]), flex: false }],
  ["gpt-6.2-astra", { ...gptLong([8, 40, 0.4], 2, true, 3), flex: false }],
  ["gpt-6.2-sol", { ...gptLong([2, 10, 0.1], 2, true, 3), flex: false }],
  ["gpt-6.1-sol", gptLong([2, 10, 0.1], 2, true, 6)],
  ["gpt-6.1-terra", gptLong([1, 5, 0.05])],
  ["gpt-6-astra", gptLong([10, 50, 1], 2, true, 6)],
  ["gpt-6-sol", gptLong([2, 10, 0.2])],
  ["gpt-6-luna", gptLong([0.1, 0.5, 0.01])],
  ["gpt-5.6", gpt56Sol],
  ["gpt-5.6-sol", gpt56Sol],
  ["gpt-5.6-terra", gptLong([2, 12, 0.2])],
  ["gpt-5.6-luna", gptLong([0.2, 1.2, 0.02])],
  ["gpt-5.5", { ...gptLong([5, 30, 0.5], 2.5, false), paidCacheWrites: false }],
  ["gpt-5.4", { ...gptLong([2.5, 15, 0.25], 2, false), paidCacheWrites: false }],
  ["gpt-5.4-mini", gpt([0.75, 4.5, 0.075], true, 2, true)],
  ["gpt-5.4-nano", gpt([0.2, 1.25, 0.02], true, undefined, true)],
  ["gpt-5.3-codex", gpt([1.75, 14, 0.175], false, 2)],
  ["gpt-5.2-codex", codex52],
  ["gpt-5.2", gpt([1.75, 14, 0.175], true, 2, true)],
  ["gpt-5.1-codex", codex51],
  ["gpt-5.1-codex-max", codex51],
  ["gpt-5.1-codex-mini", gpt([0.25, 2, 0.025], false)],
  ["gpt-5.1", gpt([1.25, 10, 0.125], true, 2, true)],
  ["gpt-5-codex", codex51],
  ["gpt-5", gpt([1.25, 10, 0.125], true, 2, true)],
  ["gpt-5-mini", gpt([0.25, 2, 0.025], true, 1.8, true)],
  ["gpt-5-nano", gpt([0.05, 0.4, 0.005], true, undefined, true)],
  ["codex-mini-latest", gpt([1.5, 6, 0.375], false)],
])

type ClaudeRates = {
  standard: TokenRates
  long?: TokenRates
  fast?: number
}

const opus45: ClaudeRates = { standard: [5, 25, 0.5] }
const sonnet45: ClaudeRates = { standard: [3, 15, 0.3] }
const haiku45: ClaudeRates = { standard: [1, 5, 0.1] }
const claude = new Map<string, ClaudeRates>([
  ["claude-fable-5-2", { standard: [8, 40, 0.2], fast: 2 }],
  ["claude-fable-5-1", { standard: [10, 50, 0.25] }],
  ["claude-fable-5", { standard: [10, 50, 1] }],
  ["claude-opus-5-5", { standard: [4, 20, 0.2], fast: 2 }],
  ["claude-opus-5", { standard: [5, 25, 0.5], fast: 2 }],
  ["claude-opus-4-8", opus45],
  ["claude-opus-4-7", opus45],
  ["claude-opus-4-6", opus45],
  ["claude-opus-4-5", opus45],
  ["claude-opus-4-5-20251101", opus45],
  ["claude-sonnet-5-5", { standard: [2, 10, 0.1] }],
  ["claude-sonnet-5", { standard: [2, 10, 0.2] }],
  ["claude-sonnet-4-6", sonnet45],
  ["claude-sonnet-4-5", sonnet45],
  ["claude-sonnet-4-5-20250929", sonnet45],
  ["claude-haiku-5-5", { standard: [0.1, 0.5, 0.01], long: [0.5, 2.5, 0.05] }],
  ["claude-haiku-4-5", haiku45],
  ["claude-haiku-4-5-20251001", haiku45],
])

export function claudeRates(model: string, input: number, tier: string | undefined, speed: string | undefined, geography: string | undefined) {
  const entry = claude.get(model)
  if (!entry) return
  const [base, output, read] = input > 100_000 && entry.long ? entry.long : entry.standard
  const fast = speed === "fast"
  if (speed !== undefined && speed !== "standard" && !fast) return
  const multiplier = tier === "batch" && !fast ? 0.5
    : tier === undefined || tier === "standard" ? fast ? entry.fast : 1 : undefined
  const regional = geography === "us" ? 1.1 : geography === undefined || geography === "global" ? 1 : undefined
  if (multiplier === undefined || regional === undefined) return
  const factor = multiplier * regional
  return { input: base * factor, output: output * factor, read: read * factor, shortWrite: base * 1.25 * factor, longWrite: base * 2 * factor }
}

export function codexRates(model: string, input: number, tier: string | undefined) {
  const entry = codex.get(model)
  if (!entry) return
  const long = input > 272_000 ? entry.long : undefined
  const [base, output, read] = long ?? entry.standard
  const fast = tier === "fast" || tier === "priority"
  const multiplier = tier === undefined || tier === "default" || tier === "standard" ? 1
    : tier === "batch" && entry.batch ? 0.5
    : tier === "flex" && entry.flex ? 0.5
    : fast && (!long || entry.fastLong) ? entry.fast
    : tier === "ultrafast" ? entry.ultrafast : undefined
  if (multiplier === undefined) return
  // The short-context 5.4 Batch/Flex card publishes its cache rate to the cent.
  const readRate = model === "gpt-5.4" && !long && multiplier === 0.5 ? 0.13 : read * multiplier
  const inputRate = base * multiplier
  return {
    input: inputRate, output: output * multiplier, read: readRate,
    shortWrite: inputRate * (entry.paidCacheWrites ? 1.25 : 1),
    longWrite: inputRate * (entry.paidCacheWrites ? 2.5 : 1),
  }
}

// Antigravity logs name a Gemini model with its thinking level (for example `gemini-4-hydrogen-low`). Google
// documents the levels as thinking settings of the same Gemini API model, whose one price already bills
// thinking as output. Only exact documented IDs are listed, at Standard paid rates. See PRICING.md.
type GeminiRates = {
  standard: TokenRates
  /** Published scheduled rate change: usage from `fromMs` (UTC) takes `rates`. */
  change?: { fromMs: number; rates: TokenRates }
  /** Paid cache writes start here. Antigravity logs carry no write count, so later quotes say they leave writes out. */
  cacheWritesFromMs?: number
}
const gemini4CacheWrites = Date.UTC(2027, 0, 12)
const flashIn2027 = { fromMs: Date.UTC(2027, 0, 1), rates: [1.5, 7.5, 0.15] as TokenRates }
const geminiModels: [id: string, levels: string[], rates: GeminiRates][] = [
  ["gemini-4-hydrogen", ["low", "medium", "high", "xhigh"], { standard: [1.5, 7.5, 0.075], cacheWritesFromMs: gemini4CacheWrites }],
  ["gemini-4-neon", ["low", "medium", "high", "xhigh"], { standard: [3, 15, 0.15], cacheWritesFromMs: gemini4CacheWrites }],
  ["gemini-4-carbon", ["low", "medium", "high"], { standard: [4, 20, 0.2], cacheWritesFromMs: gemini4CacheWrites }],
  ["gemini-4-argon", ["low", "medium", "high"], { standard: [4, 20, 0.2], cacheWritesFromMs: gemini4CacheWrites }],
  ["gemini-3.8-flash", ["low", "medium", "high"], { standard: [0.75, 3.75, 0.075], change: flashIn2027 }],
  ["gemini-3.6-flash", ["low", "medium", "high"], { standard: [0.75, 3.75, 0.075], change: flashIn2027 }],
]
const antigravity = new Map<string, GeminiRates>(
  geminiModels.flatMap(([id, levels, rates]) => [id, ...levels.map((level) => `${id}-${level}`)].map((name) => [name, rates] as const)),
)

export function antigravityRates(model: string, ms: number) {
  const entry = antigravity.get(model)
  if (!entry) return
  const [input, output, read] = entry.change && ms >= entry.change.fromMs ? entry.change.rates : entry.standard
  return { input, output, read, cacheWritesUnlogged: entry.cacheWritesFromMs !== undefined && ms >= entry.cacheWritesFromMs }
}
