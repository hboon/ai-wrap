import { createCanvas, loadImage } from "@napi-rs/canvas"
import { expect, test } from "bun:test"
import { mkdirSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { demoSummary } from "../src/demo.ts"
import { HEIGHT, POSTER_TIME, ReceiptRenderer, receiptText, WIDTH } from "../src/render/receipt.ts"
import { discoverRoots, type Provider } from "../src/roots.ts"
import { scan } from "../src/scan.ts"
import { shareText } from "../src/share.ts"
import { yearPeriod } from "../src/time.ts"
import { claudeAssistant, claudeUser, codexMeta, codexTokenCount, tempDir, writeJSONL } from "./helpers.ts"

const jsQR: typeof import("jsqr").default = createRequire(import.meta.url)("jsqr")
const providers: Provider[] = ["claude", "codex"]

test.each([
  ["Claude-only", ["claude"], ["CLAUDE CODE"], ["Claude Code"]],
  ["Codex-only", ["codex"], ["CODEX"], ["Codex"]],
  ["both", providers, ["CLAUDE CODE", "CODEX"], ["Claude Code", "Codex"]],
  ["no usage", [], [], []],
] as const)("%s receipt and share text name only the tools used in the year", async (_label, used, artNames, shareNames) => {
  const home = tempDir()
  const claude = join(home, ".claude", "projects")
  const codex = join(home, ".codex", "sessions")
  mkdirSync(claude, { recursive: true })
  mkdirSync(codex, { recursive: true })

  if (used.some((provider) => provider === "claude")) {
    // An in-period start also counts if the log lacks token data.
    writeJSONL(join(claude, "fixture", "session.jsonl"), [
      claudeUser({ session: "fixture", at: "2025-02-02T10:00:00Z" }),
    ])
  }
  if (used.some((provider) => provider === "codex") || used.length === 0) {
    // Tokens count when a thread started before this year. The no-usage case has only older records.
    const timestamp = used.length ? "2025-02-02T10:00:00Z" : "2024-12-30T10:00:00Z"
    writeJSONL(join(codex, "2024", "12", "30", "rollout-fixture.jsonl"), [
      codexMeta({ id: "fixture", at: "2024-12-30T09:00:00Z" }),
      codexTokenCount(timestamp, [100, 80, 10], [100, 80, 10]),
    ])
  }
  if (used.length === 0) {
    writeJSONL(join(claude, "fixture", "session.jsonl"), [
      claudeAssistant({ session: "fixture", id: "fixture", at: "2024-12-30T10:00:00Z" }),
    ])
  }

  const { roots } = await discoverRoots({ home, env: {}, claudeRoots: [], codexRoots: [], useDefaults: true, providers })
  expect(roots.map(({ provider }) => provider)).toEqual(providers)
  const now = Date.parse("2026-01-02T00:00:00Z")
  const { summary } = await scan(roots, providers, yearPeriod(2025, "UTC", now), now)
  const receipt = receiptText(summary)
  expect(receipt.intro).toBe(artNames.join(" + "))
  expect(receipt.sessionLines.map((line) => line.replace(/^\d+ /, ""))).toEqual([...artNames])
  expect(receipt).not.toHaveProperty("footerLeft")
  expect(Array.from(shareText(summary).match(/Claude Code|Codex/g) ?? [])).toEqual([...shareNames])
})

test("the bottom-left artwork is independent of the log coverage dates", () => {
  const sample = demoSummary()
  const partial = {
    ...sample,
    providers: sample.providers.map((p) => p.provider === "claude" ? { ...p, partial: true, firstDate: "2026-11-05" } : p),
  }
  const variants = [sample, partial, { ...sample, firstDate: sample.lastDate }, { ...sample, firstDate: null, lastDate: null }]
  const footer = (summary: typeof sample) => {
    const renderer = new ReceiptRenderer(summary)
    renderer.drawFrame(POSTER_TIME)
    return Buffer.from(renderer.canvas.getContext("2d").getImageData(0, 1800, 700, 120).data)
  }
  const expected = footer(sample)
  for (const variant of variants.slice(1)) expect(footer(variant)).toEqual(expected)
})

test("the branded QR decodes to the marketing URL from the whole poster at full and half size", async () => {
  const poster = await loadImage(new ReceiptRenderer(demoSummary()).png(POSTER_TIME))
  expect([poster.width, poster.height]).toEqual([WIDTH, HEIGHT])
  for (const width of [WIDTH, WIDTH / 2]) {
    const height = width * HEIGHT / WIDTH
    const ctx = createCanvas(width, height).getContext("2d")
    ctx.drawImage(poster, 0, 0, width, height)
    const { data } = ctx.getImageData(0, 0, width, height)
    const decoded = jsQR(data, width, height, { inversionAttempts: "dontInvert" })
    expect(decoded?.data).toBe("https://getlinkbunny.com/ai-wrap?utm_source=ai-wrap&utm_medium=qr")
  }
})

test("three tools are named on the receipt and in the share text, and the poster renders", () => {
  const sample = demoSummary()
  const antigravity = { ...sample.providers[1], provider: "antigravity" as const, name: "Antigravity", sessions: 3, reasoning: null, toolRequests: 3 }
  const summary = { ...sample, sessions: sample.sessions + 3, providers: [...sample.providers, antigravity] }
  const receipt = receiptText(summary)
  expect(receipt.intro).toBe("CLAUDE CODE + CODEX + ANTIGRAVITY")
  expect(receipt.sessionLines).toEqual(["726 CLAUDE CODE", "458 CODEX", "3 ANTIGRAVITY"])
  expect(shareText(summary)).toContain("(726 Claude Code, 458 Codex, 3 Antigravity)")
  for (const pricing of [summary.pricing, null]) expect(new ReceiptRenderer({ ...summary, pricing }).png(POSTER_TIME).length).toBeGreaterThan(0)
})
