# Embedded API rates

The snapshot is dated **2026-12-12**. It values recorded token usage at the
first-party API rates published on that date, including published promotional
rates in effect on that date. The table was first taken on 2026-12-10. On
2026-12-12 every OpenAI and Claude entry was rechecked against the pages below
and still matched, and `gpt-6.3-astra` was added. OpenAI's pricing page no
longer lists `gpt-5`, `gpt-5-mini` or `gpt-5-nano`; their model pages still
confirm the Standard rates and Batch support, and their Fast and Flex rates are
carried over unchanged from the 2026-12-10 listing. All years use this same snapshot. The figure is a
USD token equivalent. It excludes actual invoices, subscriptions, historical
charges, savings, credits and non-token fees.

## Sources

- [OpenAI API pricing](https://developers.openai.com/api/docs/pricing.md)
  provides standard, batch, flex and speed rates, including the short and long
  context tables and the December GPT-6.2 Ultrafast promotion.
- [GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra)
  (checked 2026-12-12, no promotional or effective-date notes) lists the exact
  ID `gpt-6.3-astra` with the same Standard, long-context, Fast and Batch rates
  and 30-minute and 12-hour cache writes as GPT-6.2 Astra: $8 input, $0.40
  cached input and $40 output per million tokens. The model page says it
  doesn't support Ultrafast and the pricing page says it doesn't support Flex,
  so those tiers stay unpriced. Codex uses the same slug in
  its model catalog (`codex-rs/models-manager/models.json` at
  [openai/codex 640a5d9](https://github.com/openai/codex/blob/640a5d9e2442628656617620ff45059c2c2aacc2/codex-rs/models-manager/models.json)).
  No `gpt-6.3` alias is documented, and the `-healthcare` variant and the
  Bedrock `openai.gpt-6.3-astra` ID are not mapped to it.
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

- Antigravity logs record a model with its thinking level, such as
  `gemini-4-hydrogen-low`. Antigravity's [models page](https://antigravity.google/docs/models/)
  describes `low`, `medium`, `high` and `xhigh` as thinking levels of the named
  model, and its [headless docs](https://antigravity.google/docs/cli/headless/)
  list the CLI slugs, such as `gemini-4-hydrogen-low` for "Gemini 4 Hydrogen
  (Low)". Each Gemini API model page below (checked 2026-12-12) gives one
  Standard paid price that already bills thinking as output, so every thinking
  level of a model takes that model's rate. ai-wrap prices the bare API ID and
  only the levels the page publishes, with no long-context tier for any of them:

  | Antigravity names | Gemini API model | Input / cached input / output per 1M |
  | --- | --- | --- |
  | `gemini-4-hydrogen`, `-low`, `-medium`, `-high`, `-xhigh` | [gemini-4-hydrogen](https://ai.google.dev/gemini-api/docs/models/gemini-4-hydrogen) | $1.50 / $0.075 / $7.50 |
  | `gemini-4-neon`, `-low`, `-medium`, `-high`, `-xhigh` | [gemini-4-neon](https://ai.google.dev/gemini-api/docs/models/gemini-4-neon) | $3.00 / $0.15 / $15.00 |
  | `gemini-4-carbon`, `-low`, `-medium`, `-high` | [gemini-4-carbon](https://ai.google.dev/gemini-api/docs/models/gemini-4-carbon) | $4.00 / $0.20 / $20.00 |
  | `gemini-4-argon`, `-low`, `-medium`, `-high` | [gemini-4-argon](https://ai.google.dev/gemini-api/docs/models/gemini-4-argon) | $4.00 / $0.20 / $20.00 |
  | `gemini-3.8-flash`, `-low`, `-medium`, `-high` | [gemini-3.8-flash](https://ai.google.dev/gemini-api/docs/models/gemini-3.8-flash) | $0.75 / $0.075 / $3.75 through 2026; $1.50 / $0.15 / $7.50 from January 1, 2027 |
  | `gemini-3.6-flash`, `-low`, `-medium`, `-high` | [gemini-3.6-flash](https://ai.google.dev/gemini-api/docs/models/gemini-3.6-flash) | $0.75 / $0.075 / $3.75 through 2026; $1.50 / $0.15 / $7.50 from January 1, 2027 |

  Gemini 4 Argon is deprecated: from December 15, 2026, Google routes API
  requests for it to Gemini 4 Carbon, which has the same rates.
  Only `gemini-4-hydrogen-low` has been seen in real Antigravity logs; the
  other names come from the documentation and are covered by synthetic tests.
  Google publishes the Flash price change without a time zone; ai-wrap applies
  it from midnight UTC. The Flash pages also list an hourly storage fee for
  explicit caching, which is not a token charge and is left out. Google's
  [pricing page](https://ai.google.dev/gemini-api/docs/pricing) adds paid
  Gemini 4 cache writes from January 12, 2027. Antigravity logs carry no
  cache write count, so Gemini 4 records from that date are still priced
  without writes and the output reports how many.

  Some Antigravity models stay unpriced:

  - Claude Opus 5.5 and Claude Sonnet 5.5, including their Thinking variants.
    Anthropic bills cache writes at 1.25 or 2 times input, and Antigravity's
    documented usage fields (`input_tokens`, `output_tokens`,
    `thinking_tokens`, `cache_read_tokens`, `total_tokens`) have no write
    count. ai-wrap's Claude pricing never prices a record without one. The
    logs also don't say whether Google served the request through a regional
    endpoint, which can cost 10% more, and Antigravity documents no CLI slug
    for these models.
  - Gemini 3.7 Flash: deprecated, with no published rate. The API reroutes
    its requests to 3.8 Flash, but that says nothing about Antigravity.
  - Gemini 3.1 Pro: the API lists only `gemini-3.1-pro-preview`, and no
    document says Antigravity's "Gemini 3.1 Pro" is that preview.
  - Orchestrator (`gemini-pro-orchestrator`, `gemini-pro-orchestrator-neon`):
    a planner and an executor model together, with no single rate.

  This is an API-equivalent estimate: Antigravity's
  [plans](https://antigravity.google/docs/plans/?app=antigravity) include
  usage in a quota, and nothing in the logs says what, if anything, was paid.

The pinned [MIT-licensed ccusage source](https://github.com/ccusage/ccusage/tree/997ad7f90189867d9f218aa0e7401586e3b9fde8)
helped verify how older Codex logs carry model context. The embedded table
contains selected factual provider rates and their exact IDs. No third-party
code, datasets, or heuristics are bundled. Runtime never fetches rates.

ccusage at [ec5196c](https://github.com/ccusage/ccusage/tree/ec5196c0a7ec35f40584dc910a2d6dcac0ee40b0)
also reads Antigravity, from its conversation databases rather than these
transcripts. It also keeps cache reads separate from uncached input, as
ai-wrap does. It has no Antigravity-specific Hydrogen mapping. A logged
`gemini-4-hydrogen-low` passes through its name normalization unchanged and is
priced by a fuzzy lookup that treats any effort word (`-low` to `-xhigh`) as
price-neutral for every model, which lands on the `gemini-4-hydrogen` row of
its embedded models.dev snapshot ($1.50, $0.075 and $7.50, matching Google).
Its report commands also fetch LiteLLM and models.dev rates unless run with
`--offline`. ai-wrap reaches the same rate from Google's own documentation,
for the documented Gemini names in the table above only, embedded offline.

For Claude in Antigravity, ccusage maps an internal placeholder (`m402`) to
`claude-opus-5-5` and prices it from the same Anthropic catalog it uses for
Claude Code, switching to the Vertex AI listing when the row records Vertex as
the host. It reads cache writes from a field in the conversation database
that the transcripts ai-wrap reads don't have. So ccusage can price Claude
there at Claude Code's rates, but ai-wrap, reading transcripts, cannot.

## How ai-wrap prices a record

- Claude reports uncached input, cache reads and cache writes separately. The
  write split distinguishes 5-minute and 1-hour writes. When a nonzero write
  count has no split, ai-wrap uses the default 5-minute rate and reports the
  assumption. An inconsistent split leaves the response unpriced.
- Antigravity reports uncached input, cache reads and output separately, so
  each is charged once at its own rate. Its saved logs have no cache write or
  thinking counts. The API bills thinking as output, so the estimate is low by
  the unrecorded thinking, and the output reports how many priced records
  leave thinking out.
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
