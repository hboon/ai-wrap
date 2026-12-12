import { describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { cpSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync } from "node:fs"
import { join, sep } from "node:path"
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

function run(args: string[], options: { cwd: string; home: string; env?: Record<string, string>; preload?: string; cli?: string }) {
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    HOME: options.home,
    USERPROFILE: options.home,
    APPDATA: join(options.home, "AppData", "Roaming"),
    LOCALAPPDATA: join(options.home, "AppData", "Local"),
    XDG_CONFIG_HOME: join(options.home, ".config"),
    TEMP: options.home,
    TMP: options.home,
    TMPDIR: options.home,
    TZ: "UTC",
    ...options.env,
  }
  for (const key of ["SystemRoot", "WINDIR", "ComSpec", "PATHEXT"]) {
    if (process.env[key]) env[key] = process.env[key]!
  }
  const result = spawnSync(process.execPath, ["--no-install", ...(options.preload ? ["--preload", options.preload] : []), options.cli ?? CLI, ...args], { cwd: options.cwd, env, encoding: "utf8", timeout: 120_000 })
  if (result.error) throw result.error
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
    for (const leak of [SECRET, SECRET_PATH, "secret-project", "session-1", "thread-1", "msg_1", home, JSON.stringify(home).slice(1, -1)]) expect(first.stdout).not.toContain(leak)
  }, 120_000)

  test("Antigravity logs join the default scan, and can be skipped or pointed at explicitly", () => {
    const home = fakeHome()
    const cwd = tempDir("ai-wrap-cwd-")
    const logs = join(home, ".gemini", "antigravity-cli", "brain", "conversation-secret", ".system_generated", "logs")
    const rows = [
      { step_index: 0, source: "USER_EXPLICIT", type: "USER_INPUT", status: "DONE", created_at: at("01-04"), content: SECRET },
      { step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: at("01-04", "10:00:01"), model: "gemini-4-hydrogen-low", input_tokens: 2_000, output_tokens: 100, cache_read_tokens: 8_000, tool_calls: [{ name: "read_file", args: { path: SECRET_PATH } }] },
    ]
    writeJSONL(join(logs, "transcript.jsonl"), rows)
    writeJSONL(join(logs, "transcript_full.jsonl"), rows)
    const all = run(["--dry-run", "--json"], { cwd, home })
    expect(all.code).toBe(0)
    const summary = JSON.parse(all.stdout)
    expect(summary.providers.map((p: { name: string }) => p.name)).toEqual(["Claude Code", "Codex", "Antigravity"])
    expect(summary.providers[2]).toMatchObject({ sessions: 1, input: 10_000, output: 100, cacheRead: 8_000, reasoning: null, toolRequests: 1, files: 1, duplicateRecords: 0 })
    expect(summary.providers[2].pricing).toMatchObject({ pricedRecords: 1, unpricedRecords: 0, unrecordedThinkingRecords: 1 })
    expect(summary.totalTokens).toBe(10_000 + 200 + 5_000 + 300 + 10_100)
    expect(all.stderr).toContain("Antigravity  ~")
    expect(all.stderr).toContain("valued at Google's Standard paid Gemini API rates")
    expect(all.stderr).toContain("so the estimate leaves them out (1 records)")
    for (const leak of [SECRET, SECRET_PATH, "conversation-secret", "read_file"]) expect(all.stdout + all.stderr).not.toContain(leak)

    const hidden = run(["--dry-run", "--json", "--no-pricing"], { cwd, home })
    expect(JSON.parse(hidden.stdout)).toMatchObject({ pricing: null })
    expect(hidden.stdout + hidden.stderr).not.toMatch(/Gemini API rates|thinking tokens are not|USD/)
    expect(hidden.stderr).toContain("Its saved logs do not record thinking tokens.")
    const skipped = JSON.parse(run(["--dry-run", "--json", "--no-antigravity"], { cwd, home }).stdout)
    expect(skipped.providers.map((p: { name: string }) => p.name)).toEqual(["Claude Code", "Codex"])
    expect(summary.pricing.pricedRecords).toBe(skipped.pricing.pricedRecords + 1)
    expect(summary.pricing.unpricedRecords).toBe(skipped.pricing.unpricedRecords)
    const only = run(["--dry-run", "--json", "--no-default-roots", "--antigravity-root", join(home, ".gemini", "antigravity-cli")], { cwd, home })
    expect(JSON.parse(only.stdout).totalTokens).toBe(10_100)
    const missing = run(["--antigravity-root", join(home, "nope")], { cwd, home })
    expect(missing.code).toBe(2)
    expect(missing.stderr).toContain("--antigravity-root")
    expect(run(["--no-claude", "--no-codex", "--no-antigravity"], { cwd, home }).code).toBe(2)
  })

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
    const result = run(["--ffmpeg", process.execPath], { cwd, home, preload: join(import.meta.dir, "fixtures", "failing-encoder.ts") })
    expect(result.code).toBe(3)
    expect(result.stderr).toContain("fake encoder broke")
    expect(readdirSync(cwd).sort()).toEqual([`ai-wrap-${thisYear}.png`, `ai-wrap-${thisYear}.txt`])
  })

  test("explicit roots: config dir and projects dir resolve to one root; links inside a root are not followed", () => {
    const home = fakeHome()
    const cwd = tempDir("ai-wrap-cwd-")
    const outside = tempDir("ai-wrap-outside-")
    writeJSONL(join(outside, "elsewhere.jsonl"), [claudeAssistant({ session: "x", id: "outside", at: at("01-05"), input: 777_777, output: 1 })])
    symlinkSync(outside, join(home, ".claude", "projects", "linked-outside"), "junction")
    const extra = join(home, "accounts", "work")
    writeJSONL(join(extra, "projects", "p", "s.jsonl"), [claudeAssistant({ session: "work", id: "msg_work", at: at("01-04"), input: 1, output: 1, cacheRead: 0 })])
    mkdirSync(join(home, "linked-root-parent"))
    symlinkSync(extra, join(home, "linked-root-parent", "work-link"), "junction")

    const result = run(["--json", "--dry-run", "--no-codex", "--no-antigravity", "--claude-root", extra, "--claude-root", join(extra, "projects"), "--claude-root", join(home, "linked-root-parent", "work-link")], { cwd, home })
    expect(result.code).toBe(0)
    const summary = JSON.parse(result.stdout)
    expect(summary.providers).toHaveLength(1)
    expect(summary.providers[0].roots).toBe(2)
    expect(summary.input).toBe(10_000 + 1)
    expect(result.stderr).toContain("--claude-root")
    expect(result.stderr).toContain("nested links")

    // A symlinked projects folder inside a default root is not followed.
    const linkedHome = tempDir("ai-wrap-home-")
    mkdirSync(join(linkedHome, ".claude"))
    symlinkSync(join(home, ".claude", "projects"), join(linkedHome, ".claude", "projects"), "junction")
    const linked = run(["--json", "--dry-run", "--no-codex"], { cwd, home: linkedHome })
    expect(linked.code).toBe(1)
    expect(linked.stderr).toContain("no projects folder")

    const only = run(["--json", "--dry-run", "--no-default-roots", "--claude-root", extra], { cwd, home })
    expect(JSON.parse(only.stdout).input).toBe(1)
  })

  test("CLAUDE_CONFIG_DIR and CODEX_HOME are used as default roots", () => {
    const home = tempDir("ai-wrap-home-")
    const claudeDir = join(home, "custom, claude 日本語")
    const codexDir = join(home, "custom-codex")
    writeJSONL(join(claudeDir, "projects", "p", "s.jsonl"), [claudeAssistant({ session: "s", id: "m", at: at("02-01"), input: 4, output: 1, cacheRead: 0 })])
    writeJSONL(join(codexDir, "archived_sessions", "rollout-y.jsonl"), [codexMeta({ id: "y", at: at("02-02") }), codexTokenCount(at("02-02", "10:00:01"), [6, 0, 1], [6, 0, 1])])
    const result = run(["--json", "--dry-run"], { cwd: home, home, env: { CLAUDE_CONFIG_DIR: claudeDir, CODEX_HOME: `~${sep}custom-codex` } })
    expect(result.code).toBe(0)
    expect(JSON.parse(result.stdout).input).toBe(10)
    expect(result.stderr).toContain(`~${sep}custom, claude 日本語`)
    const explicit = run(["--json", "--dry-run", "--no-default-roots", "--claude-root", `~${sep}custom, claude 日本語`], { cwd: home, home })
    expect(JSON.parse(explicit.stdout).input).toBe(4)
    const alternative = join(home, "alternative")
    writeJSONL(join(alternative, "projects", "p", "s.jsonl"), [claudeAssistant({ session: "s2", id: "m2", at: at("02-01"), input: 8, output: 1 })])
    const legacy = run(["--json", "--dry-run"], { cwd: home, home, env: { CLAUDE_CONFIG_DIR: `${join(home, "missing")},${alternative}`, CODEX_HOME: codexDir } })
    expect(JSON.parse(legacy.stdout).input).toBe(14)
  })

  test("tilde output is expanded even when the shell does not expand it", () => {
    const home = tempDir()
    const cwd = tempDir()
    const result = run(["--demo", "--poster-only", "-o", `~${sep}output 日本語`], { cwd, home })
    expect(result.code).toBe(0)
    expect(readdirSync(join(home, "output 日本語"))).toEqual(["ai-wrap-sample-2026.png"])
    expect(readdirSync(cwd)).toEqual([])
  })

  test("help, version and a synthetic dry run work with no renderer installed", () => {
    const home = fakeHome()
    const cwd = tempDir()
    const isolated = tempDir()
    cpSync(join(import.meta.dir, "..", "src"), join(isolated, "src"), { recursive: true })
    cpSync(join(import.meta.dir, "..", "package.json"), join(isolated, "package.json"))
    const cli = join(isolated, "src", "cli.ts")
    const options = { cwd, home, cli }
    expect(run(["--help"], options).code).toBe(0)
    expect(run(["--version"], options).stdout.trim()).toBe("0.2.0")
    const dry = run(["--dry-run", "--json"], options)
    expect(dry.code).toBe(0)
    expect(JSON.parse(dry.stdout).totalTokens).toBe(15_500)
    const render = run(["--demo", "--poster-only"], options)
    expect(render.code).toBe(1)
    expect(render.stderr).toContain("Could not load the renderer")
    expect(render.stderr).toContain("--include=optional")
    expect(readdirSync(cwd)).toEqual([])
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
