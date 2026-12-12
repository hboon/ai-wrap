# ai-wrap

Node CLI (TypeScript, ESM) that reads local Claude Code, Codex and Antigravity CLI usage logs and renders a 1080×1920 MP4, PNG poster and share text. Published on npm as `@hboon/ai-wrap` (`npx`/`bunx`); Homebrew release planned.

## Commands

- Install: `pnpm i`
- Tests: `bun test` (all fixtures are generated; tests set `HOME` to a temp dir)
- Types: `bun run typecheck`
- Build: `bun run build` (tsc to `dist/`; `npm pack` runs it via `prepack`)
- Sample render: `bun src/cli.ts --demo` in a scratch folder
- Site (ai-wrap.com, static files in `site/public`, not in the npm package): preview with `bun site/preview.ts` (http://127.0.0.1:4620/), check with `bun test test/site.test.ts`

## Rules

- Never commit real usage output, logs, paths or account data. Renders go outside the repo (gitignored `ai-wrap-*` files only as a fallback).
- Production code must not call AgentControl, providers or the network. Read logs read-only; extract only usage, pricing metadata, timestamps and IDs for dedupe or attribution.
- `src/` must stay Node-compatible (no Bun APIs). Tests may use `bun:test`.
- Keep the Usage Receipt layout faithful to `src/render/receipt.ts`; check visual changes by rendering `--demo` frames and inspecting them.
- No runtime downloads and no install scripts. New dependencies need a license and install-script check.
