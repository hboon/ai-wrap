import { grouped } from "./format.ts"
import { num, obj, str } from "./lines.ts"
import { antigravityRates, claudeRates, codexRates } from "./rates.ts"

export const PRICE_AS_OF = "2026-12-12"

interface Quote {
  picodollars: bigint
  assumedStandardTier?: boolean
  assumedFiveMinuteWrite?: boolean
  assumedThirtyMinuteWrite?: boolean
  unknownCodexWrites?: boolean
  unrecordedThinking?: boolean
  unloggedCacheWrites?: boolean
}

export interface PricingTotals {
  picodollars: bigint
  pricedRecords: number
  unpricedRecords: number
  pricedTokens: number
  unpricedTokens: number
  assumedStandardTierRecords: number
  assumedFiveMinuteWriteRecords: number
  assumedThirtyMinuteWriteRecords: number
  unknownCodexWriteRecords: number
  /** Priced records whose logs omit billable thinking tokens, so the estimate leaves them out. */
  unrecordedThinkingRecords: number
  /** Priced records from when paid cache writes apply but the logs carry no write count. */
  unloggedCacheWriteRecords: number
}

export function emptyPricing(): PricingTotals {
  return {
    picodollars: 0n, pricedRecords: 0, unpricedRecords: 0, pricedTokens: 0, unpricedTokens: 0,
    assumedStandardTierRecords: 0, assumedFiveMinuteWriteRecords: 0, assumedThirtyMinuteWriteRecords: 0,
    unknownCodexWriteRecords: 0, unrecordedThinkingRecords: 0, unloggedCacheWriteRecords: 0,
  }
}

export function recordPrice(totals: PricingTotals, tokens: number, quote: Quote | undefined) {
  if (!quote) {
    totals.unpricedRecords++
    totals.unpricedTokens += tokens
    return
  }
  totals.pricedRecords++
  totals.pricedTokens += tokens
  totals.picodollars += quote.picodollars
  if (quote.assumedStandardTier) totals.assumedStandardTierRecords++
  if (quote.assumedFiveMinuteWrite) totals.assumedFiveMinuteWriteRecords++
  if (quote.assumedThirtyMinuteWrite) totals.assumedThirtyMinuteWriteRecords++
  if (quote.unknownCodexWrites) totals.unknownCodexWriteRecords++
  if (quote.unrecordedThinking) totals.unrecordedThinkingRecords++
  if (quote.unloggedCacheWrites) totals.unloggedCacheWriteRecords++
}

function charge(tokens: number, usdPerMillion: number): bigint {
  return BigInt(tokens) * BigInt(Math.round(usdPerMillion * 1_000_000))
}

export function longCacheWrite(details: unknown, total: number | undefined, shortKey: string, longKey: string): number | null | undefined {
  if (details == null) return undefined
  const split = obj(details)
  const short = num(split?.[shortKey])
  const long = num(split?.[longKey])
  if (short !== undefined && long !== undefined && Number.isSafeInteger(short) && Number.isSafeInteger(long) && short + long === total) return long
  return null
}

// A missing field can be filled by another copy. Contradictory metadata cannot.
export function mergePriceField<T>(a: T | null | undefined, b: T | null | undefined): T | null | undefined {
  if (a === undefined) return b
  if (b === undefined || a === b) return a
  return null
}

export function priceText(value: unknown): string | null | undefined {
  return value == null ? undefined : str(value) ?? null
}

export function claudePrice(
  model: string | null | undefined,
  input: number | undefined, output: number | undefined, read: number | undefined, write: number | undefined,
  oneHourWrite: number | null | undefined,
  tier: string | null | undefined, speed: string | null | undefined, geography: string | null | undefined,
): Quote | undefined {
  if (!model || input === undefined || output === undefined || read === undefined || write === undefined) return
  if (![input, output, read, write].every(Number.isSafeInteger) || oneHourWrite === null || (oneHourWrite ?? 0) > write) return
  if (tier === null || speed === null || geography === null) return
  const rates = claudeRates(model, input + read + write, tier, speed, geography)
  if (!rates) return
  const long = oneHourWrite ?? 0
  return {
    picodollars: charge(input, rates.input) + charge(output, rates.output) + charge(read, rates.read)
      + charge(write - long, rates.shortWrite) + charge(long, rates.longWrite),
    assumedStandardTier: tier === undefined && speed === undefined,
    assumedFiveMinuteWrite: write > 0 && oneHourWrite === undefined,
  }
}

export function codexPrice(
  model: string | null | undefined, input: number, output: number, cached: number | null | undefined, tier: string | null | undefined,
  write: number | null | undefined, longWrite?: number | null,
): Quote | undefined {
  if (!model || tier === null || cached === null || (input > 0 && cached === undefined) || (cached ?? 0) > input) return
  const reads = cached ?? 0
  const writes = write ?? 0
  if (write === null || longWrite === null || ![input, output, reads, writes].every(Number.isSafeInteger) || reads + writes > input) return
  const long = longWrite ?? 0
  if (!Number.isSafeInteger(long) || long < 0 || long > writes) return
  const rates = codexRates(model, input, tier)
  if (!rates) return
  return {
    picodollars: charge(input - reads - writes, rates.input) + charge(reads, rates.read)
      + charge(writes - long, rates.shortWrite) + charge(long, rates.longWrite) + charge(output, rates.output),
    assumedStandardTier: tier === undefined,
    assumedThirtyMinuteWrite: writes > 0 && longWrite === undefined && rates.shortWrite !== rates.input,
    unknownCodexWrites: write === undefined && input > reads && rates.shortWrite !== rates.input,
  }
}

/**
 * Antigravity reports uncached input and cache reads separately, so each is charged once at its own rate.
 * The API bills thinking as output, but saved logs omit thinking tokens; the quote leaves them out and says so.
 */
export function antigravityPrice(model: string | undefined, input: number | undefined, output: number | undefined, read: number | undefined, ms: number): Quote | undefined {
  if (!model || input === undefined || output === undefined || read === undefined) return
  const rates = antigravityRates(model, ms)
  if (!rates) return
  return {
    picodollars: charge(input, rates.input) + charge(read, rates.read) + charge(output, rates.output),
    unrecordedThinking: true,
    unloggedCacheWrites: rates.cacheWritesUnlogged,
  }
}

export interface PricingSummary extends Omit<PricingTotals, "picodollars"> {
  asOf: typeof PRICE_AS_OF
  basis: "api-rate-equivalent"
  currency: "USD"
  /** Decimal US dollars rounded to cents after summing all priced requests. */
  amountUSD: string | null
}

const PICODOLLARS_PER_CENT = 10_000_000_000n

export function summarizePricing(totals: PricingTotals[]): PricingSummary {
  const sum = emptyPricing()
  for (const total of totals) {
    sum.picodollars += total.picodollars
    sum.pricedRecords += total.pricedRecords
    sum.unpricedRecords += total.unpricedRecords
    sum.pricedTokens += total.pricedTokens
    sum.unpricedTokens += total.unpricedTokens
    sum.assumedStandardTierRecords += total.assumedStandardTierRecords
    sum.assumedFiveMinuteWriteRecords += total.assumedFiveMinuteWriteRecords
    sum.assumedThirtyMinuteWriteRecords += total.assumedThirtyMinuteWriteRecords
    sum.unknownCodexWriteRecords += total.unknownCodexWriteRecords
    sum.unrecordedThinkingRecords += total.unrecordedThinkingRecords
    sum.unloggedCacheWriteRecords += total.unloggedCacheWriteRecords
  }
  const { picodollars, ...coverage } = sum
  const cents = (picodollars + PICODOLLARS_PER_CENT / 2n) / PICODOLLARS_PER_CENT
  const usable = coverage.pricedTokens > 0 || (coverage.pricedRecords > 0 && coverage.unpricedRecords === 0)
  return {
    asOf: PRICE_AS_OF,
    basis: "api-rate-equivalent",
    currency: "USD",
    amountUSD: usable ? `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}` : null,
    ...coverage,
  }
}

export function usd(amount: string | null, progress = 1): string {
  if (amount === null) return "—"
  const cents = BigInt(amount.replace(".", ""))
  const scale = 1_000_000n
  const centsPerDollar = 100n * scale
  const dollars = (cents * BigInt(Math.round(progress * Number(scale))) + centsPerDollar / 2n) / centsPerDollar
  return `$${dollars.toLocaleString("en-US")}`
}

export function pricingLines(pricing: PricingSummary): string[] {
  const value = pricing.amountUSD === null ? "API-rate estimate unavailable"
    : `${usd(pricing.amountUSD)} ${pricing.unpricedRecords > 0 ? "subtotal " : ""}at API rates`
  const assumptions = [
    pricing.assumedStandardTierRecords > 0 && `Standard rates used when the tier was missing (${grouped(pricing.assumedStandardTierRecords)} records).`,
    pricing.assumedFiveMinuteWriteRecords > 0 && `5-minute Claude cache writes assumed where the duration was missing (${grouped(pricing.assumedFiveMinuteWriteRecords)} records).`,
    pricing.assumedThirtyMinuteWriteRecords > 0 && `30-minute Codex cache writes assumed where the duration was missing (${grouped(pricing.assumedThirtyMinuteWriteRecords)} records).`,
    pricing.unknownCodexWriteRecords > 0 && `Codex input without a paid cache-write breakdown valued at the uncached rate (${grouped(pricing.unknownCodexWriteRecords)} records).`,
    pricing.unrecordedThinkingRecords > 0 && `Antigravity thinking tokens are not in its logs, so the estimate leaves them out (${grouped(pricing.unrecordedThinkingRecords)} records).`,
    pricing.unloggedCacheWriteRecords > 0 && `Gemini 4 cache writes are billed from January 12, 2027 but are not in Antigravity logs, so the estimate leaves them out (${grouped(pricing.unloggedCacheWriteRecords)} records).`,
  ].filter((line): line is string => typeof line === "string")
  return [
    `${value} (USD estimate, ${pricing.asOf} snapshot).`,
    `${grouped(pricing.pricedTokens)} tokens priced across ${grouped(pricing.pricedRecords)} records. ${grouped(pricing.unpricedTokens)} tokens unpriced across ${grouped(pricing.unpricedRecords)} records.`,
    "API token equivalent only. Excludes invoices, subscriptions, historical charges and savings.",
    ...assumptions,
  ]
}
