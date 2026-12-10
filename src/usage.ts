import { newLineStats, type LineStats } from "./lines.ts"
import type { Period } from "./time.ts"
import type { PricingTotals } from "./pricing.ts"

export interface Tokens {
  /** All input tokens, including cache reads and writes. */
  input: number
  output: number
  cacheRead: number
  /** Input on records that report cache reads, the denominator for the cache share. */
  cacheKnownInput: number
  /** Reported reasoning tokens. Already part of output; never added to totals. */
  reasoning: number
}

export function emptyTokens(): Tokens {
  return { input: 0, output: 0, cacheRead: 0, cacheKnownInput: 0, reasoning: 0 }
}

export function addTokens(into: Tokens, add: Tokens) {
  into.input += add.input
  into.output += add.output
  into.cacheRead += add.cacheRead
  into.cacheKnownInput += add.cacheKnownInput
  into.reasoning += add.reasoning
}

export interface SourceStats {
  files: number
  bytes: number
  filesWithUsage: number
  unreadableFiles: number
  unsupportedFiles: number
  lines: LineStats
  usageRecords: number
  duplicateRecords: number
  outsidePeriodRecords: number
  replayedRecords: number
  unidentifiedRecords: number
}

export function emptySourceStats(): SourceStats {
  return {
    files: 0,
    bytes: 0,
    filesWithUsage: 0,
    unreadableFiles: 0,
    unsupportedFiles: 0,
    lines: newLineStats(),
    usageRecords: 0,
    duplicateRecords: 0,
    outsidePeriodRecords: 0,
    replayedRecords: 0,
    unidentifiedRecords: 0,
  }
}

export function addLineStats(into: LineStats, add: LineStats) {
  into.lines += add.lines
  into.corrupt += add.corrupt
  into.truncatedTail += add.truncatedTail
  into.oversized += add.oversized
}

/** Usage within the period, plus every top-level session start seen so far (filtered later). */
export interface ProviderResult {
  tokens: Tokens
  pricing: PricingTotals
  /** Instants of usage records inside the period, for first/last observed dates. */
  firstUsageMs: number | null
  lastUsageMs: number | null
  sessionStarts: number[]
  stats: SourceStats
}

export interface Adapter {
  readFile(path: string, size: number): Promise<void>
  summarize(): ProviderResult
}

export function inPeriod(ms: number, period: Period): boolean {
  return ms >= period.startMs && ms < period.endMs
}
