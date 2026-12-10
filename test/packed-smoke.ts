// Run on the actual target OS/CPU with Node 24, npm, FFmpeg/libx264 and the dev dependencies installed.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, delimiter, join, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { gzipSync, zstdCompressSync } from "node:zlib"
import { createCanvas, loadImage } from "@napi-rs/canvas"
import { claudeAssistant, claudeUser, codexMeta, codexRecord, SECRET, SECRET_PATH, writeJSONL } from "./helpers.ts"

const npmCLI = process.argv[3] ?? process.env.npm_execpath
assert(process.argv[2] && npmCLI, "Usage: npm run test:packed -- <new artifact directory>, or node test/packed-smoke.ts <directory> <npm-cli.js>")
const npxCLI = join(dirname(npmCLI), "npx-cli.js")
const repo = fileURLToPath(new URL("..", import.meta.url))
const root = resolve(process.argv[2])
mkdirSync(root)
const home = join(root, "home 日本語")
const cwd = join(root, "output work")
const cache = join(root, "npm-cache")
for (const dir of [home, cwd, cache]) mkdirSync(dir)
const userConfig = join(root, "user.npmrc")
const globalConfig = join(root, "global.npmrc")
for (const file of [userConfig, globalConfig]) writeFileSync(file, "")
const env: NodeJS.ProcessEnv = {
  PATH: [dirname(process.execPath), process.env.PATH ?? ""].join(delimiter),
  HOME: home, USERPROFILE: home, TZ: "UTC",
  XDG_CONFIG_HOME: join(home, ".config"),
  APPDATA: join(home, "AppData", "Roaming"), LOCALAPPDATA: join(home, "AppData", "Local"),
  TMPDIR: home, TMP: home, TEMP: home,
  npm_config_userconfig: userConfig, npm_config_globalconfig: globalConfig,
  npm_config_cache: cache, npm_config_registry: "https://registry.npmjs.org/",
  npm_config_audit: "false", npm_config_fund: "false", npm_config_update_notifier: "false",
}
for (const key of ["SystemRoot", "WINDIR", "ComSpec", "PATHEXT"]) {
  if (process.env[key]) env[key] = process.env[key]
}

function run(binary: string, args: string[], expected = 0, workDir = cwd, extras: NodeJS.ProcessEnv = {}) {
  const result = spawnSync(binary, args, { cwd: workDir, env: { ...env, ...extras }, encoding: "utf8", timeout: 240_000 })
  if (result.error) throw result.error
  assert.equal(result.status, expected, `${binary} ${args.join(" ")}\n${result.stderr}\n${result.stdout}`)
  return result
}

const platform = `${process.platform}-${process.arch}`
if (process.env.AI_WRAP_EXPECT_TARGET) assert.equal(platform, process.env.AI_WRAP_EXPECT_TARGET)
process.report.excludeEnv = true
const glibc = process.platform === "linux" && (process.report.getReport() as { header?: { glibcVersionRuntime?: string } }).header?.glibcVersionRuntime
const variant = process.platform === "linux" ? `${platform}-${glibc ? "gnu" : "musl"}` : process.platform === "win32" ? `${platform}-msvc` : platform
if (process.platform === "linux" && process.env.AI_WRAP_EXPECT_LIBC) assert.equal(glibc ? "gnu" : "musl", process.env.AI_WRAP_EXPECT_LIBC)
console.log(`Target: Node ${process.version}, ${variant}`)
const pack = JSON.parse(run(process.execPath, [npmCLI, "pack", "--json", "--pack-destination", root], 0, repo).stdout)[0]
writeFileSync(join(root, "pack.json"), JSON.stringify(pack, null, 2))
const ownFiles = (pack.files as { path: string }[]).map((file) => file.path)
const required = ["package.json", "README.md", "LICENSE", "PRICING.md", "THIRD_PARTY_NOTICES.md", "fonts/DejaVuSansMono.ttf", "fonts/DejaVu-LICENSE.txt", "fonts/EncodeSansCondensed-Black.ttf", "fonts/EncodeSansCondensed-OFL.txt", "assets/linkbunny-logo.png"]
for (const file of required) assert(ownFiles.includes(file), `Missing packed file: ${file}`)
assert(ownFiles.includes("dist/cli.js"))
assert(ownFiles.every((file) => required.includes(file) || /^dist\/.+\.js$/.test(file)), "Package contains unexpected files")
const tarball = join(root, pack.filename)
function npx(args: string[], expected = 0, offline = true) {
  return run(process.execPath, [npxCLI, "--yes", "--include=optional", "--ignore-scripts", ...(offline ? ["--offline"] : []), "--package", tarball, "ai-wrap", ...args], expected)
}
assert.equal(npx(["--version"], 0, false).stdout.trim(), pack.version)
assert(npx(["--help"]).stdout.includes("--dry-run"))
const installs = readdirSync(join(cache, "_npx")).map((name) => join(cache, "_npx", name, "node_modules"))
const packageSegments = (pack.name as string).split("/")
const modules = installs.find((dir) => existsSync(join(dir, ...packageSegments, "package.json")))
assert(modules, "Could not find installed npx package")
const installedCanvas = readdirSync(join(modules, "@napi-rs")).sort()
assert.deepEqual(installedCanvas, ["canvas", `canvas-${variant}`].sort())
console.log(`Selected native package: @napi-rs/canvas-${variant}`)

const at = "2025-02-03T10:00:00Z"
const claudeRoot = join(home, ".claude", "projects", "fixture")
writeJSONL(join(claudeRoot, "session.jsonl"), [
  claudeUser({ session: "fixture-cl", at }),
  claudeAssistant({ session: "fixture-cl", id: "fixture-message", at, input: 10, output: 2 }),
])
const codexRoot = join(home, ".codex", "archived_sessions")
mkdirSync(codexRoot, { recursive: true })
const crlf = (records: unknown[]) => Buffer.from(records.map((record) => JSON.stringify(record)).join("\r\n") + "\r\n")
const records = (id: string, input: number) => crlf([codexMeta({ id, at }), codexRecord(at, id, [input, 0, 1])])
writeFileSync(join(codexRoot, "rollout-gzip.jsonl.gz"), Buffer.concat([gzipSync(records("fixture-gz", 20)), gzipSync(crlf([codexRecord(at, "fixture-gz2", [25, 0, 1])]))]))
writeFileSync(join(codexRoot, "rollout-zstd.jsonl.zst"), zstdCompressSync(records("fixture-zst", 30)))
const custom = join(home, "copied, fixture 日本語")
mkdirSync(custom)
writeFileSync(join(custom, "rollout-copy.jsonl"), records("fixture-custom", 40))
const scanArgs = ["--year", "2025", "--tz", "Asia/Kathmandu", "--dry-run", "--json", "--codex-root", `~${sep}copied, fixture 日本語`]
const dry = npx(scanArgs)
const summary = JSON.parse(dry.stdout)
assert.deepEqual([summary.input, summary.output, summary.sessions, summary.timeZone], [125, 6, 4, "Asia/Kathmandu"])
for (const leak of [SECRET, SECRET_PATH, "fixture-message", "fixture-gz", home, JSON.stringify(home).slice(1, -1)]) assert(!dry.stdout.includes(leak))
assert.equal(readdirSync(cwd).length, 0)
writeFileSync(join(root, "summary.json"), dry.stdout)

const concatenated = join(home, "concatenated")
mkdirSync(concatenated)
writeFileSync(join(concatenated, "rollout-multi.jsonl.zst"), Buffer.concat([zstdCompressSync(records("frame1", 7)), zstdCompressSync(crlf([codexRecord(at, "frame2", [9, 0, 1])]))]))
const multi = npx(["--no-default-roots", "--codex-root", concatenated, "--no-claude", "--year", "2025", "--tz", "UTC", "--dry-run", "--json", "--quiet"])
const multiSummary = JSON.parse(multi.stdout)
assert([7, 16].includes(multiSummary.input), "Unexpected concatenated Zstandard total")
assert.equal(multiSummary.sessions, 1)
if (multiSummary.input === 7) {
  assert.equal(multiSummary.providers[0].unreadableFiles, 1)
  assert(multi.stderr.includes("Totals may be incomplete"))
} else {
  assert.equal(multiSummary.providers[0].unreadableFiles, 0)
}
console.log(`Concatenated zstd: ${multiSummary.input}/16 input tokens, ${multiSummary.providers[0].unreadableFiles} incomplete files`)

// Copy only the installed package, not its dependencies, to make native absence real.
const noNative = join(root, "without-native")
cpSync(join(modules, ...packageSegments), noNative, { recursive: true })
const nakedCLI = join(noNative, "dist", "cli.js")
assert.equal(run(process.execPath, [nakedCLI, "--version"]).stdout.trim(), pack.version)
assert(run(process.execPath, [nakedCLI, "--help"]).stdout.includes("--dry-run"))
assert.equal(JSON.parse(run(process.execPath, [nakedCLI, ...scanArgs]).stdout).input, 125)
assert(run(process.execPath, [nakedCLI, "--demo", "--poster-only"], 1).stderr.includes("Could not load the renderer"))
assert.equal(readdirSync(cwd).length, 0)

const poster = join(cwd, "ai-wrap-sample-2026.png")
npx(["--demo", "--poster-only"])
const firstPoster = readFileSync(poster)
npx(["--demo", "--poster-only", "--ffmpeg", join(home, "missing")])
assert.deepEqual(readFileSync(poster), firstPoster)
assert(existsSync(join(cwd, "ai-wrap-sample-2026-2.png")))
npx(["--demo", "--ffmpeg", join(home, "missing")], 3)
assert(existsSync(join(cwd, "ai-wrap-sample-2026-3.txt")))
assert(!existsSync(join(cwd, "ai-wrap-sample-2026-3.mp4")))
assert(run("ffmpeg", ["-hide_banner", "-encoders"]).stdout.includes("libx264"))
npx(["--demo"])
const video = join(cwd, "ai-wrap-sample-2026-4.mp4")
const probe = JSON.parse(run("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name,pix_fmt,width,height,nb_frames,r_frame_rate:format=duration", "-of", "json", video]).stdout)
assert.equal(probe.streams.length, 1)
const stream = probe.streams[0]
assert.deepEqual([stream.codec_name, stream.pix_fmt, stream.width, stream.height, Number(stream.nb_frames), stream.r_frame_rate, Number(probe.format.duration)], ["h264", "yuv420p", 1080, 1920, 360, "24/1", 15])
writeFileSync(join(root, "video-probe.json"), JSON.stringify(probe, null, 2))
const closing = join(root, "closing.png")
run("ffmpeg", ["-v", "error", "-ss", "14.9", "-i", video, "-frames:v", "1", closing])
const jsQR: typeof import("jsqr").default = createRequire(import.meta.url)("jsqr")
for (const file of [poster, closing]) {
  const image = await loadImage(file)
  assert.deepEqual([image.width, image.height], [1080, 1920])
  const ctx = createCanvas(1080, 1920).getContext("2d")
  ctx.drawImage(image, 0, 0)
  const decoded = jsQR(ctx.getImageData(0, 0, 1080, 1920).data, 1080, 1920, { inversionAttempts: "dontInvert" })
  assert.equal(decoded?.data, "https://getlinkbunny.com/ai-wrap?utm_source=ai-wrap&utm_medium=qr")
}
console.log(`PASS: packed npx on ${variant}; synthetic scans, optional binary, native absence, posters, no-clobber, missing FFmpeg, 360-frame H.264 video and closing QR.`)
