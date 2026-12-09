import { emptySourceStats } from "./usage.ts"
import { cachePercent, SUMMARY_SCHEMA, type Summary } from "./summary.ts"

/**
 * Synthetic sample that reproduces the accepted Usage Receipt design (Jan 1 – Dec 8, 2026).
 * These numbers are made up; they are nobody's real usage.
 */
export function demoSummary(): Summary {
  const providers = [
    { provider: "claude" as const, name: "Claude Code", roots: 5, sessions: 726, input: 70_000_000, cacheRead: 56_000_000, output: 3_600_000 },
    { provider: "codex" as const, name: "Codex", roots: 1, sessions: 458, input: 30_000_000, cacheRead: 22_000_000, output: 2_400_000 },
  ].map((p) => ({ ...p, cacheKnownInput: p.input, reasoning: 0, firstDate: "2026-01-01", lastDate: "2026-12-08", partial: false, stats: emptySourceStats() }))
  const hours = [30, 21, 9, 8, 8, 11, 22, 29, 43, 50, 41, 36, 34, 33, 35, 41, 54, 58, 65, 74, 82, 88, 184, 128]
  const input = 100_000_000
  const output = 6_000_000
  return {
    schema: SUMMARY_SCHEMA,
    synthetic: true,
    year: 2026,
    timeZone: "Asia/Singapore",
    yearToDate: true,
    generatedAt: "2026-12-08T12:00:00.000Z",
    firstDate: "2026-01-01",
    lastDate: "2026-12-08",
    providers,
    sessions: 1184,
    input,
    output,
    totalTokens: input + output,
    cacheRead: 78_000_000,
    cacheKnownInput: input,
    cachePercent: cachePercent(78_000_000, input),
    hours,
    activeDays: 199,
    peakHour: 22,
    notes: [],
  }
}
