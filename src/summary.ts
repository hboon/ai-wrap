import { dateKey, localParts, proseDate, type Period } from "./time.ts"
import { inPeriod, type ProviderResult, type SourceStats } from "./usage.ts"
import type { Provider } from "./roots.ts"
import { summarizePricing, type PricingSummary } from "./pricing.ts"

export const SUMMARY_SCHEMA = "ai-wrap.summary/1"

/** Notes about the API-rate estimate, left out with the estimate itself. */
export const PRICING_NOTES = [
  "Antigravity Gemini models and their thinking levels (like gemini-4-hydrogen-low) are valued at Google's Standard paid Gemini API rates for the same model. Antigravity plans include usage in a quota, so this is not money spent.",
  "Some Antigravity usage is counted but not priced: Claude models (their cache writes are not logged), models without a published API rate, or steps missing a token count.",
]

export const PROVIDER_NAMES: Record<Provider, string> = { claude: "Claude Code", codex: "Codex", antigravity: "Antigravity" }

export interface ProviderSummary {
  provider: Provider
  name: string
  roots: number
  sessions: number
  input: number
  output: number
  cacheRead: number
  cacheKnownInput: number
  /** Reported reasoning tokens (part of output), or null when the logs do not record them. */
  reasoning: number | null
  /** Deduplicated model tool-call requests, or null when this source's adapter does not read them. */
  toolRequests: number | null
  /** First and last local dates with a usage record or session start in the period. */
  firstDate: string | null
  lastDate: string | null
  /** True when this source starts well after the other one, so its numbers cover a shorter window. */
  partial: boolean
  stats: SourceStats
  pricing: PricingSummary
}

export interface Summary {
  schema: typeof SUMMARY_SCHEMA
  synthetic: boolean
  year: number
  timeZone: string
  yearToDate: boolean
  generatedAt: string
  firstDate: string | null
  lastDate: string | null
  providers: ProviderSummary[]
  sessions: number
  input: number
  output: number
  /** Input plus output. Cache reads are part of input and reasoning is part of output. */
  totalTokens: number
  cacheRead: number
  cacheKnownInput: number
  /** Share of cache-known input read from cache, as a whole percent; null when nothing reports cache reads. */
  cachePercent: number | null
  /** Session starts per local hour, 0-23. */
  hours: number[]
  activeDays: number
  /** Local hour with the most session starts; null with fewer than 5 starts or a tie. */
  peakHour: number | null
  notes: string[]
  pricing: PricingSummary | null
}

export function usedProviders(summary: Summary): ProviderSummary[] {
  return summary.providers.filter((p) => p.sessions > 0 || p.input > 0 || p.output > 0)
}

/** Days a source may start after the other before it is flagged as covering a shorter window. */
export const PARTIAL_GAP_DAYS = 14
/** Claude Code's default transcript retention is 30 days; history that starts this recently suggests cleanup. */
const RETENTION_HINT_DAYS = 40

export function cachePercent(cacheRead: number, known: number): number | null {
  if (known <= 0) return null
  const share = (cacheRead / known) * 100
  let rounded = Math.round(share)
  if (rounded >= 100 && cacheRead < known) rounded = 99
  if (rounded <= 0 && cacheRead > 0) rounded = 1
  return rounded
}

function dayIndex(key: string): number {
  const [y, m, d] = key.split("-").map(Number)
  return Date.UTC(y, m - 1, d) / 86_400_000
}

export interface ProviderInput {
  provider: Provider
  roots: number
  result: ProviderResult
}

export function buildSummary(inputs: ProviderInput[], period: Period, nowMs: number): Summary {
  const hours = Array<number>(24).fill(0)
  const activeDates = new Set<string>()
  const providers: ProviderSummary[] = []

  for (const { provider, roots, result } of inputs) {
    let first: string | null = null
    let last: string | null = null
    const see = (ms: number) => {
      const key = dateKey(localParts(ms, period.timeZone))
      if (first === null || key < first) first = key
      if (last === null || key > last) last = key
    }
    let sessions = 0
    for (const ms of result.sessionStarts) {
      if (!inPeriod(ms, period)) continue
      sessions++
      const parts = localParts(ms, period.timeZone)
      hours[parts.hour]++
      activeDates.add(dateKey(parts))
      see(ms)
    }
    if (result.firstUsageMs !== null) see(result.firstUsageMs)
    if (result.lastUsageMs !== null) see(result.lastUsageMs)
    providers.push({
      provider,
      name: PROVIDER_NAMES[provider],
      roots,
      sessions,
      input: result.tokens.input,
      output: result.tokens.output,
      cacheRead: result.tokens.cacheRead,
      cacheKnownInput: result.tokens.cacheKnownInput,
      reasoning: result.reasoningReported === false ? null : result.tokens.reasoning,
      toolRequests: result.toolRequests ?? null,
      firstDate: first,
      lastDate: last,
      partial: false,
      stats: result.stats,
      pricing: summarizePricing([result.pricing]),
    })
  }

  const withData = providers.filter((p) => p.firstDate !== null)
  const firstDate = withData.map((p) => p.firstDate!).sort()[0] ?? null
  const lastDate = withData.map((p) => p.lastDate!).sort().at(-1) ?? null
  const notes: string[] = []
  if (firstDate && withData.length > 1) {
    for (const p of withData) {
      if (dayIndex(p.firstDate!) - dayIndex(firstDate) > PARTIAL_GAP_DAYS) {
        p.partial = true
        notes.push(`${p.name} logs on this machine start ${proseDate(p.firstDate!)}, so its numbers cover a shorter window.`)
      }
    }
  }
  const today = dayIndex(dateKey(localParts(nowMs, period.timeZone)))
  const claude = providers.find((p) => p.provider === "claude" && p.firstDate !== null)
  if (claude && period.yearToDate && today - dayIndex(claude.firstDate!) <= RETENTION_HINT_DAYS) {
    notes.push("Claude Code removes local transcripts after 30 days by default (the cleanupPeriodDays setting), so older Claude Code sessions may be missing.")
  }

  const antigravity = providers.find((p) => p.provider === "antigravity" && (p.input > 0 || p.output > 0))
  if (antigravity) {
    notes.push("Antigravity input includes cache reads, which its CLI reports beside input, so totals are higher than the CLI's own. Its saved logs do not record thinking tokens.")
    if (antigravity.pricing.pricedRecords > 0) notes.push(PRICING_NOTES[0])
    if (antigravity.pricing.unpricedRecords > 0) notes.push(PRICING_NOTES[1])
  }

  const sum = (pick: (p: ProviderSummary) => number) => providers.reduce((total, p) => total + pick(p), 0)
  const sessions = sum((p) => p.sessions)
  const input = sum((p) => p.input)
  const output = sum((p) => p.output)
  const cacheRead = sum((p) => p.cacheRead)
  const cacheKnownInput = sum((p) => p.cacheKnownInput)
  const max = Math.max(...hours)
  const peakHour = sessions >= 5 && hours.filter((count) => count === max).length === 1 ? hours.indexOf(max) : null

  return {
    schema: SUMMARY_SCHEMA,
    synthetic: false,
    year: period.year,
    timeZone: period.timeZone,
    yearToDate: period.yearToDate,
    generatedAt: new Date(nowMs).toISOString(),
    firstDate,
    lastDate,
    providers,
    sessions,
    input,
    output,
    totalTokens: input + output,
    cacheRead,
    cacheKnownInput,
    cachePercent: cachePercent(cacheRead, cacheKnownInput),
    hours,
    activeDays: activeDates.size,
    peakHour,
    notes,
    pricing: summarizePricing(inputs.map(({ result }) => result.pricing)),
  }
}

/** The summary without per-source diagnostics, for `--json`. Holds no paths, IDs or log text. */
export function publicSummary(summary: Summary) {
  return {
    ...summary,
    providers: summary.providers.map(({ stats, pricing, ...rest }) => ({
      ...rest,
      ...(summary.pricing ? { pricing } : {}),
      files: stats.files,
      filesWithUsage: stats.filesWithUsage,
      skippedLines: stats.lines.corrupt + stats.lines.oversized,
      truncatedTails: stats.lines.truncatedTail,
      unreadableFiles: stats.unreadableFiles,
      unsupportedFiles: stats.unsupportedFiles,
      duplicateRecords: stats.duplicateRecords,
      incompleteRecords: stats.incompleteRecords,
      conflictingRecords: stats.conflictingRecords,
    })),
  }
}
