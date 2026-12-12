import { basename, dirname } from "node:path"
import { jsonRecords, newLineStats, num, obj, str, timeMs } from "./lines.ts"
import { antigravityPrice, emptyPricing, recordPrice } from "./pricing.ts"
import type { Period } from "./time.ts"
import { addLineStats, emptySourceStats, emptyTokens, inPeriod, type Adapter, type ProviderResult } from "./usage.ts"

// Projected step rows carry these values. Content-only lines never contain them and are not parsed.
const MARKERS = ['"PLANNER_RESPONSE"', '"USER_INPUT"']

interface Step {
  ms: number | undefined
  /** Uncached prompt tokens. Antigravity reports cache reads separately, not as part of this count. */
  input: number | undefined
  output: number | undefined
  cacheRead: number | undefined
  model: string | undefined
  tools: number
  /** The same step appeared with different values, so neither copy can be trusted. */
  conflict: boolean
}

function stepSignature(step: Step): string {
  return JSON.stringify([step.ms, step.input, step.output, step.cacheRead, step.model, step.tools])
}

/** Conversation ID from `<brain>/<id>/.system_generated/logs/transcript.jsonl`, else the file's folder. */
export function antigravityConversation(path: string): string {
  const logs = dirname(path)
  const generated = dirname(logs)
  if (basename(logs) === "logs" && basename(generated) === ".system_generated") return `id:${basename(dirname(generated))}`
  return `dir:${logs}`
}

/**
 * Antigravity CLI transcripts: `~/.gemini/antigravity-cli/brain/<conversation>/.system_generated/logs/`
 * `transcript.jsonl` (file listing prefers it over the identical `transcript_full.jsonl`). Each completed
 * MODEL `PLANNER_RESPONSE` step carries one model call's `input_tokens`, `output_tokens` and
 * `cache_read_tokens`, its `model` and `created_at`. Steps count once per conversation and step index,
 * so copies in another root do not double count. Thinking tokens only appear in the live stream and are
 * never invented here. A completed explicit `USER_INPUT` at step 0 is the session start.
 */
export function antigravityAdapter(period: Period): Adapter {
  const steps = new Map<string, Step>()
  const unfinished = new Map<string, number | undefined>()
  const sessions = new Map<string, number>()
  const stats = emptySourceStats()

  async function readFile(path: string, size: number) {
    stats.files++
    stats.bytes += size
    const conversation = antigravityConversation(path)
    const lineStats = newLineStats()
    let usageInFile = false
    for await (const record of jsonRecords(path, MARKERS, lineStats)) {
      const index = record.step_index
      if (typeof index !== "number" || !Number.isSafeInteger(index) || index < 0) continue
      if (index === 0 && record.type === "USER_INPUT" && record.source === "USER_EXPLICIT" && record.status === "DONE") {
        const ms = timeMs(record.created_at)
        if (ms !== undefined) {
          const known = sessions.get(conversation)
          if (known === undefined || ms < known) sessions.set(conversation, ms)
        }
        continue
      }
      if (record.type !== "PLANNER_RESPONSE" || record.source !== "MODEL") continue
      const key = `${conversation}#${index}`
      if (record.status !== "DONE") {
        if (!unfinished.has(key)) unfinished.set(key, timeMs(record.created_at))
        continue
      }
      usageInFile = true
      stats.usageRecords++
      const calls = record.tool_calls
      const next: Step = {
        ms: timeMs(record.created_at),
        input: safeCount(record.input_tokens),
        output: safeCount(record.output_tokens),
        cacheRead: safeCount(record.cache_read_tokens),
        model: str(record.model),
        tools: Array.isArray(calls) ? calls.filter((call) => str(obj(call)?.name) !== undefined).length : 0,
        conflict: false,
      }
      const existing = steps.get(key)
      if (!existing) {
        steps.set(key, next)
        continue
      }
      stats.duplicateRecords++
      if (stepSignature(existing) !== stepSignature(next)) existing.conflict = true
    }
    addLineStats(stats.lines, lineStats)
    if (lineStats.readError) stats.unreadableFiles++
    if (usageInFile) stats.filesWithUsage++
  }

  function summarize(): ProviderResult {
    const tokens = emptyTokens()
    const pricing = emptyPricing()
    let toolRequests = 0
    let firstUsageMs: number | null = null
    let lastUsageMs: number | null = null
    for (const [key, ms] of unfinished) if (!steps.has(key) && (ms === undefined || inPeriod(ms, period))) stats.incompleteRecords++
    for (const step of steps.values()) {
      if (step.conflict) {
        stats.conflictingRecords++
        continue
      }
      if (step.ms === undefined) {
        stats.incompleteRecords++
        continue
      }
      if (!inPeriod(step.ms, period)) {
        stats.outsidePeriodRecords++
        continue
      }
      toolRequests += step.tools
      // Cache reads sit beside the uncached count, so the prompt is their sum. A missing count stays out.
      const prompt = step.input === undefined ? undefined : step.input + (step.cacheRead ?? 0)
      if (step.input === undefined || step.output === undefined || step.cacheRead === undefined) stats.incompleteRecords++
      if (prompt !== undefined) tokens.input += prompt
      if (step.output !== undefined) tokens.output += step.output
      if (step.input !== undefined && step.cacheRead !== undefined) {
        tokens.cacheRead += step.cacheRead
        tokens.cacheKnownInput += prompt!
      }
      recordPrice(pricing, (prompt ?? 0) + (step.output ?? 0), antigravityPrice(step.model, step.input, step.output, step.cacheRead, step.ms))
      firstUsageMs = firstUsageMs === null ? step.ms : Math.min(firstUsageMs, step.ms)
      lastUsageMs = lastUsageMs === null ? step.ms : Math.max(lastUsageMs, step.ms)
    }
    return { tokens, pricing, firstUsageMs, lastUsageMs, sessionStarts: [...sessions.values()], stats, reasoningReported: false, toolRequests }
  }

  return { readFile, summarize }
}

function safeCount(value: unknown): number | undefined {
  const count = num(value)
  return count !== undefined && Number.isSafeInteger(count) ? count : undefined
}
