import { spawn, spawnSync } from "node:child_process"
import { once } from "node:events"
import { DURATION, FPS, HEIGHT, type ReceiptRenderer, WIDTH } from "./receipt.ts"

export interface FFmpegCheck {
  ok: boolean
  reason?: string
}

export function checkFFmpeg(binary: string): FFmpegCheck {
  if (process.platform === "win32" && /\.(cmd|bat)$/i.test(binary)) return { ok: false, reason: "--ffmpeg must point to an executable (ffmpeg.exe), not a batch script" }
  const result = spawnSync(binary, ["-hide_banner", "-encoders"], { encoding: "utf8", timeout: 15_000 })
  if (result.error) return { ok: false, reason: `could not run ${binary} (${(result.error as NodeJS.ErrnoException).code ?? result.error.message})` }
  if (result.status !== 0) return { ok: false, reason: `${binary} -encoders exited with ${result.status}` }
  if (!/\blibx264\b/.test(result.stdout)) return { ok: false, reason: `${binary} has no libx264 (H.264) encoder` }
  return { ok: true }
}

/** Streams raw RGBA frames into FFmpeg: H.264, yuv420p, BT.709, faststart, no audio. */
export async function encodeVideo(renderer: ReceiptRenderer, binary: string, target: string, onFrame?: (frame: number, total: number) => void, signal?: AbortSignal): Promise<void> {
  const total = Math.round(DURATION * FPS)
  const ffmpeg = spawn(
    binary,
    [
      "-hide_banner", "-loglevel", "error", "-nostdin", "-n",
      "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${WIDTH}x${HEIGHT}`, "-r", String(FPS), "-i", "pipe:0",
      "-an", "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
      "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-profile:v", "high",
      "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
      "-movflags", "+faststart", "-f", "mp4", target,
    ],
    { stdio: ["pipe", "ignore", "pipe"], signal },
  )
  let stderr = ""
  ffmpeg.stderr.setEncoding("utf8")
  ffmpeg.stderr.on("data", (chunk: string) => {
    if (stderr.length < 4000) stderr += chunk
  })
  // Rejects if FFmpeg cannot start or is killed through `signal`.
  const exited = once(ffmpeg, "close") as Promise<[number | null, NodeJS.Signals | null]>
  // A write after FFmpeg exits fails with EPIPE; FFmpeg's exit code and stderr explain why, so ignore it here.
  ffmpeg.stdin.on("error", () => {})
  let closed = false
  exited.then(
    () => (closed = true),
    () => (closed = true),
  )

  for (let frame = 0; frame < total; frame++) {
    if (closed || ffmpeg.exitCode !== null || signal?.aborted) break
    const ok = ffmpeg.stdin.write(renderer.frameRGBA(frame / FPS))
    if (!ok) await Promise.race([once(ffmpeg.stdin, "drain").catch(() => {}), exited])
    onFrame?.(frame + 1, total)
  }
  ffmpeg.stdin.end()
  const [code] = await exited
  if (code !== 0) throw new Error(`FFmpeg failed (exit ${code})${stderr.trim() ? `: ${stderr.trim().split("\n").slice(-3).join(" ")}` : ""}`)
}
