import { describe, expect, test } from "bun:test"
import { demoSummary } from "../src/demo.ts"
import { compact, hourLabel } from "../src/format.ts"
import { emptyPricing } from "../src/pricing.ts"
import { FPS, ReceiptRenderer, receiptText } from "../src/render/receipt.ts"
import { shareText } from "../src/share.ts"
import { buildSummary, cachePercent, publicSummary } from "../src/summary.ts"
import { localMidnight, yearPeriod } from "../src/time.ts"
import { emptySourceStats, type ProviderResult } from "../src/usage.ts"

function result(o: Partial<ProviderResult> & { starts?: string[] }): ProviderResult {
  return {
    tokens: { input: 0, output: 0, cacheRead: 0, cacheKnownInput: 0, reasoning: 0, ...o.tokens },
    pricing: emptyPricing(),
    firstUsageMs: o.firstUsageMs ?? null,
    lastUsageMs: o.lastUsageMs ?? null,
    sessionStarts: (o.starts ?? []).map(Date.parse),
    stats: emptySourceStats(),
  }
}

describe("summary", () => {
  const now = Date.parse("2026-12-09T04:00:00Z")
  const period = yearPeriod(2026, "Asia/Singapore", now)

  test("total tokens are input plus output; cache reads and reasoning are not added again", () => {
    const summary = buildSummary(
      [
        { provider: "claude", roots: 5, result: result({ tokens: { input: 70, output: 4, cacheRead: 56, cacheKnownInput: 70, reasoning: 0 }, starts: ["2026-01-01T14:00:00Z"] }) },
        { provider: "codex", roots: 1, result: result({ tokens: { input: 30, output: 2, cacheRead: 22, cacheKnownInput: 30, reasoning: 1 }, starts: ["2026-02-01T14:00:00Z"] }) },
      ],
      period,
      now,
    )
    expect(summary.totalTokens).toBe(106)
    expect(summary.cachePercent).toBe(78)
    expect(summary.sessions).toBe(2)
  })

  test("session starts outside the period and the busiest-hour tie are left out", () => {
    const summary = buildSummary(
      [{ provider: "codex", roots: 1, result: result({ starts: ["2025-12-31T15:59:00Z", "2026-03-01T01:00:00Z", "2026-03-02T01:30:00Z", "2026-03-03T02:00:00Z", "2026-03-04T02:10:00Z", "2026-03-05T05:00:00Z"] }) }],
      period,
      now,
    )
    expect(summary.sessions).toBe(5)
    expect(summary.peakHour).toBeNull()
    expect(summary.hours[9]).toBe(2)
  })

  test("a source that starts much later is flagged instead of implying full-year coverage", () => {
    const summary = buildSummary(
      [
        { provider: "claude", roots: 1, result: result({ firstUsageMs: Date.parse("2026-11-05T02:00:00Z"), lastUsageMs: now, starts: ["2026-11-05T02:00:00Z"] }) },
        { provider: "codex", roots: 1, result: result({ firstUsageMs: Date.parse("2026-01-02T02:00:00Z"), lastUsageMs: now, starts: ["2026-01-02T02:00:00Z"] }) },
      ],
      period,
      now,
    )
    const claude = summary.providers.find((p) => p.provider === "claude")!
    expect(claude.partial).toBe(true)
    expect(summary.firstDate).toBe("2026-01-02")
    const text = receiptText(summary)
    expect(text).not.toHaveProperty("footerLeft")
    expect(text.sessionLines[0]).toBe("1 CLAUDE CODE")
    expect(text.dateRange).toBe("JAN2–DEC9")
    expect(shareText(summary)).toContain("Claude Code logs on my machine only go back to Nov 5.")
    expect(publicSummary(summary).providers[0]).toMatchObject({ partial: true, firstDate: "2026-11-05" })
    expect(summary.notes.join(" ")).toContain("30 days")
  })

  test("cache share never rounds to 100% or 0% when it is not exact, and is null without data", () => {
    expect(cachePercent(996, 1000)).toBe(99)
    expect(cachePercent(1, 1000)).toBe(1)
    expect(cachePercent(0, 0)).toBeNull()
  })

  test("compact token counts", () => {
    expect([999, 1_000, 999_499, 999_500, 106_000_000, 999_499_999, 999_500_000, 4_249_000_000, 123_183_928_032].map(compact)).toEqual(["999", "1K", "999K", "1M", "106M", "999M", "1B", "4.2B", "123B"])
  })

  test("formats midnight, noon and both halves of the clock", () => {
    expect([0, 1, 11, 12, 13, 23].map(hourLabel)).toEqual([
      "12:00 am", "1:00 am", "11:00 am", "12:00 pm", "1:00 pm", "11:00 pm",
    ])
  })

  test("local midnight is correct across a DST change", () => {
    expect(new Date(localMidnight(2026, 3, 29, "Europe/Berlin")).toISOString()).toBe("2026-03-28T23:00:00.000Z")
    expect(new Date(localMidnight(2026, 3, 30, "Europe/Berlin")).toISOString()).toBe("2026-03-29T22:00:00.000Z")
    expect(new Date(localMidnight(2026, 1, 1, "Asia/Kathmandu")).toISOString()).toBe("2025-12-31T18:15:00.000Z")
  })
})

describe("demo sample", () => {
  test("reproduces the accepted design's text", () => {
    const text = receiptText(demoSummary())
    expect(text).toMatchObject({
      dateRange: "JAN1–DEC8",
      footerRight: "YEAR TO DATE",
      intro: "CLAUDE CODE + CODEX",
      sessionLines: ["726 CLAUDE CODE", "458 CODEX"],
      tokenLines: ["100M INPUT", "6M OUTPUT"],
      cacheValue: 78,
      cacheDetail: "78M OF 100M INPUT TOKENS WERE CACHE READS",
      peak: "10:00 pm",
    })
  })

  test("keeps the receipt year separate for a single day or missing dates", () => {
    const sample = demoSummary()
    expect(receiptText({ ...sample, firstDate: sample.lastDate })).toMatchObject({
      year: "2026", dateRange: "DEC8",
    })
    expect(receiptText({ ...sample, firstDate: null, lastDate: null })).toMatchObject({
      year: "2026", dateRange: "",
    })
  })

  test("fits all three counters at a shared stable size throughout a long subtotal animation", () => {
    const sample = demoSummary()
    const renderer = new ReceiptRenderer({
      ...sample,
      sessions: 42_418,
      totalTokens: 384_100_000_000,
      pricing: { ...sample.pricing!, amountUSD: "12345678.50" },
    })
    const ctx = renderer.canvas.getContext("2d")
    const fillText = ctx.fillText.bind(ctx)
    const counters: { x: number; right: number; font: string; tracking: string; value: string }[] = []
    ctx.fillText = (value, x, y, maxWidth) => {
      if (y < 900 && ctx.font.endsWith("AIWrapDisplay") && /^[\d$]/.test(value)) {
        counters.push({ x, right: x + ctx.measureText(value).width, font: ctx.font, tracking: ctx.letterSpacing, value })
      }
      fillText(value, x, y, maxWidth)
    }
    let firstFrame: typeof counters = []
    for (let frame = 69; frame <= 130; frame++) {
      counters.length = 0
      renderer.drawFrame(frame / FPS)
      expect(counters).toHaveLength(3)
      if (frame === 69) {
        firstFrame = [...counters]
        expect(Number.parseFloat(counters[0].font)).toBeGreaterThan(50)
      }
      expect(counters.map(({ x, font }) => ({ x, font }))).toEqual(firstFrame.map(({ x, font }) => ({ x, font })))
      expect(new Set(counters.map(({ font }) => font)).size).toBe(1)
      expect(counters.every(({ tracking }) => tracking === "0px")).toBe(true)
      expect(counters[0].right).toBeLessThan(counters[1].x)
      expect(counters[1].right).toBeLessThan(counters[2].x)
      expect(counters[2].right).toBeLessThan(784)
    }
    expect(counters.map(({ value }) => value)).toEqual(["42,418", "384B", "$12,345,679"])
  })

  test("highlights the same subtotal and keeps the cache bar and description", () => {
    const sample = demoSummary()
    const formattedSubtotal = "$105,081"
    const pricing = {
      ...sample.pricing!,
      amountUSD: "105080.50",
      assumedStandardTierRecords: 1,
      unpricedRecords: 1,
    }
    const renderer = new ReceiptRenderer({ ...sample, pricing })
    const ctx = renderer.canvas.getContext("2d")
    const labels: string[] = []
    const fillText = ctx.fillText.bind(ctx)
    ctx.fillText = (value, x, y, maxWidth) => {
      labels.push(value)
      if (value === formattedSubtotal) {
        const metrics = ctx.measureText(value)
        expect(x + metrics.width).toBeLessThan(784)
        if (ctx.fillStyle === "#dffc55") expect(y + metrics.actualBoundingBoxDescent).toBeLessThan(1104)
      }
      fillText(value, x, y, maxWidth)
    }
    const barColors: string[] = []
    const fillRect = ctx.fillRect.bind(ctx)
    ctx.fillRect = (x, y, width, height) => {
      if (y === 1110) barColors.push(String(ctx.fillStyle))
      fillRect(x, y, width, height)
    }
    renderer.drawFrame(14)
    expect(labels.filter((label) => label === formattedSubtotal)).toHaveLength(2)
    expect(labels).toContain("API-RATE SUBTOTAL")
    expect(labels).toContain("78M OF 100M INPUT TOKENS WERE CACHE READS")
    expect(labels).toContain("10:00 pm")
    expect(labels).not.toContain("78%")
    expect(labels.some((label) => label.includes("TIER"))).toBe(false)
    expect(barColors.filter((color) => color === "#dffc55")).toHaveLength(39)
    expect(barColors).toHaveLength(50)

    sample.pricing = null
    const hidden = new ReceiptRenderer(sample)
    const hiddenCtx = hidden.canvas.getContext("2d")
    const hiddenLabels: string[] = []
    const hiddenFillText = hiddenCtx.fillText.bind(hiddenCtx)
    hiddenCtx.fillText = (value, x, y, maxWidth) => {
      hiddenLabels.push(value)
      hiddenFillText(value, x, y, maxWidth)
    }
    hidden.drawFrame(14)
    expect(hiddenLabels).toContain("CACHING")
    expect(hiddenLabels).toContain("78%")
    expect(hiddenLabels.some((label) => label.includes("API") || label.includes("$"))).toBe(false)
  })
})
