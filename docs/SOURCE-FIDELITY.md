# Source Fidelity & Publish Gates

*Extracted from CLAUDE.md, August 2026. Covers ENG-90, ENG-170, ENG-171, ENG-176.*

This is the stack that stops the writer publishing something it cannot support. Four
epics, each fixing a different way the chain from *evidence* → *draft* → *publish gate*
came apart. The recurring failure shape: **a gate cleared by evidence about a different
thing than the one being judged.**

Related: [ARCHITECTURE.md](ARCHITECTURE.md) · [CONSTRAINT-ENFORCEMENT.md](CONSTRAINT-ENFORCEMENT.md) ·
[`docs/solutions/`](solutions/) (per-incident writeups)

---

## ENG-90 — Source verification (Phase 2)

The publish gate keys off the server-managed `content_outputs.content_class`:
`creative` / `factual` / `factual_unverified`. A post-migration NULL is **refused**.

**`CONTENT_CLASS_MIGRATION_TS`** (env, ISO-8601) bounds the NULL grandfather — set it to
the U5 code-deploy instant. An unparseable value now **fails CLOSED** (blocks all
NULL-class rows) and logs.

### Publish-time claim check (`checkClaims`, U8)

Runs on the **3 body surfaces** (WordPress / content-feed / agent). It judges the
**shipping** body — for WordPress that is `wpContent.markdown`, *not* a fragment — via
`judgeGrounded` with `considerSourceLabels: true` (outlets matter here, unlike U2's
KTD14) and a nonce-wrapped `checkedText` slot.

Fails closed. Kill switch **`CLAIM_CHECK_ENABLED`** (default ON).

---

## ENG-171 — Claim-check calibration + operator override

### The judge is Opus 5, on measured evidence

`DEFAULT_CLAIM_CHECK_MODEL` is **Opus 5**. Sonnet 4.5 published two planted
misattributions *consistently*, and **no instruction variant or vote count recovered
them** — repeat-and-vote is powerless against a **deterministic** miss.

Measured **6% false flags / 100% detection over 218 judgements**. The rule of three
bounds the true miss rate near **1.5%, not zero** — never say "no article can slip".

### Config

Judge config is injectable (`claim-check-config.ts`: instruction / `judgeTrials` /
`unclear` / model / timeout). Production passes **nothing** and gets
`SHIPPED_CLAIM_CHECK_CONFIG`.

- **`JUDGE_MAX_TOKENS` is 1500, not 200.** A reasoning model spends 78–188 tokens
  thinking first, so at 200 it returned `finish_reason: length` with empty content and
  read as a judge outage in **386 of 411 trials**.
- **`CLAIM_CHECK_TIMEOUT_MS` is 60s per call** (U2's Haiku path keeps 15s). Therefore
  **every surface calling `checkClaims` must declare a larger `maxDuration`** — both HTTP
  routes now do (300 each; the content-feed one declared none until ENG-171 review).
- The agent path's `registration.timeoutMs: 300_000` is **NOT the same guarantee**: per
  the Durable Agent Runtime rules it is enforced only on the isolated-executor HTTP path,
  and the embedded executor does not read it. Treat the agent leg's ceiling as
  **undeclared**, not as 300s.

### The `overridable` bit

**`ClaimCheckResult.overridable` is the ONE bit three surfaces gate the operator's
"publish anyway?" on.** It is true **ONLY** for a COMPLETED adverse verdict — never for a
judge failure, never for any no-op skip (KTD8). A judge outage presented as overridable is
the fail-open this whole design exists to prevent. Pinned by mutation-tested assertions in
`claim-check.test.ts`.

- The acknowledgement is `{ acknowledged, output_id, body_hash }`. The server
  **recomputes** the hash from the body it is about to publish and **never trusts the
  request's**.
- The audit row is a **fail-closed precondition** — the one place an audit failure blocks
  the primary action, because here the row *is* the control.
- **The agent may never self-acknowledge**: `claimCheckOverrideRefusal` reads **RAW args**
  on BOTH dispatchers (zod strips unknown keys, so a check after validation is dead code),
  and `executePublishContent` has **no override branch at all**.

---

## ENG-170 — ONE corpus: the writer reads the string the gate judges

`buildSynthesisInput` puts **`sv.excerpt`** — the very string persisted to
`sources[].excerpt` — in the block's `Summary:`.

It used to be Tavily `raw_content`, *a different fetch of the same URL*, which is why
correctly-sourced pieces were refused for evidence U8 never saw.

- `Title:` / `Source:` / `URL:` are the **ONLY** identification-only exceptions.
- `Key facts:` is **deleted, NOT re-derived** — re-deriving it would invent evidence.
- **No `raw_content` fallback for a thin excerpt, and no thinness threshold.** A sentinel
  guard keyed off the candidate's own keys turns red on any new writer-visible field.
- The wrap cap is **computed** (`EXCERPT_MAX_CHARS + measured framing`), never a flat
  number: `sanitizeForPrompt` slices the WHOLE block, so framing is budget the excerpt
  cannot spend.

### Parity is a property of the SET too

`selectCitedSurvivors` (citable-filter + `MAX_CITED_SOURCES` cap) runs **ONCE** and feeds
both the writer and `news.sources`. **Never re-filter or re-cap on one side** — Tavily asks
for 8, the verifier caps nothing, so >5 survivors is routine and the writer would otherwise
draft from excerpts no row persists.

---

## ENG-176 — A pasted URL IS the source

`research_topic` takes `source_urls`. `read-operator-url.ts` fetches each through the
verifier's own `fetchSourcePage` (KTD13 — same guards, same excerpt, same hash, same
`EXCERPT_VERSION`), pins it into the cited set in **paste order**, and **retrieval may add
but never displace it**.

An unreadable URL produces **no content at all** — no searched substitute, no partial
piece. The refusal names the cause and offers text/screenshot.

> **Do NOT "helpfully" restore a search fallback.** Silently swapping the operator's URL
> for an invented query is the bug (13/13 news pastes), and it is invisible because the run
> looks successful.

### Two guards, both fail-closed

1. The per-turn **`TurnUrlState`** gate (loop-owned, mirrors `TurnResearchState`) — **a
   model assertion cannot clear it**; only a server-side read / image-read / watch does.
2. The **`url_in_topic`** refusal, for a URL reconstructed into `topic`.

### Budget is derived, never a literal

`src/lib/content/source-budget.ts`:
- total = `MAX_CITED_SOURCES × EXCERPT_MAX_CHARS`
- per-source allowance = `min(cap, total/n)` over the **WHOLE** cited set
- ceiling = `floor(total/2000)` = 10

`normalizeSources`' cap tracks it (a flat 5 dropped pinned sources on the hop into
`content_outputs.sources`). `n ≤ 5` is byte-identical to pre-ENG-176. A sliced excerpt is
**trimmed then re-hashed** — a trailing space breaks ENG-170 parity, because
`sanitizeForPrompt` trims.

One `createByteBudget()` spans the pinned reads AND `verifySources` (which takes `budget`)
— a budget per stage spends `MAX_BATCH_BYTES` twice per call.

### Dedupe and source type

`news.source_type = 'user_url'` is registered in `RESEARCH_SOURCE_TYPES` — unregistered
means a source-less run publishes as `creative`.

**`selectCitedSurvivors` dedupes pinned ∪ searched on `finalUrl || candidate.url`, pinned
winning.** The operator pastes an article and describes its topic, so retrieval returning
that same article is ordinary. Undeduped it is an ENG-170 R2 **SET divergence**, not a
cosmetic repeat, because `normalizeSources` drops the twin on the copy hop while the writer
already drafted from both.

### URL matching and intent cues

- **Turn-gate URL matching goes through `canonicalizePastedUrl`** — folds trailing sentence
  punctuation, scheme/host case, one trailing slash, fragment; **path case / query / port
  PRESERVED**. The message-side and tool-result-side spellings are derived independently,
  and raw equality let a sentence-ending `.` deadlock a whole turn on a page we had read.
- **Intent cues are matched word-bounded and with the URLs stripped out of the message.** A
  bare `includes()` fires `source` inside "re**source**", and a slug like
  `/how-to-recreate-…` classified the link *itself* as a reference — which CLEARS the gate
  and silently discards the paste (the ENG-176 bug through its own guard).
- An **`asked`** (source-vs-reference unclear) URL is refused by `research_topic` too, not
  just by the drafting gate — otherwise the model resolves the ambiguity the operator was
  promised a question about.
- The raster/video short-circuit is the ONLY state that clears the gate with no server-side
  read, so it matches the parsed **pathname** (a `?share=card.png` query used to answer for
  the whole page). `asked` can never be promoted to `read` — only to `reference_routed`
  (magic-byte/host proof about the resource) or `refused`.

---

## ENG-176 KTD9 — The social-host denylist is split by TRUST CLASS, not by host

`SOCIAL_HOST_SUFFIXES` / `isSocialHost` live in `src/lib/net/social-hosts.ts` — one list,
two questions: the search-path rejection AND the social-only corroboration check.

### The exemption is adapter-gated, not trust-gated

An **operator-pasted** URL carries `WebSource.operator_pinned` and skips `isSocialHost` —
**and nothing else** (SSRF, ports, byte cap, content-type all still apply).

Only **X** has a reader (U2). Every other platform's public HTML is a login wall, so
exempting on trust alone sent a pasted Instagram/Facebook/TikTok URL down the generic path
to be cited as **page chrome** — worse than the honest `social_host` refusal it replaced.

> **Widen this by adding an adapter, never by adding a host to a list.**

### Class rules

- A **search-supplied** candidate never carries `operator_pinned`.
- The marker rides the **candidate, never the call**: `verifySources` takes a flat array and
  mixed batches are normal, so a call-level flag would exempt searched entries too and
  silently undo ENG-90's redirect defence.
- A **followed destination** (U3, one hop, first outbound link only) is **search-class**
  (KTD27). Provenance and trust diverge exactly here: it is a pinned *citation* but not
  exempt — else a hostile post launders a social URL into the exempt class through its own
  link. **Collapsing the two classes back into one rule looks like a simplification and
  re-opens the hole.**

### Social-only cited set → `factual_unverified`, NEVER `creative`

Via `hasNonSocialSource`; a non-parseable URL does not corroborate.

**BOTH derivation paths must enforce it:**
1. `derivePipelineContentClass` recomputes from the persisted sources.
2. The agent media path (`generate_video` / `generate_avatar`) reads the per-turn
   `research.outcome`, so `executeResearchTopic` records `'unverified'` on a social-only
   result — an unconditional `'factual'` there published "paste a post, then make a video"
   as verified fact.

**One predicate, called not mirrored**: the inline copy drifted because `isSocialHost`
calls an unparseable URL "not social".

### X specifics

X posts are read via the public **syndication endpoint** (`src/lib/ai/x-post.ts`,
undocumented — seam per KTD11). The **planned** fallback is our own `X_CLIENT_ID` app-only
token, not a vendor — **it is NOT implemented**: every failure path returns a typed
`fetch_failed` today. `x.com/i/article/…` has no status id and is **refused**, never fetched
as a status.

---

## `extractSocialViaGemini` answers from MODEL MEMORY

It must stay **unreachable from any source path** — for a post it is fabrication, not
retrieval.

`src/lib/net/extract-text.ts` is untouched (the retired legacy reels path still imports it pending removal). A **module-graph
test** in `read-operator-url.test.ts` walks the reader's real import graph to keep it out.
