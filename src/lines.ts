import { createReadStream } from "node:fs"
import { pipeline, type Readable, type Transform } from "node:stream"
import * as zlib from "node:zlib"

export const MAX_LINE_BYTES = 64 * 1024 * 1024

export interface LineStats {
  lines: number
  corrupt: number
  truncatedTail: number
  oversized: number
  readError: boolean
}

export function newLineStats(): LineStats {
  return { lines: 0, corrupt: 0, truncatedTail: 0, oversized: 0, readError: false }
}

export function compression(path: string): "zstd" | "gzip" | null {
  if (path.endsWith(".zst")) return "zstd"
  if (path.endsWith(".gz")) return "gzip"
  return null
}

export function zstdSupported(): boolean {
  return typeof (zlib as { createZstdDecompress?: unknown }).createZstdDecompress === "function"
}

function open(path: string): { stream: Readable; incomplete: () => boolean } {
  const raw = createReadStream(path, { highWaterMark: 1024 * 1024 })
  const kind = compression(path)
  if (!kind) return { stream: raw, incomplete: () => false }
  const decompress = kind === "gzip" ? zlib.createGunzip() : (zlib as unknown as { createZstdDecompress: () => Transform & { bytesWritten: number } }).createZstdDecompress()
  // pipeline forwards read errors (permissions, I/O) to the decompressor, so the reader sees them.
  const stream = pipeline(raw, decompress, () => {})
  // Some Node versions stop at the first Zstandard frame without an error.
  return { stream, incomplete: () => kind === "zstd" && (!raw.readableEnded || decompress.bytesWritten < raw.bytesRead) }
}

const NEWLINE = 0x0a

/**
 * Streams JSON records from a JSONL file. Only lines containing one of `markers` are decoded and parsed,
 * so large transcript lines are skipped without becoming strings. A final line without a newline that
 * fails to parse is counted as a truncated tail (the file may still be written), not as corruption.
 */
export async function* jsonRecords(path: string, markers: string[], stats: LineStats): AsyncGenerator<Record<string, unknown>> {
  const needles = markers.map((marker) => Buffer.from(marker))
  const parts: Buffer[] = []
  let partBytes = 0
  let skipping = false
  let decoded = 0

  function* emit(line: Buffer, complete: boolean): Generator<Record<string, unknown>> {
    if (line.length === 0) return
    stats.lines++
    if (!needles.some((needle) => line.includes(needle))) return
    try {
      const value = JSON.parse(line.toString("utf8"))
      if (value && typeof value === "object" && !Array.isArray(value)) yield value as Record<string, unknown>
    } catch {
      if (complete) stats.corrupt++
      else stats.truncatedTail++
    }
  }

  try {
    const input = open(path)
    for await (const chunk of input.stream as AsyncIterable<Buffer>) {
      decoded += chunk.length
      let start = 0
      while (start < chunk.length) {
        const newline = chunk.indexOf(NEWLINE, start)
        const end = newline === -1 ? chunk.length : newline
        if (!skipping) {
          if (partBytes + end - start > MAX_LINE_BYTES) {
            skipping = true
            parts.length = 0
            partBytes = 0
          } else {
            parts.push(chunk.subarray(start, end))
            partBytes += end - start
          }
        }
        if (newline === -1) break
        if (skipping) {
          stats.oversized++
          stats.lines++
          skipping = false
        } else {
          const line = parts.length === 1 ? parts[0] : Buffer.concat(parts, partBytes)
          parts.length = 0
          partBytes = 0
          yield* emit(line, true)
        }
        start = newline + 1
      }
    }
    if (input.incomplete()) stats.readError = true
  } catch {
    stats.readError = true
    return
  }
  // Node and Bun end a truncated zstd frame without an error, so a compressed log that decodes to nothing is unreadable.
  if (decoded === 0 && compression(path) !== null) {
    stats.readError = true
    return
  }
  if (skipping) {
    stats.oversized++
    stats.lines++
  } else if (partBytes > 0) {
    yield* emit(parts.length === 1 ? parts[0] : Buffer.concat(parts, partBytes), false)
  }
}

export function num(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined
}

export function str(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 && value.length < 512 ? value : undefined
}

export function obj(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

export function timeMs(value: unknown): number | undefined {
  if (typeof value !== "string" || value.length > 64) return undefined
  const ms = Date.parse(value)
  return Number.isFinite(ms) ? ms : undefined
}
