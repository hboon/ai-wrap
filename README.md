# ai-wrap

ai-wrap reads the usage logs Claude Code, Codex and the Antigravity CLI already keep on your machine and turns a year of them into a 15-second portrait video: session starts, total tokens, an estimate at API rates and how much of your input came from the prompt cache.

[ai-wrap website](https://getlinkbunny.com/ai-wrap) · [Source on GitHub](https://github.com/hboon/ai-wrap) · [Report an issue](https://github.com/hboon/ai-wrap/issues)

It writes three files into the folder you run it from:

- `ai-wrap-2026.mp4`: 1080×1920, 15 seconds, silent, H.264
- `ai-wrap-2026.png`: the closing frame, as a poster
- `ai-wrap-2026.txt`: the same numbers as text, to paste next to the video

It never replaces a file. If `ai-wrap-2026.mp4` is already there, the next run writes `ai-wrap-2026-2.*`.

ai-wrap makes no network requests. Its output files hold aggregate numbers and dates (no prompts, code, paths, project names or account IDs). npm or Bun may contact the registry to resolve and download the package and its dependencies.

The branded QR on the poster and video points to `https://getlinkbunny.com/ai-wrap?utm_source=ai-wrap&utm_medium=qr`. The same URL is used for every render; its tags identify ai-wrap as the source and QR as the medium, not unique scans or completed CLI runs.

## Run it

Once published on npm, run ai-wrap in the folder where you want the output files:

```bash
npx @hboon/ai-wrap
```

Use `bunx @hboon/ai-wrap` if you prefer Bun. To try it without reading your logs, run `npx @hboon/ai-wrap --demo --poster-only`.

You need:

- A current LTS Node release, preferably Node 24 or newer (Node 22.15+ has Zstandard support). Node 20 and older Node 22 releases run the CLI in partial-history mode: compressed Codex logs (`.jsonl.zst`) are skipped and ai-wrap reports the missing coverage. Use a supported, patched Node release for full ordinary log history.
- For MP4 output, [FFmpeg](https://ffmpeg.org/download.html) with the libx264 encoder on your `PATH`: for example, `brew install ffmpeg` on macOS or your Linux distribution’s FFmpeg package. On Windows, use a compatible `ffmpeg.exe` with libx264. FFmpeg is not bundled; check `ffmpeg -hide_banner -encoders` for libx264, or pass `--ffmpeg <executable path>`. If you request video and FFmpeg is missing or fails, ai-wrap writes the poster and share text and exits with code 3.

The packaged CLI has been tested on macOS (Apple silicon). Intel macOS, GNU Linux x64/ARM64, Linux musl x64/ARM64 and Windows x64/ARM64 are supported by the renderer dependency's prebuilt binaries, but ai-wrap has not been tested on those targets. Use a supported 64-bit Node build for your OS, CPU and (on Linux) libc. npm installs the matching [@napi-rs/canvas](https://github.com/Brooooooklyn/canvas) optional binary, not every platform binary. Do not copy installed dependencies between platforms. ai-wrap and its runtime dependencies use no install scripts.

Help, version and dry runs do not need the native renderer. Poster and video output do.

On Windows, if PowerShell blocks `npx.ps1`, use `npx.cmd`. Quote paths with spaces and use the real FFmpeg executable, not a batch file:

```powershell
npx.cmd "@hboon/ai-wrap" --codex-root "~\.codex" -o "~\Videos" --ffmpeg "C:\Program Files\FFmpeg\bin\ffmpeg.exe"
```

In WSL, Linux Node uses the Linux home directory and Linux renderer. Pass explicit roots to read accessible Windows logs.

### Run offline

ai-wrap reads logs and renders offline once its dependencies are installed. For offline use with `npx`, first run the same package from the same npm cache while online:

```bash
npx --yes --include=optional @hboon/ai-wrap@0.1.0 --version
npx --offline --yes --include=optional @hboon/ai-wrap@0.1.0
```

The native canvas binary for your platform is an npm optional dependency, so both commands enable optional dependencies. An npm cache that contains the tarball or the canvas JavaScript package alone can still be missing that binary. If a cached run reports `Cannot find native binding`, add `--cache <directory>` before `@hboon/ai-wrap@0.1.0` in both commands, using a new cache directory.

### Run from a checkout or an unpublished package

In a local checkout:

```bash
pnpm i
npm pack                                  # builds dist/ and writes hboon-ai-wrap-0.1.0.tgz
ai_wrap_tarball="$PWD/hboon-ai-wrap-0.1.0.tgz"
cd ~/Movies
npx --yes --include=optional --package "$ai_wrap_tarball" ai-wrap
```

Use `bunx --package "$ai_wrap_tarball" ai-wrap` to run the same tarball with Bun. To use the tarball offline, substitute `--package "$ai_wrap_tarball" ai-wrap` for `@hboon/ai-wrap@0.1.0` in both offline setup commands above.

From the checkout you can also run `bun src/cli.ts`, or run `bun run build` followed by `node dist/cli.js`. ai-wrap is a CLI, not a library API.

## Examples

```bash
npx @hboon/ai-wrap                          # this year so far, default log folders
npx @hboon/ai-wrap --dry-run                # print the numbers, write nothing
npx @hboon/ai-wrap --year 2025 -o ~/Movies  # a past year, into another folder
npx @hboon/ai-wrap --tz Europe/Berlin       # bucket dates and hours in another time zone
npx @hboon/ai-wrap --json --dry-run         # the summary as JSON on stdout
npx @hboon/ai-wrap --no-pricing             # hide the API-rate estimate
npx @hboon/ai-wrap --demo                   # the built-in sample (made-up numbers)
npx @hboon/ai-wrap --demo --poster-only     # just the sample PNG, no FFmpeg needed
```

Run `npx @hboon/ai-wrap --help` for every option.

## Which logs it reads

By default ai-wrap looks in:

- Claude Code: `$CLAUDE_CONFIG_DIR`, `~/.claude` and `~/.config/claude` (it reads the `projects/` folder inside each)
- Codex: `$CODEX_HOME` and `~/.codex` (it reads `sessions/` and `archived_sessions/`)
- Antigravity CLI: `~/.gemini/antigravity-cli` (it reads `brain/<conversation>/.system_generated/logs/`)

If you use several Claude Code or Codex accounts with separate config folders, add each one:

```bash
npx @hboon/ai-wrap --claude-root ~/.claude-work --claude-root ~/.claude-personal --codex-root ~/codex-backup
```

Each `--claude-root` can be a config folder or its `projects/` folder. Each `--codex-root` can be a Codex home or a sessions folder. Each `--antigravity-root` can be an Antigravity CLI data folder or its `brain/` folder. Skip a tool with `--no-claude`, `--no-codex` or `--no-antigravity`. Add `--no-default-roots` to read only the folders you list. ai-wrap does not guess which account a log belongs to; a folder is just a folder.

On native Windows, `~` means `%USERPROFILE%`. An existing directory in `CLAUDE_CONFIG_DIR` or `CODEX_HOME` is treated as one path even if its name contains commas.

It only opens session logs inside those folders (`*.jsonl` for Claude Code, `rollout-*.jsonl`, `.jsonl.zst` and `.jsonl.gz` for Codex, `transcript.jsonl` for Antigravity, or `transcript_full.jsonl` when that is the only copy). It doesn't follow symlinks below the folder you pick, and it never writes to the log folders.

## What it counts

**Session starts.** Top-level sessions that started in the year. Claude Code subagents and Codex subagent threads add tokens but don't count as sessions. An Antigravity conversation counts when its first step is your own completed input. A session you started last December and resumed in January adds January tokens but not a January start.

**Total tokens.** Input plus output. Cache reads are already part of input, so they are not added again. Reasoning tokens are already part of output, so they are not added either. For Claude Code, ai-wrap adds uncached tokens, cache writes and cache reads, as Anthropic defines it. Codex already reports cached tokens inside its input count. Antigravity reports cache reads beside its input count, so ai-wrap adds them once; its total is therefore higher than the Antigravity CLI's own total, which leaves cache reads out. Antigravity's saved logs don't record thinking tokens, so the JSON summary shows its reasoning as `null` rather than zero.

**Caching.** Cache reads divided by input, over the records that report cache reads. It measures token volume. A cache hit rate would count requests instead, and neither number says anything about cost.

**Busiest hour.** The local hour with the most session starts. It is left out when there are fewer than five starts or two hours tie.

**$ at API rates.** A USD estimate for the logged tokens at the rates built into ai-wrap. It is not money you spent: it excludes invoices, subscriptions, included plan quota, historical charges and savings. Antigravity's Gemini models (Gemini 4 Hydrogen, Neon, Carbon and Argon, and Gemini 3.8 and 3.6 Flash) are valued at Google's Standard paid Gemini API rates for the same model, whatever the thinking level (such as `gemini-4-hydrogen-low`). Antigravity logs leave out thinking tokens, which the API bills as output, so that part of the estimate is low. Antigravity's Claude models are counted but unpriced, because the logs have no cache write count; so are other models without a published rate. If any records are unpriced, the amount is a subtotal and the output shows pricing coverage. See [the pricing snapshot](PRICING.md) for the rates and assumptions.

### Duplicates

- Claude Code writes one record per streamed content block, all with the same message ID. ai-wrap counts each message once and keeps the largest output count.
- Forked, resumed or copied Claude Code transcripts repeat messages with the same IDs, so they count once too.
- Newer Codex logs write one usage record per model response with a response ID. ai-wrap counts each ID once.
- Older Codex logs only write running totals. ai-wrap counts the increase over the previous total in the same file, skips repeated totals and falls back to the record's own usage after a reset.
- Codex subagent logs start with a copy of the parent's history. ai-wrap skips that copy.
- Antigravity writes the same step metadata to `transcript.jsonl` and `transcript_full.jsonl`. ai-wrap reads one, and counts each step once per conversation and step index. Copies of one step that disagree are left out and reported.
- A log that shows up in two folders (a backup, say) is read twice, but its records count once.

### Dates and coverage

Dates and hours use your system time zone, or `--tz`. The year runs from local midnight on Jan 1 to local midnight on the next Jan 1, or to now for the current year.

The dates in the video are the first and last days ai-wrap found usage for. They start on Jan 1 only if your logs go back that far. Logs you no longer have can't be counted:

- Claude Code deletes local transcripts after 30 days by default (the `cleanupPeriodDays` setting). That is one reason your Claude Code dates can start well after Jan 1. Run `--dry-run` to see the dates ai-wrap found. Raising `cleanupPeriodDays` keeps transcripts longer from then on, but it can't restore deleted logs, so it won't guarantee a full year.
- Logs from other machines, deleted logs and logs from versions that didn't record usage are missing too.

When one tool's logs start more than two weeks after the other's, the text file notes when that tool's logs start. The JSON summary also flags shorter coverage. `--dry-run` prints per-tool dates, file counts and any lines it skipped.

Your totals can be very different from someone else's, or from a tool that prices usage. Agents that run many short sessions, heavy prompt caching and long Codex threads all push the numbers up.

### Formats it understands

| Tool | Files | Usage fields |
| --- | --- | --- |
| Claude Code | `projects/<project>/<session>.jsonl` and `<session>/subagents/agent-*.jsonl` | `assistant` records with `message.usage` (`input_tokens`, `output_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`) |
| Codex | `sessions/YYYY/MM/DD/rollout-*.jsonl[.zst\|.gz]`, `archived_sessions/` | `token_usage_record` (per response) and `event_msg` `token_count` (running totals), `session_meta` for starts |
| Antigravity CLI | `brain/<conversation>/.system_generated/logs/transcript.jsonl` | Completed MODEL `PLANNER_RESPONSE` steps (`input_tokens`, `output_tokens`, `cache_read_tokens`, `model`, `created_at`, tool call names), a completed explicit `USER_INPUT` at step 0 for starts |

None of these tools documents its log files, and the formats change between releases. I checked them against Claude Code 2.1, Codex 0.63 to 0.171 and Antigravity CLI 1.5.30 (one-turn sessions only; resumed, forked or interrupted Antigravity sessions and the desktop and IDE apps are untested). A step missing its time or a token count is reported as incomplete, and its missing values are not counted as zero. Records that don't have these fields are skipped, and very old Codex logs without usage records count as files without usage. A broken line is skipped and counted; an unfinished last line (a log still being written) is counted separately. Some Node releases decode only the first frame of a concatenated Zstandard backup; ai-wrap reports incomplete reads when it detects unread compressed data. For such a backup, use a runtime that supports all frames or decompress it to JSONL first. Ordinary single-frame Codex logs and gzip logs do not have this limitation.

## Fonts and licenses

The video uses two bundled fonts, so it looks the same on every machine and nothing is downloaded at runtime:

- Encode Sans Condensed Black, SIL Open Font License 1.1 (`fonts/EncodeSansCondensed-OFL.txt`)
- DejaVu Sans Mono, Bitstream Vera license with public domain changes (`fonts/DejaVu-LICENSE.txt`)

ai-wrap itself is [MIT licensed](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for the bundled fonts and separately installed runtime dependencies.

## Development

```bash
pnpm i
bun test              # unit and CLI tests, all on generated sample logs
bun run typecheck
bun run build         # dist/ for Node
bun src/cli.ts --demo # render the sample into the current folder
```

The tests never read your real logs: subprocesses use temporary `HOME` and `USERPROFILE` directories and isolated configuration variables.
