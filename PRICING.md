# Embedded API rates

The snapshot is dated **2026-12-10**. It values recorded token usage at the
first-party API rates published on that date, including published promotional
rates in effect on that date. All years use this same snapshot. The figure is a
USD token equivalent. It excludes actual invoices, subscriptions, historical
charges, savings, credits and non-token fees.

## Sources

- [OpenAI API pricing](https://developers.openai.com/api/docs/pricing.md)
  provides standard, batch, flex and speed rates, including the short and long
  context tables and the December GPT-6.2 Ultrafast promotion.
- [OpenAI's GPT-5.6 guide](https://developers.openai.com/api/docs/guides/latest-model?model=gpt-5.6)
  confirms the `gpt-5.6` alias for `gpt-5.6-sol`.
- OpenAI lists the older coding variants on their model pages:
  [GPT-5.3-Codex](https://developers.openai.com/api/docs/models/gpt-5.3-codex),
  [GPT-5.2-Codex](https://developers.openai.com/api/docs/models/gpt-5.2-codex),
  [GPT-5.1-Codex](https://developers.openai.com/api/docs/models/gpt-5.1-codex),
  [GPT-5.1-Codex-Max](https://developers.openai.com/api/docs/models/gpt-5.1-codex-max),
  [GPT-5.1-Codex-Mini](https://developers.openai.com/api/docs/models/gpt-5.1-codex-mini)
  and [GPT-5-Codex](https://developers.openai.com/api/docs/models/gpt-5-codex).
  These are December-published reference prices, including for discontinued
  variants whose official pages still list a rate.
- [OpenAI prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)
  defines token subsets and cache write rates. The pinned public Codex protocol
  at [85fc4de](https://github.com/openai/codex/blob/85fc4def358b7df21883e72ae8dda43a0f572f32/codex-rs/protocol/src/protocol.rs)
  identifies the rollout usage and turn context fields.
- [Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing)
  provides USD rates for input, output, both write durations, cache hits, batches,
  Fast mode and long-context Haiku 5.5. [Claude model IDs](https://platform.claude.com/docs/en/about-claude/models/overview)
  and [deprecations](https://platform.claude.com/docs/en/about-claude/model-deprecations)
  identify model names and dated snapshots.
- [Claude prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)
  and [Fast mode](https://platform.claude.com/docs/en/build-with-claude/fast-mode)
  describe the usage fields and rate multipliers.

For research, the committed AgentControl model pricing and Claude adapter at
`f78075b81e051b600fdbcf499af45b2d1dab2613` guided the first pass. The pinned
[MIT-licensed ccusage source](https://github.com/ccusage/ccusage/tree/997ad7f90189867d9f218aa0e7401586e3b9fde8)
helped verify how older Codex logs carry model context. The embedded table
contains selected factual provider rates and their exact IDs. No third-party
code, datasets, or heuristics are bundled. Runtime never fetches rates.

## How ai-wrap prices a record

- Claude reports uncached input, cache reads and cache writes separately. The
  write split distinguishes 5-minute and 1-hour writes. When a nonzero write
  count has no split, ai-wrap uses the default 5-minute rate and reports the
  assumption. An inconsistent split leaves the response unpriced.
- Codex reports total input, with reads and paid writes as subsets. Reasoning
  is already part of output and is charged once at the output rate. For models
  with paid writes, ai-wrap uses the default 30-minute rate if there is no
  duration split and reports the assumption. If the rollout has no write
  count, ai-wrap values the reported non-read input at the ordinary rate and
  reports that missing breakdown.
- When logs identify a supported service tier, the matching rate is used.
  When tier metadata is absent, the valuation uses standard pricing and reports
  how many priced records relied on that assumption. Explicitly identified
  unsupported tiers or model IDs are unpriced. An account's current settings
  cannot supply missing historical metadata.
- Claude Haiku 5.5 uses its higher rate above 100,000 input tokens. OpenAI
  models with a long-context tier use it above 272,000 input tokens. In both
  cases the whole record takes the applicable rate, counting cached input
  toward the threshold. A cumulative Codex delta must agree with the last
  reported response before it can be valued at a per-request rate.
- Rates in the source table are USD per million tokens. The calculator
  converts those rates to integer picodollars per token, allowing six decimal
  places in the rate. It sums using integer arithmetic and rounds the USD
  result to cents once. The JSON `amountUSD` is a decimal string or `null`.

Pricing coverage is over the usage records and known token volume counted by
ai-wrap after date filtering and deduplication. Unknown model names, private
aliases and records missing pricing information can contribute tokens while
contributing no amount. The outputs mark a priced subtotal as such and report
the excluded portion. With no usable priced usage, the dollar amount is
unavailable. Records removed from disk and usage that never appears in the
logs are outside these totals.
