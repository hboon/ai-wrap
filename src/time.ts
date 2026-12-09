export interface LocalParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
}

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatter(timeZone: string): Intl.DateTimeFormat {
  let existing = formatters.get(timeZone)
  if (!existing) {
    existing = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
    })
    formatters.set(timeZone, existing)
  }
  return existing
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone })
    return true
  } catch {
    return false
  }
}

export function systemTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
}

export function localParts(ms: number, timeZone: string): LocalParts {
  const parts: Record<string, number> = {}
  for (const part of formatter(timeZone).formatToParts(new Date(ms))) {
    if (part.type !== "literal") parts[part.type] = Number(part.value)
  }
  return { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour % 24, minute: parts.minute }
}

function offsetAt(ms: number, timeZone: string): number {
  const p = localParts(ms, timeZone)
  const asUTC = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute)
  return asUTC - Math.floor(ms / 60_000) * 60_000
}

// The instant of local midnight on the given date. Iterates twice so DST transitions settle.
export function localMidnight(year: number, month: number, day: number, timeZone: string): number {
  const wall = Date.UTC(year, month - 1, day)
  let guess = wall - offsetAt(wall, timeZone)
  guess = wall - offsetAt(guess, timeZone)
  return guess
}

export interface Period {
  year: number
  timeZone: string
  startMs: number
  endMs: number
  yearToDate: boolean
}

// Half-open interval [local Jan 1, next local Jan 1), cut at `nowMs` for the running year.
export function yearPeriod(year: number, timeZone: string, nowMs: number): Period {
  const startMs = localMidnight(year, 1, 1, timeZone)
  const nextYear = localMidnight(year + 1, 1, 1, timeZone)
  const yearToDate = nowMs < nextYear
  return { year, timeZone, startMs, endMs: yearToDate ? nowMs + 1 : nextYear, yearToDate }
}

export function dateKey(p: LocalParts): string {
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"]

export function shortDate(key: string): string {
  const [, month, day] = key.split("-").map(Number)
  return `${MONTHS[month - 1]} ${day}`
}

const PROSE_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

export function proseDate(key: string): string {
  const [, month, day] = key.split("-").map(Number)
  return `${PROSE_MONTHS[month - 1]} ${day}`
}
