import { antigravityAdapter } from "./antigravity.ts"
import { claudeAdapter } from "./claude.ts"
import { codexAdapter } from "./codex.ts"
import { dedupeFiles, listLogFiles, type LogFile, type Provider, type ResolvedRoot } from "./roots.ts"
import { buildSummary, type Summary } from "./summary.ts"
import type { Period } from "./time.ts"

export interface ScanProgress {
  provider: Provider
  done: number
  total: number
}

export interface ScanResult {
  summary: Summary
  fileCounts: Map<ResolvedRoot, number>
  unlistable: number
}

const CONCURRENCY = 8

export async function scan(roots: ResolvedRoot[], providers: Provider[], period: Period, nowMs: number, onProgress?: (progress: ScanProgress) => void): Promise<ScanResult> {
  const fileCounts = new Map<ResolvedRoot, number>()
  let unlistable = 0
  const inputs = []
  for (const provider of providers) {
    const providerRoots = roots.filter((root) => root.provider === provider)
    const listed: LogFile[] = []
    for (const root of providerRoots) {
      const { files, skipped } = await listLogFiles(root)
      fileCounts.set(root, files.length)
      unlistable += skipped
      listed.push(...files)
    }
    const { files } = dedupeFiles(listed)
    const adapter = provider === "claude" ? claudeAdapter(period) : provider === "codex" ? codexAdapter(period) : antigravityAdapter(period)
    let next = 0
    let done = 0
    const worker = async () => {
      while (next < files.length) {
        const file = files[next++]
        await adapter.readFile(file.path, file.size)
        done++
        onProgress?.({ provider, done, total: files.length })
      }
    }
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, files.length) }, worker))
    inputs.push({ provider, roots: providerRoots.length, result: adapter.summarize() })
  }
  return { summary: buildSummary(inputs, period, nowMs), fileCounts, unlistable }
}
