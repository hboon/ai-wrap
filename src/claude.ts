import { jsonRecords, newLineStats, num, obj, str, timeMs } from "./lines.ts"
import type { Period } from "./time.ts"
import { addLineStats, emptySourceStats, emptyTokens, inPeriod, type Adapter, type ProviderResult } from "./usage.ts"

interface Request {
  ms: number
  input: number
  output: number
  cacheCreation: number
  cacheRead: number
  cacheKnown: boolean
}

const MARKERS = ['"type":"assistant"', '"type":"user"', '"type": "assistant"', '"type": "user"']

/**
 * Claude Code transcripts: `<config>/projects/<project>/<session>.jsonl`, with subagent transcripts in
 * `<session>/subagents/agent-*.jsonl`. Assistant records carry Anthropic `message.usage`. A streamed
 * response is written as several records sharing `message.id`; they are merged with the largest value
 * per field, because output grows while streaming. Copies in forked, resumed or mirrored transcripts
 * share the same IDs, so each response counts once.
 */
export function claudeAdapter(period: Period): Adapter {
  const requests = new Map<string, Request>()
  const sessions = new Map<string, number>()
  const stats = emptySourceStats()

  async function readFile(path: string, size: number) {
    stats.files++
    stats.bytes += size
    const lineStats = newLineStats()
    let usageInFile = false
    for await (const record of jsonRecords(path, MARKERS, lineStats)) {
      const type = record.type
      if (type !== "assistant" && type !== "user") continue
      const ms = timeMs(record.timestamp)
      if (ms === undefined) continue
      const sessionID = str(record.sessionId)
      if (sessionID && record.isSidechain !== true) {
        const known = sessions.get(sessionID)
        if (known === undefined || ms < known) sessions.set(sessionID, ms)
      }
      if (type !== "assistant" || record.isApiErrorMessage === true) continue
      const message = obj(record.message)
      const usage = obj(message?.usage)
      if (!message || !usage || message.model === "<synthetic>") continue
      const input = num(usage.input_tokens)
      const output = num(usage.output_tokens)
      if (input === undefined && output === undefined) continue
      const cacheCreation = num(usage.cache_creation_input_tokens)
      const cacheRead = num(usage.cache_read_input_tokens)
      usageInFile = true
      stats.usageRecords++
      // Streamed records of one response share these IDs. Without either, copies cannot be told apart, so skip.
      const key = str(message.id) ? `m:${message.id}` : str(record.requestId) ? `r:${record.requestId}` : undefined
      if (!key) {
        stats.unidentifiedRecords++
        continue
      }
      const next: Request = {
        ms,
        input: input ?? 0,
        output: output ?? 0,
        cacheCreation: cacheCreation ?? 0,
        cacheRead: cacheRead ?? 0,
        cacheKnown: cacheRead !== undefined,
      }
      const existing = requests.get(key)
      if (!existing) {
        requests.set(key, next)
        continue
      }
      stats.duplicateRecords++
      existing.ms = Math.min(existing.ms, next.ms)
      existing.input = Math.max(existing.input, next.input)
      existing.output = Math.max(existing.output, next.output)
      existing.cacheCreation = Math.max(existing.cacheCreation, next.cacheCreation)
      existing.cacheRead = Math.max(existing.cacheRead, next.cacheRead)
      existing.cacheKnown = existing.cacheKnown || next.cacheKnown
    }
    addLineStats(stats.lines, lineStats)
    if (lineStats.readError) stats.unreadableFiles++
    if (usageInFile) stats.filesWithUsage++
  }

  function summarize(): ProviderResult {
    const tokens = emptyTokens()
    let firstUsageMs: number | null = null
    let lastUsageMs: number | null = null
    for (const request of requests.values()) {
      if (!inPeriod(request.ms, period)) {
        stats.outsidePeriodRecords++
        continue
      }
      // Anthropic input = uncached input + cache writes + cache reads.
      const input = request.input + request.cacheCreation + request.cacheRead
      tokens.input += input
      tokens.output += request.output
      if (request.cacheKnown) {
        tokens.cacheRead += request.cacheRead
        tokens.cacheKnownInput += input
      }
      firstUsageMs = firstUsageMs === null ? request.ms : Math.min(firstUsageMs, request.ms)
      lastUsageMs = lastUsageMs === null ? request.ms : Math.max(lastUsageMs, request.ms)
    }
    return { tokens, firstUsageMs, lastUsageMs, sessionStarts: [...sessions.values()], stats }
  }

  return { readFile, summarize }
}
