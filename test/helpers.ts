import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { zstdCompressSync } from "node:zlib"

export function tempDir(prefix = "ai-wrap-test-"): string {
  return mkdtempSync(join(tmpdir(), prefix))
}

export function writeJSONL(path: string, records: unknown[], options: { trailingNewline?: boolean; raw?: string[]; zstd?: boolean } = {}) {
  mkdirSync(dirname(path), { recursive: true })
  const lines = [...records.map((record) => JSON.stringify(record)), ...(options.raw ?? [])]
  const text = lines.join("\n") + (options.trailingNewline === false ? "" : "\n")
  writeFileSync(path, options.zstd ? zstdCompressSync(Buffer.from(text)) : text)
}

export const SECRET = "SECRET-PROMPT-do-not-leak"
export const SECRET_PATH = "/Users/someone/secret-project"

export function claudeAssistant(o: { session: string; id: string; request?: string; at: string; input?: number; output?: number; cacheCreate?: number; cacheRead?: number | null; sidechain?: boolean; model?: string }) {
  const usage: Record<string, unknown> = { input_tokens: o.input ?? 10, output_tokens: o.output ?? 5 }
  if (o.cacheRead !== null) {
    usage.cache_creation_input_tokens = o.cacheCreate ?? 0
    usage.cache_read_input_tokens = o.cacheRead ?? 0
  }
  return {
    type: "assistant",
    sessionId: o.session,
    requestId: o.request ?? `req_${o.id}`,
    isSidechain: o.sidechain ?? false,
    cwd: SECRET_PATH,
    timestamp: o.at,
    uuid: `uuid-${o.id}-${Math.random()}`,
    message: { id: o.id, model: o.model ?? "claude-opus-5-5", role: "assistant", content: [{ type: "text", text: SECRET }], usage },
  }
}

export function claudeUser(o: { session: string; at: string; sidechain?: boolean }) {
  return { type: "user", sessionId: o.session, isSidechain: o.sidechain ?? false, cwd: SECRET_PATH, timestamp: o.at, message: { role: "user", content: SECRET } }
}

export function codexMeta(o: { id: string; at: string; subagent?: boolean; historyStart?: number }) {
  return {
    timestamp: o.at,
    type: "session_meta",
    ordinal: 0,
    payload: {
      id: o.id,
      session_id: o.id,
      timestamp: o.at,
      cwd: SECRET_PATH,
      source: o.subagent ? { subagent: { thread_spawn: { parent_thread_id: "parent" } } } : "cli",
      ...(o.subagent ? { parent_thread_id: "parent" } : {}),
      ...(o.historyStart !== undefined ? { subagent_history_start_ordinal: o.historyStart } : {}),
      base_instructions: { text: SECRET },
    },
  }
}

type U = [input: number, cached: number, output: number, reasoning?: number]

function usage([input, cached, output, reasoning = 0]: U) {
  return { input_tokens: input, cached_input_tokens: cached, cache_write_input_tokens: 0, output_tokens: output, reasoning_output_tokens: reasoning, total_tokens: input + output }
}

export function codexTokenCount(at: string, total: U, last: U, ordinal?: number) {
  return { timestamp: at, type: "event_msg", ordinal, payload: { type: "token_count", info: { total_token_usage: usage(total), last_token_usage: usage(last), model_context_window: 100 }, rate_limits: null } }
}

export function codexRecord(at: string, responseID: string, u: U, ordinal?: number) {
  return { timestamp: at, type: "token_usage_record", ordinal, payload: { response_id: responseID, thread_id: "t", turn_id: "turn", session_id: "s", root_turn_id: "r", usage: usage(u), turn_token_usage: usage(u), thread_token_usage: usage(u) } }
}
