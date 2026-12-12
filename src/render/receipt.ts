import { createCanvas, GlobalFonts, type Canvas, type SKRSContext2D } from "@napi-rs/canvas"
import { fileURLToPath } from "node:url"
import { compact, grouped, hourLabel } from "../format.ts"
import { usd } from "../pricing.ts"
import { usedProviders, type Summary } from "../summary.ts"
import { shortDate } from "../time.ts"
import { repositoryQR } from "./repository-qr.ts"

export const WIDTH = 1080
export const HEIGHT = 1920
export const FPS = 24
export const DURATION = 15
export const POSTER_TIME = 14
const LOGICAL_W = 900
const LOGICAL_H = 1600

const ink = "#11221a"
const lime = "#dffc55"
const light = "#eaf2da"
const dark = "#0c1612"
const rule = "#506354"

const MONO = "AIWrapMono"
const DISPLAY = "AIWrapDisplay"

interface Face {
  family: string
  /** Drawn size relative to the requested size, so cap heights match the reference design. */
  scale: number
  /** Baseline offset and line height as fractions of the requested size (reference layout metrics). */
  ascent: number
  lineHeight: number
}

const mono: Face = { family: MONO, scale: 1, ascent: 0.928, lineHeight: 1.164 }
const display: Face = { family: DISPLAY, scale: 0.94, ascent: 1, lineHeight: 1.366 }

let fontsReady = false
function registerFonts() {
  if (fontsReady) return
  const dir = fileURLToPath(new URL("../../fonts/", import.meta.url))
  const ok = GlobalFonts.registerFromPath(`${dir}DejaVuSansMono.ttf`, MONO) && GlobalFonts.registerFromPath(`${dir}EncodeSansCondensed-Black.ttf`, DISPLAY)
  if (!ok) throw new Error(`Could not load the bundled fonts from ${dir}`)
  fontsReady = true
}

// Timeline shared with the accepted Usage Receipt film.
const sceneStarts = [0, 2.6, 7.0, 11.4]
const counterStart = 2.9
const counterLength = 2.5

function ease(t: number): number {
  const p = Math.min(Math.max(t, 0), 1)
  return 1 - Math.pow(1 - p, 3)
}

function sceneIndex(t: number): number {
  let index = 0
  sceneStarts.forEach((start, i) => {
    if (t >= start) index = i
  })
  return index
}

function counterProgress(t: number): number {
  return ease((t - counterStart) / counterLength)
}

interface LabelOptions {
  face?: Face
  tracking?: number
  align?: number
  opacity?: number
}

interface Counter {
  title: string
  value: (progress: number) => string
  lines: string[]
}

class Art {
  constructor(
    readonly ctx: SKRSContext2D,
    readonly w: number,
    readonly h: number,
  ) {}

  rect(x: number, y: number, width: number, height: number, color: string, opacity = 1) {
    this.ctx.globalAlpha = opacity
    this.ctx.fillStyle = color
    this.ctx.fillRect(x, y, width, height)
    this.ctx.globalAlpha = 1
  }

  line(x: number, y: number, endX: number, endY: number, color: string, options: { width?: number; dashed?: boolean; opacity?: number } = {}) {
    const ctx = this.ctx
    ctx.save()
    ctx.globalAlpha = options.opacity ?? 1
    ctx.strokeStyle = color
    ctx.lineWidth = options.width ?? 1
    ctx.lineCap = options.dashed ? "butt" : "round"
    ctx.setLineDash(options.dashed ? [5, 7] : [])
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(endX, endY)
    ctx.stroke()
    ctx.restore()
  }

  setFont(size: number, face: Face, tracking: number) {
    this.ctx.font = `${size * face.scale}px ${face.family}`
    this.ctx.letterSpacing = `${tracking}px`
  }

  width(text: string, size: number, face: Face = mono, tracking = 0): number {
    this.setFont(size, face, tracking)
    return this.ctx.measureText(text).width
  }

  /** Draws text with its line box top at `y`, like the reference renderer. Returns the box size. */
  label(text: string, x: number, y: number, size: number, color: string, options: LabelOptions = {}) {
    const face = options.face ?? mono
    const tracking = options.tracking ?? 0
    const width = this.width(text, size, face, tracking)
    this.ctx.globalAlpha = Math.max(0, Math.min(1, options.opacity ?? 1))
    this.ctx.fillStyle = color
    this.ctx.textBaseline = "alphabetic"
    this.ctx.fillText(text, x - width * (options.align ?? 0), y + size * face.ascent)
    this.ctx.globalAlpha = 1
    return { width, height: size * face.lineHeight }
  }
}

export interface ReceiptText {
  year: string
  dateRange: string
  footerRight: string
  intro: string
  closing: string[]
  sessionLines: string[]
  tokenLines: string[]
  cacheValue: number | null
  cacheDetail: string
  peak: string | null
}

export function receiptText(summary: Summary): ReceiptText {
  const year = String(summary.year)
  const first = summary.firstDate
  const last = summary.lastDate
  const dates = first && last ? (first === last ? [last] : [first, last]).map(shortDate) : []
  const dateRange = dates.map((date) => date.replace(" ", "")).join("–")
  const shown = usedProviders(summary)
  return {
    year,
    dateRange,
    footerRight: summary.yearToDate ? "YEAR TO DATE" : "FULL YEAR",
    intro: shown.map((p) => p.name.toUpperCase()).join(" + "),
    closing: summary.yearToDate ? ["Year", "to date"] : ["Full", "year"],
    sessionLines: shown.map((p) => `${grouped(p.sessions)} ${p.name.toUpperCase()}`),
    tokenLines: [`${compact(summary.input)} INPUT`, `${compact(summary.output)} OUTPUT`],
    cacheValue: summary.cachePercent,
    cacheDetail: summary.cachePercent === null ? "THESE LOGS DO NOT REPORT CACHE READS" : `${compact(summary.cacheRead)} OF ${compact(summary.cacheKnownInput)} INPUT TOKENS WERE CACHE READS`,
    peak: summary.peakHour === null ? null : hourLabel(summary.peakHour),
  }
}

export class ReceiptRenderer {
  readonly canvas: Canvas
  private readonly art: Art
  private readonly background: Canvas
  private readonly qr = repositoryQR()
  private readonly text: ReceiptText
  private readonly metrics: Counter[]
  private counterLayout?: { size: number; widths: number[] }

  constructor(private readonly summary: Summary) {
    registerFonts()
    this.text = receiptText(summary)
    this.metrics = [
      { title: "SESSION STARTS", value: (p) => grouped(Math.round(summary.sessions * p)), lines: this.text.sessionLines },
      { title: "TOTAL TOKENS", value: (p) => compact(Math.round(summary.totalTokens * p)), lines: this.text.tokenLines },
    ]
    const pricing = summary.pricing
    if (pricing) {
      const lines = []
      if (pricing.amountUSD === null) lines.push("ESTIMATE UNAVAILABLE")
      else if (pricing.unpricedRecords > 0) lines.push("PRICED SUBTOTAL")
      if (summary.totalTokens > 0) {
        const share = pricing.pricedTokens / summary.totalTokens * 100
        const percent = share === 100 ? "100%" : share > 99 ? ">99%" : share > 0 && share < 1 ? "<1%" : `${Math.round(share)}%`
        lines.push(`${percent} OF TOKENS PRICED`)
      }
      this.metrics.push({ title: "$ at API rates", value: (p) => usd(pricing.amountUSD, p), lines })
    }
    this.canvas = createCanvas(WIDTH, HEIGHT)
    const ctx = this.canvas.getContext("2d")
    ctx.scale(WIDTH / LOGICAL_W, HEIGHT / LOGICAL_H)
    this.art = new Art(ctx, LOGICAL_W, LOGICAL_H)
    this.background = createCanvas(WIDTH, HEIGHT)
    const bg = this.background.getContext("2d")
    bg.scale(WIDTH / LOGICAL_W, HEIGHT / LOGICAL_H)
    this.paintBackground(new Art(bg, LOGICAL_W, LOGICAL_H))
  }

  // Fit all values at one size, including the widest intermediate video frame.
  private fitCounters(available: number, titleSize: number, titleTracking: number, valueTracking: number, maxSize: number) {
    if (this.counterLayout) return this.counterLayout
    const progress = [0, 1]
    for (let frame = Math.ceil(counterStart * FPS); frame < (counterStart + counterLength) * FPS; frame++) {
      progress.push(counterProgress(frame / FPS))
    }
    const values = this.metrics.map((metric) => [...new Set(progress.map(metric.value))])
    const minWidths = this.metrics.map(({ title }) => this.art.width(title, titleSize, mono, titleTracking) + 8)
    for (let size = maxSize; size > 0; size--) {
      let widths = values.map((frames, i) => Math.max(minWidths[i], 8 + Math.max(...frames.map((value) => this.art.width(value, size, display, valueTracking)))))
      if (widths.length === 2) widths = widths.map(() => Math.max(...widths))
      const spare = available - widths.reduce((sum, width) => sum + width, 0)
      if (spare >= 0) {
        this.counterLayout = { size, widths: widths.map((width) => width + spare / widths.length) }
        return this.counterLayout
      }
    }
    throw new Error("Could not fit the receipt counters")
  }

  private paintBackground(a: Art) {
    a.rect(0, 0, a.w, a.h, dark)
    for (let i = 0; i < 1300; i++) {
      const x = (((i * 257 + i * i * 3) % 1747) / 1747) * a.w
      const y = (((i * 631 + i * i * 5) % 2333) / 2333) * a.h
      a.rect(x, y, i % 7 === 0 ? 4 : 1.4, 1, "#bdeba3", i % 4 === 0 ? 0.21 : 0.12)
    }
    for (let x = 58; x < a.w - 57; x += 29) a.line(x, 112, x, a.h - 112, "#aac5a1", { opacity: 0.08 })
    for (let y = 112; y < a.h - 111; y += 29) a.line(58, y, a.w - 58, y, "#aac5a1", { opacity: 0.08 })
    a.label(`AI WRAP / ${this.text.year}`, 58, 46, 24, lime, { tracking: 2 })
    a.line(58, 96, a.w - 58, 96, rule)
    const footer = a.h - 82
    a.line(58, footer - 22, a.w - 58, footer - 22, rule)
    a.label(this.text.footerRight, a.w - 58, footer, 24, lime, { tracking: 1, align: 1 })
  }

  private headline(scene: number): string[] {
    switch (scene) {
      case 0:
        return ["My year with", "coding agents"]
      case 1:
        return ["Sessions", "and tokens"]
      case 2:
        return ["CACHING"]
      default:
        return this.text.closing
    }
  }

  private counters(x: number, y: number, width: number, p: number) {
    const a = this.art
    const priced = this.metrics.length === 3
    const gap = priced ? 14 : 48
    const titleSize = priced ? 19 : 23
    const titleTracking = priced ? 1 : 2
    const valueTracking = priced ? 0 : -2
    // Rows under a value end above the estimate note (priced) or the rule. Two rows always fit at 126.
    const rowsBottom = y + (priced ? 247 : 290)
    const fullStep = priced ? 26 : 34
    const rows = Math.max(...this.metrics.map(({ lines }) => lines.length))
    const maxSize = rows > 2 ? Math.min(126, Math.floor((rowsBottom - y - 28 - 14 - rows * (priced ? 24 : fullStep)) / (display.lineHeight * 0.92))) : 126
    const { size, widths } = this.fitCounters(width - gap * (this.metrics.length - 1), titleSize, titleTracking, valueTracking, maxSize)
    let left = x
    this.metrics.forEach(({ title, value, lines }, i) => {
      const column = widths[i]
      a.label(title, left + 2, y, titleSize, ink, { tracking: titleTracking })
      const box = a.label(value(p), left + 2, y + 28, size, ink, { face: display, tracking: valueTracking })
      const subTop = y + 28 + box.height * 0.92
      a.line(left + 2, subTop, left + column, subTop, ink, { opacity: 0.5 })
      let rowStep = fullStep
      let preferred = priced ? 19 : 23
      if (lines.length > 2) {
        rowStep = Math.min(rowStep, (rowsBottom - subTop - 14) / lines.length)
        preferred = Math.min(preferred, Math.floor(rowStep / mono.lineHeight))
      }
      lines.forEach((line, row) => {
        const fitted = Math.min(preferred, Math.floor(preferred * (column - 4) / a.width(line, preferred)))
        a.label(line, left + 2, subTop + 14 + row * rowStep, fitted, ink, { opacity: ease(p * 3 - 2) })
      })
      left += column + gap
    })
    const pricing = this.summary.pricing
    if (pricing) {
      const date = `${shortDate(pricing.asOf)}, ${pricing.asOf.slice(0, 4)}`
      const cache = pricing.assumedFiveMinuteWriteRecords > 0 || pricing.assumedThirtyMinuteWriteRecords > 0 || pricing.unknownCodexWriteRecords > 0
      const qualification = [
        cache && "CACHE WRITE ESTIMATES",
        pricing.unloggedCacheWriteRecords > 0 && "CACHE WRITES NOT LOGGED",
        pricing.unrecordedThinkingRecords > 0 && "THINKING NOT LOGGED",
      ].filter(Boolean).map((part) => ` · ${part}`).join("")
      const note = `USD ESTIMATE · ${date}${qualification}`
      const noteSize = Math.min(19, Math.floor(19 * (width - 4) / a.width(note, 19)))
      a.label(note, x + 2, y + 251, noteSize, ink, { opacity: ease(p * 3 - 2) })
    }
  }

  private paperEdge(x: number, width: number, top: number, bottom: number) {
    const ctx = this.art.ctx
    ctx.beginPath()
    ctx.moveTo(x, top)
    ctx.lineTo(x + width, top)
    ctx.lineTo(x + width, bottom)
    for (let i = 63; i >= 0; i--) ctx.lineTo(x + (i * width) / 64, bottom + (i % 2 === 0 ? 0 : 9))
    ctx.closePath()
    ctx.fillStyle = light
    ctx.fill()
  }

  drawFrame(t: number) {
    const a = this.art
    const ctx = a.ctx
    ctx.drawImage(this.background, 0, 0, LOGICAL_W, LOGICAL_H)

    const scene = sceneIndex(t)
    const rise = 16 * (1 - ease((t - sceneStarts[scene]) / 0.45))
    const fade = ease((t - sceneStarts[scene]) / 0.35)
    this.headline(scene).forEach((line, i) => a.label(line, 54, 118 + rise + i * 112, 112, light, { face: display, tracking: -3, opacity: fade }))
    if (scene === 0) a.label(this.text.intro, 58, 378 + rise, 24, lime, { tracking: 2, opacity: fade })

    const px = 82
    const pw = a.w - 164
    const top = 440
    const stops = [150, 452, 780, 930]
    const previous = scene === 0 ? 0 : stops[scene - 1]
    const feed = previous + (stops[scene] - previous) * ease((t - sceneStarts[scene] - 0.1) / 1.2)
    const bottom = top + feed

    a.rect(px - 22, top - 20, pw + 44, 30, "#25382c")
    a.rect(px - 16, top - 10, pw + 32, 12, "#060e0a")
    ctx.save()
    ctx.shadowColor = "rgba(0, 0, 0, 0.58)"
    ctx.shadowBlur = 30
    // Canvas shadows are in device pixels, like the reference CoreGraphics shadow.
    ctx.shadowOffsetY = 14
    this.paperEdge(px, pw, top, bottom)
    ctx.restore()

    ctx.save()
    ctx.beginPath()
    ctx.rect(px, top, pw, bottom - top)
    ctx.clip()
    const left = px + 34
    const right = px + pw - 34
    const text = this.text
    a.label("AI WRAP", left, top + 30, 28, ink, { tracking: 3 })
    a.label(text.year, right, top + 30, 28, ink, { tracking: 2, align: 1 })
    a.label(text.dateRange, left, top + 78, 23, ink, { tracking: 1 })
    a.line(left, top + 126, right, top + 126, ink, { dashed: true })

    this.counters(left, top + 150, right - left, scene >= 2 ? 1 : counterProgress(t))
    a.line(left, top + 446, right, top + 446, ink, { dashed: true })

    const box = top + 468
    a.rect(left - 4, box, right - left + 8, 290, ink)
    const cacheProgress = scene >= 3 ? 1 : ease((t - sceneStarts[2] - 0.6) / 1.6)
    const percent = text.cacheValue ?? 0
    const cells = 50
    const barWidth = right - left - 40
    const pricing = this.summary.pricing
    const title = pricing
      ? pricing.amountUSD !== null && pricing.unpricedRecords > 0 ? "API-RATE SUBTOTAL" : "API-RATE ESTIMATE"
      : "CACHING"
    const value = pricing
      ? usd(pricing.amountUSD)
      : text.cacheValue === null ? "—" : `${Math.round(percent * cacheProgress)}%`
    const highlightOptions = { face: display, tracking: -3 }
    const highlightWidth = a.width(value, 128, display, highlightOptions.tracking)
    const highlightSize = Math.min(128, Math.floor(128 * barWidth / highlightWidth))
    const highlightTop = box + (pricing ? 42 : 52)
    a.label(title, left + 20, box + 22, 26, light, { tracking: 3 })
    a.label(value, left + 12, highlightTop, highlightSize, lime, highlightOptions)
    for (let i = 0; i < cells; i++) {
      const filled = i < (percent / 2) * cacheProgress
      a.rect(left + 20 + (barWidth * i) / cells, box + 202, barWidth / cells - 3, 26, filled ? lime : "#52635c")
    }
    a.label(text.cacheDetail, left + 20, box + 244, 22, light)

    const peakRow = box + 312
    const qrScale = WIDTH / LOGICAL_W
    const peakRight = right - this.qr.width / qrScale - 24
    if (text.peak) {
      a.label("BUSIEST HOUR", left, peakRow, 26, ink, { tracking: 1 })
      a.label(text.peak, peakRight, peakRow, 26, ink, { align: 1 })
      a.line(left, peakRow + 54, peakRight, peakRow + 54, ink, { dashed: true })
    }
    // Draw at native pixel size so the QR modules stay crisp.
    ctx.resetTransform()
    ctx.drawImage(this.qr, Math.round(right * qrScale) - this.qr.width, Math.round(peakRow * qrScale))
    ctx.restore()
  }

  frameRGBA(t: number): Buffer {
    this.drawFrame(t)
    return this.canvas.data()
  }

  png(t: number): Buffer {
    this.drawFrame(t)
    return this.canvas.toBuffer("image/png")
  }
}
