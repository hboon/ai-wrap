import { describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { chmodSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { claudeAssistant, claudeUser, codexMeta, codexTokenCount, SECRET, SECRET_PATH, tempDir, writeJSONL } from "./helpers.ts"

const CLI = join(import.meta.dir, "..", "src", "cli.ts")
const thisYear = new Date().getUTCFullYear()
const at = (monthDay: string, time = "10:00:00") => `${thisYear}-${monthDay}T${time}Z`

/** A fake home with one Claude Code and one Codex store, so the real home is never read. */
function fakeHome() {
  const home = tempDir("ai-wrap-home-")
  writeJSONL(join(home, ".claude", "projects", "-Users-someone-secret-project", "session-1.jsonl"), [
    claudeUser({ session: "session-1", at: at("01-02") }),
    claudeAssistant({ session: "session-1", id: "msg_1", at: at("01-02", "10:00:01"), input: 1_000, output: 200, cacheRead: 9_000 }),
  ])
  writeJSONL(join(home, ".codex", "sessions", String(thisYear), "01", "03", "rollout-x.jsonl"), [
    codexMeta({ id: "thread-1", at: at("01-03") }),
    codexTokenCount(at("01-03", "10:00:01"), [5_000, 4_000, 300], [5_000, 4_000, 300]),
  ])
  return home
}

function run(args: string[], options: { cwd: string; home: string; env?: Record<string, string> }) {
  const env: Record<string, string> = { PATH: process.env.PATH ?? "", HOME: options.home, TZ: "UTC", ...options.env }
  const result = spawnSync("bun", [CLI, ...args], { cwd: options.cwd, env, encoding: "utf8", timeout: 120_000 })
  return { code: result.status, stdout: result.stdout, stderr: result.stderr }
}

describe("cli", () => {
  test("help and bad usage", () => {
    const home = tempDir()
    expect(run(["--help"], { cwd: home, home }).code).toBe(0)
    const bad = run(["--bogus"], { cwd: home, home })
    expect(bad.code).toBe(2)
    expect(bad.stderr).toContain("--help")
    expect(run(["--tz", "Mars/Olympus"], { cwd: home, home }).code).toBe(2)
    expect(run(["--year", String(thisYear + 1)], { cwd: home, home }).code).toBe(2)
    const missing = run(["--claude-root", join(home, "nope")], { cwd: home, home })
    expect(missing.code).toBe(2)
    expect(missing.stderr).toContain("not found")
  })

  test("busiest hour defaults to local time and follows --tz", () => {
    const home = tempDir("ai-wrap-home-")
    for (let day = 1; day <= 5; day++) {
      const timestamp = `2025-01-0${day}T18:30:00Z`
      const session = `session-${day}`
      writeJSONL(join(home, ".claude", "projects", "fixture", `${session}.jsonl`), [
        claudeUser({ session, at: timestamp }),
        claudeAssistant({ session, id: `msg_${day}`, at: timestamp }),
      ])
    }
    const options = { cwd: home, home, env: { TZ: "Asia/Kathmandu" } }
    const args = ["--year", "2025", "--dry-run", "--json"]
    const local = run(args, options)
    expect(local.code).toBe(0)
    expect(JSON.parse(local.stdout)).toMatchObject({ sessions: 5, peakHour: 0 })
    expect(local.stderr).toContain("Busiest hour    12:00 am")

    const utc = run([...args, "--tz", "UTC"], options)
    expect(utc.code).toBe(0)
    expect(JSON.parse(utc.stdout)).toMatchObject({ timeZone: "UTC", sessions: 5, peakHour: 18 })
    expect(utc.stderr).toContain("Busiest hour    6:00 pm")
  })

  test("writes the video, poster and text into the invoking directory and never overwrites", () => {
    const home = fakeHome()
    const cwd = tempDir("ai-wrap-cwd-")
    const first = run(["--json"], { cwd, home })
    expect(first.code).toBe(0)
    const summary = JSON.parse(first.stdout)
    expect(summary.sessions).toBe(2)
    expect(summary.totalTokens).toBe(10_000 + 200 + 5_000 + 300)
    expect(summary.cachePercent).toBe(Math.round((13_000 / 15_000) * 100))
    expect(readdirSync(cwd).sort()).toEqual([`ai-wrap-${thisYear}.mp4`, `ai-wrap-${thisYear}.png`, `ai-wrap-${thisYear}.txt`])

    const probe = spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,pix_fmt,width,height,nb_frames:format=duration", "-of", "json", join(cwd, `ai-wrap-${thisYear}.mp4`)], { encoding: "utf8" })
    const info = JSON.parse(probe.stdout)
    expect(info.streams).toHaveLength(1)
    expect(info.streams[0]).toMatchObject({ codec_name: "h264", pix_fmt: "yuv420p", width: 1080, height: 1920 })
    expect(Number(info.format.duration)).toBeCloseTo(15, 1)

    const before = statSync(join(cwd, `ai-wrap-${thisYear}.txt`)).mtimeMs
    const second = run(["--no-video", "-q"], { cwd, home })
    expect(second.code).toBe(0)
    expect(second.stderr).toBe("")
    expect(readdirSync(cwd).sort()).toEqual([`ai-wrap-${thisYear}-2.png`, `ai-wrap-${thisYear}-2.txt`, `ai-wrap-${thisYear}.mp4`, `ai-wrap-${thisYear}.png`, `ai-wrap-${thisYear}.txt`])
    expect(statSync(join(cwd, `ai-wrap-${thisYear}.txt`)).mtimeMs).toBe(before)

    for (const name of readdirSync(cwd).filter((n) => n.endsWith(".txt"))) {
      const text = readFileSync(join(cwd, name), "utf8")
      expect(text).not.toContain(SECRET)
      expect(text).not.toContain("secret-project")
    }
    for (const leak of [SECRET, SECRET_PATH, "secret-project", "session-1", "thread-1", "msg_1", home]) expect(first.stdout).not.toContain(leak)
  }, 120_000)

  test("--output, --dry-run and a missing FFmpeg", () => {
    const home = fakeHome()
    const cwd = tempDir("ai-wrap-cwd-")
    const dry = run(["--dry-run"], { cwd, home })
    expect(dry.code).toBe(0)
    expect(readdirSync(cwd)).toEqual([])

    const noFFmpeg = run(["-o", "out/nested", "--ffmpeg", join(home, "no-ffmpeg")], { cwd, home })
    expect(noFFmpeg.code).toBe(3)
    expect(noFFmpeg.stderr).toContain("No video")
    expect(readdirSync(join(cwd, "out", "nested")).sort()).toEqual([`ai-wrap-${thisYear}.png`, `ai-wrap-${thisYear}.txt`])
  })

  test("a failing encoder keeps the poster and text and explains why", () => {
    const home = fakeHome()
    const cwd = tempDir("ai-wrap-cwd-")
    const fake = join(home, "fake-ffmpeg")
    writeFileSync(fake, '#!/bin/sh\nfor a in "$@"; do [ "$a" = "-encoders" ] && echo " V..... libx264" && exit 0; done\necho "fake encoder broke" >&2\nexit 1\n')
    chmodSync(fake, 0o755)
    const result = run(["--ffmpeg", fake], { cwd, home })
    expect(result.code).toBe(3)
    expect(result.stderr).toContain("fake encoder broke")
    expect(readdirSync(cwd).sort()).toEqual([`ai-wrap-${thisYear}.png`, `ai-wrap-${thisYear}.txt`])
  })

  test("explicit roots: config dir and projects dir resolve to one root; links inside a root are not followed", () => {
    const home = fakeHome()
    const cwd = tempDir("ai-wrap-cwd-")
    const outside = tempDir("ai-wrap-outside-")
    writeJSONL(join(outside, "elsewhere.jsonl"), [claudeAssistant({ session: "x", id: "outside", at: at("01-05"), input: 777_777, output: 1 })])
    symlinkSync(join(outside, "elsewhere.jsonl"), join(home, ".claude", "projects", "-Users-someone-secret-project", "linked.jsonl"))
    const extra = join(home, "accounts", "work")
    writeJSONL(join(extra, "projects", "p", "s.jsonl"), [claudeAssistant({ session: "work", id: "msg_work", at: at("01-04"), input: 1, output: 1, cacheRead: 0 })])
    mkdirSync(join(home, "linked-root-parent"))
    symlinkSync(extra, join(home, "linked-root-parent", "work-link"))

    const result = run(["--json", "--dry-run", "--no-codex", "--claude-root", extra, "--claude-root", join(extra, "projects"), "--claude-root", join(home, "linked-root-parent", "work-link")], { cwd, home })
    expect(result.code).toBe(0)
    const summary = JSON.parse(result.stdout)
    expect(summary.providers).toHaveLength(1)
    expect(summary.providers[0].roots).toBe(2)
    expect(summary.input).toBe(10_000 + 1)
    expect(result.stderr).toContain("--claude-root")

    // A symlinked projects folder inside a default root is not followed.
    const linkedHome = tempDir("ai-wrap-home-")
    mkdirSync(join(linkedHome, ".claude"))
    symlinkSync(join(home, ".claude", "projects"), join(linkedHome, ".claude", "projects"))
    const linked = run(["--json", "--dry-run", "--no-codex"], { cwd, home: linkedHome })
    expect(linked.code).toBe(1)
    expect(linked.stderr).toContain("no projects folder")

    const only = run(["--json", "--dry-run", "--no-default-roots", "--claude-root", extra], { cwd, home })
    expect(JSON.parse(only.stdout).input).toBe(1)
  })

  test("CLAUDE_CONFIG_DIR and CODEX_HOME are used as default roots", () => {
    const home = tempDir("ai-wrap-home-")
    const claudeDir = join(home, "custom-claude")
    const codexDir = join(home, "custom-codex")
    writeJSONL(join(claudeDir, "projects", "p", "s.jsonl"), [claudeAssistant({ session: "s", id: "m", at: at("02-01"), input: 4, output: 1, cacheRead: 0 })])
    writeJSONL(join(codexDir, "archived_sessions", "rollout-y.jsonl"), [codexMeta({ id: "y", at: at("02-02") }), codexTokenCount(at("02-02", "10:00:01"), [6, 0, 1], [6, 0, 1])])
    const result = run(["--json", "--dry-run"], { cwd: home, home, env: { CLAUDE_CONFIG_DIR: claudeDir, CODEX_HOME: codexDir } })
    expect(result.code).toBe(0)
    expect(JSON.parse(result.stdout).input).toBe(10)
  })

  test("--demo renders the made-up sample", () => {
    const cwd = tempDir("ai-wrap-cwd-")
    const result = run(["--demo", "--no-video"], { cwd, home: cwd })
    expect(result.code).toBe(0)
    expect(readFileSync(join(cwd, "ai-wrap-sample-2026.txt"), "utf8")).toContain("sample numbers")
    expect(readFileSync(join(cwd, "ai-wrap-sample-2026.txt"), "utf8")).toContain("$174 at API rates")
    const priced = run(["--demo", "--dry-run", "--json"], { cwd, home: cwd })
    expect(JSON.parse(priced.stdout).pricing.amountUSD).toBe("174.30")
    const dry = run(["--demo", "--no-pricing", "--dry-run", "--json"], { cwd, home: cwd })
    expect(dry.code).toBe(0)
    const summary = JSON.parse(dry.stdout)
    expect(summary.pricing).toBeNull()
    expect(summary.providers[0].pricing).toBeUndefined()
    expect(dry.stderr).not.toContain("API rates")
  })

  test("--poster-only writes just a PNG without invoking FFmpeg", () => {
    const home = tempDir("ai-wrap-home-")
    const cwd = tempDir("ai-wrap-cwd-")
    const result = run(["--demo", "--poster-only", "--ffmpeg", join(home, "no-ffmpeg")], { cwd, home })
    expect(result.code).toBe(0)
    expect(readdirSync(cwd)).toEqual(["ai-wrap-sample-2026.png"])
  })

  test("existing roots with no usage in the year produce no artifacts", () => {
    const home = tempDir("ai-wrap-home-")
    const cwd = tempDir("ai-wrap-cwd-")
    mkdirSync(join(home, ".claude", "projects"), { recursive: true })
    mkdirSync(join(home, ".codex", "sessions"), { recursive: true })
    const result = run(["--poster-only"], { cwd, home })
    expect(result.code).toBe(1)
    expect(result.stderr).toContain("usage found")
    expect(readdirSync(cwd)).toEqual([])
  })
})
