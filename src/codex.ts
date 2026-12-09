import { compression, jsonRecords, newLineStats, num, obj, str, timeMs, zstdSupported } from "./lines.ts"
import type { Period } from "./time.ts"
import { addLineStats, emptySourceStats, emptyTokens, inPeriod, type Adapter, type ProviderResult, type Tokens } from "./usage.ts"

const MARKERS = ['"session_meta"', '"token_count"', '"token_usage_record"']

interface Usage {
  input: number
  cached: number | undefined
  output: number
  reasoning: number
}

function readUsage(value: unknown): Usage | undefined {
  const usage = obj(value)
  if (!usage) return undefined
  const input = num(usage.input_tokens)
  const output = num(usage.output_tokens)
  if (input === undefined || output === undefined) return undefined
  return { input, output, cached: num(usage.cached_input_tokens), reasoning: num(usage.reasoning_output_tokens) ?? 0 }
}

function sameUsage(a: Usage, b: Usage): boolean {
  return a.input === b.input && a.cached === b.cached && a.output === b.output && a.reasoning === b.reasoning
}

function decreased(next: Usage, previous: Usage): boolean {
  return next.input < previous.input || next.output < previous.output || (next.cached ?? 0) < (previous.cached ?? 0) || next.reasoning < previous.reasoning
}

function minus(next: Usage, previous: Usage): Usage {
  return {
    input: next.input - previous.input,
    output: next.output - previous.output,
    cached: next.cached === undefined || previous.cached === undefined ? undefined : next.cached - previous.cached,
    reasoning: next.reasoning - previous.reasoning,
  }
}

function usageKey(usage: Usage): string {
  return `${usage.input},${usage.cached ?? "-"},${usage.output},${usage.reasoning}`
}

/**
 * Codex rollouts: `<codex home>/sessions/YYYY/MM/DD/rollout-*.jsonl[.zst]` and `archived_sessions/`.
 *
 * Newer rollouts write `token_usage_record` lines with one response's usage and a `response_id`;
 * those are counted once per response ID. Older ones only write `event_msg` `token_count` snapshots
 * with a cumulative `total_token_usage`; those are counted as the increase over the previous
 * snapshot in the same file, skipping repeats and falling back to `last_token_usage` after a reset or
 * when there is no earlier snapshot. When a file switches to `token_usage_record` part way through,
 * snapshots after the first record, and a snapshot directly followed by records with the same usage, are ignored. Subagent rollouts replay the parent's history before
 * `subagent_history_start_ordinal`; replayed lines only serve as a baseline. Forks can replay snapshots
 * without that marker, so a snapshot seen in another file (same time and totals) is not counted twice.
 */
export function codexAdapter(period: Period): Adapter {
  const tokens = emptyTokens()
  const responses = new Set<string>()
  const snapshots = new Set<string>()
  const sessions = new Map<string, number>()
  const stats = emptySourceStats()
  let firstUsageMs: number | null = null
  let lastUsageMs: number | null = null

  function count(usage: Usage, ms: number) {
    stats.usageRecords++
    if (!inPeriod(ms, period)) {
      stats.outsidePeriodRecords++
      return
    }
    const add: Tokens = { input: usage.input, output: usage.output, cacheRead: 0, cacheKnownInput: 0, reasoning: usage.reasoning }
    if (usage.cached !== undefined) {
      add.cacheRead = Math.min(usage.cached, usage.input)
      add.cacheKnownInput = usage.input
    }
    tokens.input += add.input
    tokens.output += add.output
    tokens.cacheRead += add.cacheRead
    tokens.cacheKnownInput += add.cacheKnownInput
    tokens.reasoning += add.reasoning
    firstUsageMs = firstUsageMs === null ? ms : Math.min(firstUsageMs, ms)
    lastUsageMs = lastUsageMs === null ? ms : Math.max(lastUsageMs, ms)
  }

  async function readFile(path: string, size: number) {
    stats.files++
    stats.bytes += size
    if (compression(path) === "zstd" && !zstdSupported()) {
      stats.unsupportedFiles++
      return
    }
    const lineStats = newLineStats()
    // Usage lines are small, so one file's worth is held in memory. That lets the session_meta
    // (replay marker) and the file's usage records be known before any snapshot is counted.
    const lines: { type: unknown; payload: Record<string, unknown>; ordinal: number | undefined; ms: number | undefined }[] = []
    let meta: { payload: Record<string, unknown>; ms: number | undefined } | undefined
    for await (const record of jsonRecords(path, MARKERS, lineStats)) {
      const payload = obj(record.payload)
      if (!payload) continue
      if (record.type === "session_meta") {
        meta ??= { payload, ms: timeMs(payload.timestamp) ?? timeMs(record.timestamp) }
        continue
      }
      lines.push({ type: record.type, payload, ordinal: num(record.ordinal), ms: timeMs(record.timestamp) })
    }
    addLineStats(stats.lines, lineStats)
    if (lineStats.readError) stats.unreadableFiles++

    const historyStart = meta ? num(meta.payload.subagent_history_start_ordinal) ?? -1 : -1
    if (meta) {
      const source = meta.payload.source
      const subagent = obj(source)?.subagent !== undefined || source === "subagent" || str(meta.payload.parent_thread_id) !== undefined
      const id = str(meta.payload.id)
      if (!subagent && id && meta.ms !== undefined) {
        const known = sessions.get(id)
        if (known === undefined || meta.ms < known) sessions.set(id, meta.ms)
      }
    }
    const isReplayed = (ordinal: number | undefined) => historyStart >= 0 && ordinal !== undefined && ordinal < historyStart

    // A snapshot followed directly by usage records (before the next snapshot) can describe the same
    // response or turn. It is skipped when its own usage equals the first record or the records' sum.
    const coveredSnapshots = new Set<number>()
    lines.forEach((line, index) => {
      if (line.type !== "event_msg" || line.payload.type !== "token_count" || isReplayed(line.ordinal)) return
      const last = readUsage(obj(line.payload.info)?.last_token_usage)
      if (!last) return
      const following: Usage[] = []
      for (let at = index + 1; at < lines.length; at++) {
        const next = lines[at]
        if (next.type === "event_msg" && next.payload.type === "token_count" && obj(next.payload.info)) break
        if (next.type !== "token_usage_record" || isReplayed(next.ordinal)) continue
        const usage = readUsage(next.payload.usage)
        if (usage) following.push(usage)
      }
      if (following.length === 0) return
      const sumInput = following.reduce((total, u) => total + u.input, 0)
      const sumOutput = following.reduce((total, u) => total + u.output, 0)
      const first = following[0]
      if ((last.input === first.input && last.output === first.output) || (last.input === sumInput && last.output === sumOutput)) coveredSnapshots.add(index)
    })

    let recordMode = false
    let previous: Usage | undefined
    let usageInFile = false
    for (const [index, { type, payload, ordinal, ms }] of lines.entries()) {
      if (ms === undefined) continue
      const replayed = isReplayed(ordinal)

      if (type === "token_usage_record") {
        const usage = readUsage(payload.usage)
        if (!usage) continue
        usageInFile = true
        if (replayed) {
          stats.replayedRecords++
          continue
        }
        recordMode = true
        const id = str(payload.response_id) ?? `${str(payload.thread_id)}:${str(payload.turn_id)}:${ms}`
        if (responses.has(id)) {
          stats.duplicateRecords++
          continue
        }
        responses.add(id)
        count(usage, ms)
        continue
      }

      if (type !== "event_msg" || payload.type !== "token_count") continue
      const info = obj(payload.info)
      const total = readUsage(info?.total_token_usage)
      const last = readUsage(info?.last_token_usage)
      if (!total) continue
      usageInFile = true
      const before = previous
      previous = total
      if (replayed) {
        stats.replayedRecords++
        continue
      }
      if (before && sameUsage(total, before)) continue
      const snapshot = `${ms}|${usageKey(total)}|${last ? usageKey(last) : ""}`
      const seen = snapshots.has(snapshot)
      snapshots.add(snapshot)
      if (recordMode || coveredSnapshots.has(index)) continue
      if (seen) {
        stats.duplicateRecords++
        continue
      }
      const delta = before && !decreased(total, before) ? minus(total, before) : last
      if (delta) count(delta, ms)
    }
    if (usageInFile) stats.filesWithUsage++
  }

  return {
    readFile,
    summarize() {
      return { tokens, firstUsageMs, lastUsageMs, sessionStarts: [...sessions.values()], stats }
    },
  }
}
