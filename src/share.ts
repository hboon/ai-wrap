import { compact, grouped, hourLabel } from "./format.ts"
import { pricingLines } from "./pricing.ts"
import type { Summary } from "./summary.ts"
import { proseDate } from "./time.ts"

function proseRange(summary: Summary): string {
  if (!summary.firstDate || !summary.lastDate) return String(summary.year)
  if (summary.firstDate === summary.lastDate) return `${proseDate(summary.firstDate)}, ${summary.year}`
  return `${proseDate(summary.firstDate)} to ${proseDate(summary.lastDate)}, ${summary.year}`
}

/** Plain text to paste next to the video. Holds aggregate numbers and dates. */
export function shareText(summary: Summary): string {
  const shown = summary.providers.filter((p) => p.firstDate !== null || p.sessions > 0)
  const lines = [
    `My ${summary.year} with coding agents, ${proseRange(summary)}:`,
    "",
    `${grouped(summary.sessions)} session starts${shown.length > 1 ? ` (${shown.map((p) => `${grouped(p.sessions)} ${p.name}`).join(", ")})` : shown.length === 1 ? ` in ${shown[0].name}` : ""}`,
    `${compact(summary.totalTokens)} tokens (${compact(summary.input)} input, ${compact(summary.output)} output)`,
  ]
  if (summary.cachePercent !== null) lines.push(`${summary.cachePercent}% of input tokens were cache reads`)
  if (summary.peakHour !== null) lines.push(`Busiest hour for starting sessions: ${hourLabel(summary.peakHour)}`)
  if (summary.pricing) lines.push("", ...pricingLines(summary.pricing))
  const partial = summary.providers.filter((p) => p.partial && p.firstDate)
  if (partial.length > 0) {
    lines.push("")
    for (const p of partial) lines.push(`${p.name} logs on my machine only go back to ${proseDate(p.firstDate!)}.`)
  }
  lines.push("")
  lines.push(summary.synthetic ? "These are made-up sample numbers from ai-wrap." : "Counted from my local logs with ai-wrap.")
  return lines.join("\n") + "\n"
}
