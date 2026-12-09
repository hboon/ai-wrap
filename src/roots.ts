import { lstat, readdir, realpath, stat } from "node:fs/promises"
import { basename, join } from "node:path"

export type Provider = "claude" | "codex"

export interface RootCandidate {
  provider: Provider
  path: string
  origin: string
  explicit: boolean
}

export interface ResolvedRoot extends RootCandidate {
  /** Directories that hold log files, after resolving the root and any symlink. */
  logDirs: string[]
  realPath: string
}

export interface RootProblem {
  candidate: RootCandidate
  reason: string
}

export interface DiscoveryOptions {
  home: string
  env: Record<string, string | undefined>
  claudeRoots: string[]
  codexRoots: string[]
  useDefaults: boolean
  providers: Provider[]
}

export function expandHome(path: string, home: string): string {
  if (path === "~") return home
  if (path.startsWith("~/")) return join(home, path.slice(2))
  return path
}

function envPaths(value: string | undefined, home: string): string[] {
  if (!value) return []
  // Claude Code and Codex take a single directory; ccusage also accepts comma-separated lists.
  return value.split(",").map((part) => part.trim()).filter(Boolean).map((part) => expandHome(part, home))
}

export function defaultCandidates(home: string, env: Record<string, string | undefined>): RootCandidate[] {
  const xdg = env.XDG_CONFIG_HOME ? expandHome(env.XDG_CONFIG_HOME, home) : join(home, ".config")
  return [
    ...envPaths(env.CLAUDE_CONFIG_DIR, home).map((path) => ({ provider: "claude" as const, path, origin: "CLAUDE_CONFIG_DIR", explicit: false })),
    { provider: "claude", path: join(home, ".claude"), origin: "default", explicit: false },
    { provider: "claude", path: join(xdg, "claude"), origin: "default", explicit: false },
    ...envPaths(env.CODEX_HOME, home).map((path) => ({ provider: "codex" as const, path, origin: "CODEX_HOME", explicit: false })),
    { provider: "codex", path: join(home, ".codex"), origin: "default", explicit: false },
  ]
}

async function isDir(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

/** A real directory, not a symlink: folders below a selected root are never followed through links. */
async function isPlainDir(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isDirectory()
  } catch {
    return false
  }
}

/**
 * Log folders inside a root. Default roots must have the expected layout; an explicit root without it
 * is treated as the log folder itself (for example a copied `projects` or `sessions` folder).
 */
async function logDirsFor(provider: Provider, dir: string, explicit: boolean): Promise<string[]> {
  const nested = provider === "claude" ? (basename(dir) === "projects" ? [] : [join(dir, "projects")]) : [join(dir, "sessions"), join(dir, "archived_sessions")]
  const present: string[] = []
  for (const path of nested) if (await isPlainDir(path)) present.push(path)
  if (present.length > 0) return present
  if (provider === "claude" && basename(dir) === "projects") return [dir]
  return explicit ? [dir] : []
}

export async function discoverRoots(options: DiscoveryOptions): Promise<{ roots: ResolvedRoot[]; problems: RootProblem[] }> {
  const candidates: RootCandidate[] = []
  if (options.useDefaults) candidates.push(...defaultCandidates(options.home, options.env))
  for (const path of options.claudeRoots) candidates.push({ provider: "claude", path: expandHome(path, options.home), origin: "--claude-root", explicit: true })
  for (const path of options.codexRoots) candidates.push({ provider: "codex", path: expandHome(path, options.home), origin: "--codex-root", explicit: true })

  const roots: ResolvedRoot[] = []
  const problems: RootProblem[] = []
  const seen = new Map<string, ResolvedRoot>()
  for (const candidate of candidates) {
    if (!options.providers.includes(candidate.provider)) continue
    let real: string
    try {
      real = await realpath(candidate.path)
    } catch {
      problems.push({ candidate, reason: "not found" })
      continue
    }
    if (!(await isDir(real))) {
      problems.push({ candidate, reason: "not a directory" })
      continue
    }
    const logDirs = await logDirsFor(candidate.provider, real, candidate.explicit)
    if (logDirs.length === 0) {
      problems.push({ candidate, reason: candidate.provider === "claude" ? "no projects folder" : "no sessions folder" })
      continue
    }
    const key = `${candidate.provider}:${logDirs.join("|")}`
    const existing = seen.get(key)
    if (existing) {
      if (candidate.explicit) existing.explicit = true
      continue
    }
    const resolved = { ...candidate, path: candidate.path, realPath: real, logDirs }
    seen.set(key, resolved)
    roots.push(resolved)
  }
  return { roots, problems }
}

export interface LogFile {
  provider: Provider
  path: string
  size: number
  identity: string
}

const CLAUDE_FILE = /\.jsonl$/
const CODEX_FILE = /^rollout-.+\.jsonl(\.zst|\.gz)?$/

/**
 * Lists log files without following symlinks below the selected root, so a link cannot pull in files
 * from outside it. Depth is bounded to the layouts the adapters understand.
 */
export async function listLogFiles(root: ResolvedRoot, maxDepth = 5): Promise<{ files: LogFile[]; skipped: number }> {
  const files: LogFile[] = []
  let skipped = 0
  const pattern = root.provider === "claude" ? CLAUDE_FILE : CODEX_FILE
  async function walk(dir: string, depth: number) {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      skipped++
      return
    }
    for (const entry of entries) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (depth < maxDepth) await walk(path, depth + 1)
      } else if (entry.isFile() && pattern.test(entry.name)) {
        try {
          const info = await lstat(path)
          files.push({ provider: root.provider, path, size: info.size, identity: `${info.dev}:${info.ino}` })
        } catch {
          skipped++
        }
      } else if (entry.isSymbolicLink() && pattern.test(entry.name)) {
        skipped++
      }
    }
  }
  for (const dir of root.logDirs) await walk(dir, 0)
  return { files, skipped }
}

/**
 * Drops files already seen through another path (same device and inode). Copies of a log in other roots
 * are still read: their events are deduplicated by provider IDs, because a copy may have diverged.
 */
export function dedupeFiles(files: LogFile[]): { files: LogFile[]; duplicates: number } {
  const seen = new Set<string>()
  const unique: LogFile[] = []
  for (const file of files) {
    if (seen.has(file.identity)) continue
    seen.add(file.identity)
    unique.push(file)
  }
  return { files: unique, duplicates: files.length - unique.length }
}
