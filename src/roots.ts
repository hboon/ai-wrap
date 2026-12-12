import { lstat, readdir, realpath, stat } from "node:fs/promises"
import { basename, isAbsolute, join, relative, sep } from "node:path"

export type Provider = "claude" | "codex" | "antigravity"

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
  antigravityRoots?: string[]
  useDefaults: boolean
  providers: Provider[]
}

export function expandHome(path: string, home: string): string {
  if (path === "~") return home
  if (path.startsWith("~/") || (sep === "\\" && path.startsWith("~\\"))) return join(home, path.slice(2))
  return path
}

export function tildify(path: string, home: string): string {
  if (!isAbsolute(path)) return path
  const relativePath = relative(home, path)
  if (!relativePath) return "~"
  if (isAbsolute(relativePath) || relativePath === ".." || relativePath.startsWith(`..${sep}`)) return path
  return `~${sep}${relativePath}`
}

async function envPaths(value: string | undefined, home: string): Promise<string[]> {
  if (!value) return []
  // Claude Code and Codex take a single directory; ccusage also accepts comma-separated lists.
  // Prefer a literal path (even an inaccessible one) before falling back to a list.
  const literal = expandHome(value, home)
  if (value.includes(",")) {
    try {
      await stat(literal)
      return [literal]
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== "ENOENT" && code !== "ENOTDIR") return [literal]
    }
  }
  return value.split(",").map((part) => part.trim()).filter(Boolean).map((part) => expandHome(part, home))
}

async function defaultCandidates(home: string, env: Record<string, string | undefined>, providers: Provider[]): Promise<RootCandidate[]> {
  const xdg = env.XDG_CONFIG_HOME ? expandHome(env.XDG_CONFIG_HOME, home) : join(home, ".config")
  return [
    ...(await envPaths(providers.includes("claude") ? env.CLAUDE_CONFIG_DIR : undefined, home)).map((path) => ({ provider: "claude" as const, path, origin: "CLAUDE_CONFIG_DIR", explicit: false })),
    { provider: "claude", path: join(home, ".claude"), origin: "default", explicit: false },
    { provider: "claude", path: join(xdg, "claude"), origin: "default", explicit: false },
    ...(await envPaths(providers.includes("codex") ? env.CODEX_HOME : undefined, home)).map((path) => ({ provider: "codex" as const, path, origin: "CODEX_HOME", explicit: false })),
    { provider: "codex", path: join(home, ".codex"), origin: "default", explicit: false },
    { provider: "antigravity", path: join(home, ".gemini", "antigravity-cli"), origin: "default", explicit: false },
  ]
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
  if (provider === "antigravity") {
    if (basename(dir) === "brain") return [dir]
    const brain = join(dir, "brain")
    return (await isPlainDir(brain)) ? [brain] : explicit ? [dir] : []
  }
  const nested = provider === "claude" ? (basename(dir) === "projects" ? [] : [join(dir, "projects")]) : [join(dir, "sessions"), join(dir, "archived_sessions")]
  const present: string[] = []
  for (const path of nested) if (await isPlainDir(path)) present.push(path)
  if (present.length > 0) return present
  if (provider === "claude" && basename(dir) === "projects") return [dir]
  return explicit ? [dir] : []
}

export async function discoverRoots(options: DiscoveryOptions): Promise<{ roots: ResolvedRoot[]; problems: RootProblem[] }> {
  const candidates: RootCandidate[] = []
  if (options.useDefaults) candidates.push(...await defaultCandidates(options.home, options.env, options.providers))
  for (const path of options.claudeRoots) candidates.push({ provider: "claude", path: expandHome(path, options.home), origin: "--claude-root", explicit: true })
  for (const path of options.codexRoots) candidates.push({ provider: "codex", path: expandHome(path, options.home), origin: "--codex-root", explicit: true })
  for (const path of options.antigravityRoots ?? []) candidates.push({ provider: "antigravity", path: expandHome(path, options.home), origin: "--antigravity-root", explicit: true })

  const roots: ResolvedRoot[] = []
  const problems: RootProblem[] = []
  const seen = new Map<string, ResolvedRoot>()
  for (const candidate of candidates) {
    if (!options.providers.includes(candidate.provider)) continue
    let real: string
    try {
      real = await realpath(candidate.path)
      if (!(await stat(real)).isDirectory()) {
        problems.push({ candidate, reason: "not a directory" })
        continue
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      problems.push({ candidate, reason: code === "ENOENT" ? "not found" : code === "ENOTDIR" ? "not a directory" : `cannot access directory (${code ?? "unknown error"})` })
      continue
    }
    const logDirs = await logDirsFor(candidate.provider, real, candidate.explicit)
    if (logDirs.length === 0) {
      problems.push({ candidate, reason: candidate.provider === "claude" ? "no projects folder" : candidate.provider === "codex" ? "no sessions folder" : "no brain folder" })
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
  identity: string | null
}

/** Zero or unavailable IDs cannot establish that two paths refer to the same file. */
export function fileIdentity(info: { dev?: bigint; ino?: bigint }): string | null {
  return typeof info.dev === "bigint" && info.dev > 0n && typeof info.ino === "bigint" && info.ino > 0n
    ? `${info.dev}:${info.ino}` : null
}

const CLAUDE_FILE = /\.jsonl$/
const CODEX_FILE = /^rollout-.+\.jsonl(\.zst|\.gz)?$/
const ANTIGRAVITY_FILE = /^transcript(_full)?\.jsonl$/
const PATTERNS: Record<Provider, RegExp> = { claude: CLAUDE_FILE, codex: CODEX_FILE, antigravity: ANTIGRAVITY_FILE }

/**
 * Lists log files without following symlinks below the selected root, so a link cannot pull in files
 * from outside it. Depth is bounded to the layouts the adapters understand.
 */
export async function listLogFiles(root: ResolvedRoot, maxDepth = 5): Promise<{ files: LogFile[]; skipped: number }> {
  const files: LogFile[] = []
  let skipped = 0
  const pattern = PATTERNS[root.provider]
  async function walk(dir: string, depth: number) {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      skipped++
      return
    }
    // Antigravity writes the same step metadata to both transcripts; read one per conversation.
    const preferred = root.provider === "antigravity" && entries.some((entry) => entry.isFile() && entry.name === "transcript.jsonl")
    for (const entry of entries) {
      if (preferred && entry.name === "transcript_full.jsonl") continue
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        if (depth < maxDepth) await walk(path, depth + 1)
      } else if (entry.isFile() && pattern.test(entry.name)) {
        try {
          const info = await lstat(path, { bigint: true })
          if (info.isFile()) {
            files.push({ provider: root.provider, path, size: Number(info.size), identity: fileIdentity(info) })
          } else skipped++
        } catch {
          skipped++
        }
      } else if (entry.isSymbolicLink()) {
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
    const key = file.identity === null ? `path:${file.path}` : `id:${file.identity}`
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(file)
  }
  return { files: unique, duplicates: files.length - unique.length }
}
