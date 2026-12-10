export function grouped(n: number): string {
  return Math.round(n).toLocaleString("en-US")
}

/** Compact token counts: 950, 12K, 106M, 4.2B. Rounding never shows a larger unit's "1000". */
export function compact(n: number): string {
  const value = Math.max(0, Math.round(n))
  if (value < 1_000) return String(value)
  if (value < 999_500) return `${Math.round(value / 1_000)}K`
  if (value < 999_500_000) return `${Math.round(value / 1_000_000)}M`
  const billions = value / 1_000_000_000
  if (billions < 9.95) return `${billions.toFixed(1).replace(/\.0$/, "")}B`
  return `${grouped(Math.round(billions))}B`
}

export function hourLabel(hour: number): string {
  return `${hour % 12 || 12}:00 ${hour < 12 ? "am" : "pm"}`
}
