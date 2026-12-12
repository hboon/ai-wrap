#!/usr/bin/env node
import { mkdir, mkdtemp, readFile, rmdir, unlink, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { demoSummary } from "./demo.ts"
import { compact, grouped, hourLabel } from "./format.ts"
import { zstdSupported } from "./lines.ts"
import { chooseBase, publish } from "./output.ts"
import { pricingLines } from "./pricing.ts"
import { discoverRoots, expandHome, tildify, type Provider } from "./roots.ts"
import { scan } from "./scan.ts"
import { shareText } from "./share.ts"
import { PRICING_NOTES, PROVIDER_NAMES, publicSummary, type Summary } from "./summary.ts"
import { isValidTimeZone, localParts, proseDate, systemTimeZone, yearPeriod } from "./time.ts"

const HELP = `ai-wrap: a 15-second portrait recap of your Claude Code, Codex and Antigravity usage

Usage:
  ai-wrap [options]

Reads the usage logs Claude Code, Codex and the Antigravity CLI keep on this
machine, then writes
ai-wrap-<year>.mp4 (1080x1920, 15 s, silent), ai-wrap-<year>.png (poster) and
ai-wrap-<year>.txt (share text) into the current directory. Existing files are
never replaced: a -2, -3, ... suffix is added instead. Nothing leaves your machine.

Examples:
  ai-wrap                                  # this year, default log folders
  ai-wrap --dry-run                        # show the numbers, write nothing
  ai-wrap -o ~/Movies --year 2025
  ai-wrap --claude-root ~/.claude-work --claude-root ~/.claude-personal
  ai-wrap --no-default-roots --codex-root /backup/codex
  ai-wrap --demo                           # render the built-in sample

Options:
  -o, --output <dir>      Folder for the files (default: current directory)
      --year <yyyy>       Calendar year (default: this year in --tz)
      --tz <zone>         IANA time zone for dates and hours (default: ${systemTimeZone()})
      --claude-root <dir> Extra Claude Code folder: a config dir (like ~/.claude)
                          or its projects/ folder. Repeatable.
      --codex-root <dir>  Extra Codex folder: a Codex home (like ~/.codex) or a
                          sessions folder. Repeatable.
      --antigravity-root <dir>
                          Extra Antigravity CLI folder: a CLI data dir (like
                          ~/.gemini/antigravity-cli) or its brain/ folder. Repeatable.
      --no-default-roots  Only read folders given with the --*-root options
      --no-claude         Skip Claude Code
      --no-codex          Skip Codex
      --no-antigravity    Skip Antigravity
  -n, --dry-run           Scan and print the summary; write no files
      --json              Print the summary as JSON on stdout
      --no-video          Write the poster and share text only
      --poster-only       Write only the PNG poster
      --no-pricing        Hide the USD API-rate estimate in all output
      --demo              Use made-up sample numbers instead of your logs
      --ffmpeg <path>     FFmpeg to use (default: $AI_WRAP_FFMPEG or ffmpeg on PATH)
  -q, --quiet             Only print errors
  -h, --help              Show this help
      --version           Print the version

Default folders: $CLAUDE_CONFIG_DIR, ~/.claude, ~/.config/claude (Claude Code);
$CODEX_HOME, ~/.codex (Codex); ~/.gemini/antigravity-cli (Antigravity). Only
session logs inside them are read.

Exit codes: 0 done, 1 failed, 2 bad usage, 3 poster and text written but no
video (FFmpeg with libx264 missing or the encode failed).
`

class UsageError extends Error {}

async function version(): Promise<string> {
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"))
  return String(pkg.version)
}

function parse(argv: string[]) {
  try {
    return parseArgs({
      args: argv,
      allowPositionals: false,
      options: {
        output: { type: "string", short: "o" },
        year: { type: "string" },
        tz: { type: "string" },
        "claude-root": { type: "string", multiple: true },
        "codex-root": { type: "string", multiple: true },
        "antigravity-root": { type: "string", multiple: true },
        "no-default-roots": { type: "boolean" },
        "no-claude": { type: "boolean" },
        "no-codex": { type: "boolean" },
        "no-antigravity": { type: "boolean" },
        "dry-run": { type: "boolean", short: "n" },
        json: { type: "boolean" },
        "no-video": { type: "boolean" },
        "poster-only": { type: "boolean" },
        "no-pricing": { type: "boolean" },
        demo: { type: "boolean" },
        ffmpeg: { type: "string" },
        quiet: { type: "boolean", short: "q" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean" },
      },
    }).values
  } catch (error) {
    throw new UsageError((error as Error).message)
  }
}

function summaryLines(summary: Summary): string[] {
  const range = summary.firstDate && summary.lastDate ? `${proseDate(summary.firstDate)} to ${proseDate(summary.lastDate)}, ${summary.year}` : String(summary.year)
  const lines = [
    `${summary.synthetic ? "Sample data (made up)" : "Summary"}: ${range}, ${summary.yearToDate ? "year to date" : "full year"}, ${summary.timeZone}`,
    `  Session starts  ${grouped(summary.sessions)}${summary.providers.map((p) => `  ${p.name} ${grouped(p.sessions)}`).join("")}`,
    `  Total tokens    ${compact(summary.totalTokens)}  (input ${compact(summary.input)}, output ${compact(summary.output)})`,
    `  Caching         ${summary.cachePercent === null ? "no cache data" : `${summary.cachePercent}%  (${compact(summary.cacheRead)} of ${compact(summary.cacheKnownInput)} input tokens were cache reads)`}`,
    `  Busiest hour    ${summary.peakHour === null ? "not shown (too few starts or a tie)" : hourLabel(summary.peakHour)}`,
  ]
  if (summary.pricing) lines.splice(3, 0, ...pricingLines(summary.pricing).map((line) => `  ${line}`))
  if (!summary.synthetic) {
    lines.push("Coverage")
    for (const p of summary.providers) {
      const s = p.stats
      const dates = p.firstDate ? `${proseDate(p.firstDate)} to ${proseDate(p.lastDate!)}` : "no usage in this period"
      const skipped = [
        s.lines.corrupt && `${grouped(s.lines.corrupt)} unreadable lines`,
        s.lines.truncatedTail && `${grouped(s.lines.truncatedTail)} unfinished last lines`,
        s.lines.oversized && `${grouped(s.lines.oversized)} oversized lines`,
        s.unreadableFiles && `${grouped(s.unreadableFiles)} files failed to read`,
        s.unidentifiedRecords && `${grouped(s.unidentifiedRecords)} usage records without a message ID`,
        s.incompleteRecords && `${grouped(s.incompleteRecords)} incomplete usage records (no time, token count or completion)`,
        s.conflictingRecords && `${grouped(s.conflictingRecords)} usage records with conflicting copies`,
        s.unsupportedFiles && `${grouped(s.unsupportedFiles)} compressed files skipped (needs Node 22.15+ for .zst)`,
      ].filter(Boolean)
      lines.push(`  ${p.name.padEnd(12)} ${dates}; ${grouped(s.files)} files, ${grouped(s.filesWithUsage)} with usage${skipped.length ? `; skipped ${skipped.join(", ")}` : ""}`)
    }
  }
  if (summary.notes.length) {
    lines.push("Notes")
    for (const note of summary.notes) lines.push(`  ${note}`)
  }
  return lines
}

async function main(argv: string[]): Promise<number> {
  const values = parse(argv)
  if (values.help) {
    process.stdout.write(HELP)
    return 0
  }
  if (values.version) {
    process.stdout.write(`${await version()}\n`)
    return 0
  }
  const quiet = values.quiet === true
  const say = (line = "") => {
    if (!quiet) process.stderr.write(`${line}\n`)
  }
  const home = homedir()
  const nowMs = Date.now()

  const timeZone = values.tz ?? systemTimeZone()
  if (!isValidTimeZone(timeZone)) throw new UsageError(`Unknown time zone "${timeZone}". Use an IANA name such as Europe/Berlin.`)
  const currentYear = localParts(nowMs, timeZone).year
  let year = currentYear
  if (values.year !== undefined) {
    if (!/^\d{4}$/.test(values.year)) throw new UsageError(`--year must be a four-digit year, got "${values.year}"`)
    year = Number(values.year)
    if (year > currentYear) throw new UsageError(`${year} has not started yet in ${timeZone}`)
  }
  const explicitRoots = values["claude-root"] || values["codex-root"] || values["antigravity-root"]
  if (values.demo && (explicitRoots || values.year)) throw new UsageError("--demo uses built-in sample numbers; it cannot be combined with --year or log folders")

  const providers: Provider[] = []
  if (!values["no-claude"]) providers.push("claude")
  if (!values["no-codex"]) providers.push("codex")
  if (!values["no-antigravity"]) providers.push("antigravity")
  if (providers.length === 0) throw new UsageError("--no-claude, --no-codex and --no-antigravity leave nothing to read")
  if (values["no-default-roots"] && !explicitRoots && !values.demo) {
    throw new UsageError("--no-default-roots needs at least one --claude-root, --codex-root or --antigravity-root")
  }

  const outputDir = resolve(process.cwd(), expandHome(values.output ?? ".", home))
  let summary: Summary

  if (values.demo) {
    summary = demoSummary()
  } else {
    const { roots, problems } = await discoverRoots({
      home,
      env: process.env,
      claudeRoots: values["claude-root"] ?? [],
      codexRoots: values["codex-root"] ?? [],
      antigravityRoots: values["antigravity-root"] ?? [],
      useDefaults: !values["no-default-roots"],
      providers,
    })
    const explicitProblems = problems.filter((p) => p.candidate.explicit)
    if (explicitProblems.length) {
      throw new UsageError(explicitProblems.map((p) => `${p.candidate.origin} ${p.candidate.path}: ${p.reason}`).join("\n"))
    }
    say("Reading")
    for (const problem of problems) {
      if (problem.reason !== "not found") say(`  Skipped ${tildify(problem.candidate.path, home)}: ${problem.reason}  [${problem.candidate.origin}]`)
    }
    for (const root of roots) {
      const via = root.realPath !== resolve(root.path) ? ` (link to ${tildify(root.realPath, home)})` : ""
      say(`  ${PROVIDER_NAMES[root.provider].padEnd(11)}  ${tildify(root.path, home)}${via}  [${root.origin}]`)
    }
    if (roots.length === 0) {
      say("  (no log folders found)")
      process.stderr.write("No Claude Code, Codex or Antigravity log folders found. Point to one with --claude-root, --codex-root or --antigravity-root.\n")
      return 1
    }
    if (!zstdSupported() && providers.includes("codex")) say("  Note: this Node has no zstd support, so compressed Codex logs (.jsonl.zst) will be skipped. Use Node 22.15 or newer.")

    const showProgress = !quiet && process.stderr.isTTY
    let lastDraw = 0
    const result = await scan(roots, providers, yearPeriod(year, timeZone, nowMs), nowMs, (progress) => {
      if (!showProgress) return
      const now = Date.now()
      if (now - lastDraw < 100 && progress.done !== progress.total) return
      lastDraw = now
      process.stderr.write(`\r  ${PROVIDER_NAMES[progress.provider]} logs ${grouped(progress.done)}/${grouped(progress.total)}\x1b[K`)
    })
    if (showProgress) process.stderr.write("\r\x1b[K")
    summary = result.summary
    if (result.unlistable) process.stderr.write(`Coverage: ${grouped(result.unlistable)} entries could not be listed or were skipped (including nested links).\n`)
    const unsupported = summary.providers.reduce((sum, p) => sum + p.stats.unsupportedFiles, 0)
    if (unsupported) process.stderr.write(`Coverage: ${grouped(unsupported)} compressed Codex logs skipped. Use a current LTS Node release (22.15+ for Zstandard).\n`)
    const unreadable = summary.providers.reduce((sum, p) => sum + p.stats.unreadableFiles, 0)
    if (unreadable) process.stderr.write(`Coverage: ${grouped(unreadable)} log files could not be read completely. Totals may be incomplete.\n`)
  }

  if (values["no-pricing"]) {
    summary.pricing = null
    summary.notes = summary.notes.filter((note) => !PRICING_NOTES.includes(note))
  }
  say()
  for (const line of summaryLines(summary)) say(line)
  if (values.json) process.stdout.write(`${JSON.stringify(publicSummary(summary), null, 2)}\n`)

  if (summary.sessions === 0 && summary.totalTokens === 0) {
    process.stderr.write(`No Claude Code, Codex or Antigravity usage found for ${year}. Check the folders above, or add one with --claude-root, --codex-root or --antigravity-root.\n`)
    return 1
  }
  if (values["dry-run"]) {
    say()
    say("Dry run: no files written.")
    return 0
  }

  // Load the native renderer only when producing files, not for help, version or scans.
  const { POSTER_TIME, ReceiptRenderer } = await import("./render/receipt.ts").catch((error: unknown) => {
    throw new Error(`Could not load the renderer for ${process.platform}/${process.arch}. Install with optional dependencies on this platform (npx --include=optional), using a fresh cache if necessary. ${(error as Error).message}`)
  })
  const { checkFFmpeg, encodeVideo } = await import("./render/encode.ts")
  await mkdir(outputDir, { recursive: true })
  const writeVideo = !values["no-video"] && !values["poster-only"]
  const ffmpeg = expandHome(values.ffmpeg ?? process.env.AI_WRAP_FFMPEG ?? "ffmpeg", home)
  let videoProblem: string | undefined
  if (writeVideo) {
    const check = checkFFmpeg(ffmpeg)
    if (!check.ok) videoProblem = check.reason
  }

  const controller = new AbortController()
  let publishing = false
  const onSignal = () => {
    if (!publishing) controller.abort()
  }
  process.once("SIGINT", onSignal)
  process.once("SIGTERM", onSignal)
  // Everything renders into a fresh private folder first, then all files are published together,
  // so an interrupted run leaves nothing behind and no existing file is ever replaced.
  const workDir = await mkdtemp(join(outputDir, ".ai-wrap-"))
  const written: string[] = []
  try {
    const renderer = new ReceiptRenderer(summary)
    const staged: string[] = []
    if (!values["poster-only"]) {
      await writeFile(join(workDir, "txt"), shareText(summary), { flag: "wx" })
      staged.push("txt")
    }
    await writeFile(join(workDir, "png"), renderer.png(POSTER_TIME), { flag: "wx" })
    staged.push("png")
    if (writeVideo && !videoProblem) {
      const showProgress = !quiet && process.stderr.isTTY
      try {
        await encodeVideo(renderer, ffmpeg, join(workDir, "mp4"), (frame, total) => {
          if (showProgress && (frame % 12 === 0 || frame === total)) process.stderr.write(`\r  Rendering video ${Math.round((frame / total) * 100)}%\x1b[K`)
        }, controller.signal)
        if (!controller.signal.aborted) staged.push("mp4")
      } catch (error) {
        if (controller.signal.aborted) throw error
        // Keep the poster and text; report the encoder failure like a missing encoder.
        videoProblem = (error as Error).message
      }
      if (showProgress) process.stderr.write("\r\x1b[K")
    }
    if (!controller.signal.aborted) {
      publishing = true
      const base = await chooseBase(outputDir, summary.synthetic ? `ai-wrap-sample-${summary.year}` : `ai-wrap-${summary.year}`)
      for (const ext of staged) {
        const target = join(outputDir, `${base}.${ext}`)
        await publish(join(workDir, ext), target)
        written.push(target)
      }
    }
  } catch (error) {
    if (!controller.signal.aborted) throw error
  } finally {
    process.off("SIGINT", onSignal)
    process.off("SIGTERM", onSignal)
    for (const ext of ["txt", "png", "mp4"]) await unlink(join(workDir, ext)).catch(() => {})
    await rmdir(workDir).catch(() => {})
  }
  if (controller.signal.aborted) {
    process.stderr.write("\nStopped. Nothing was written.\n")
    return 130
  }

  say()
  say("Wrote")
  for (const path of written) say(`  ${tildify(path, home)}`)
  if (videoProblem) {
    process.stderr.write(`No video: ${videoProblem}. Install FFmpeg with libx264 (https://ffmpeg.org/download.html), or pass --ffmpeg <executable path>.\n`)
    return 3
  }
  return 0
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code
  },
  (error: unknown) => {
    if (error instanceof UsageError) {
      process.stderr.write(`ai-wrap: ${error.message}\nRun ai-wrap --help for usage.\n`)
      process.exitCode = 2
    } else {
      process.stderr.write(`ai-wrap: ${(error as Error).message ?? error}\n`)
      process.exitCode = 1
    }
  },
)
