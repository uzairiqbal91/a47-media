---
title: "fix: U8 claim check over-blocks well-sourced factual pieces — persist claim-bearing evidence"
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
execution: code
product_contract_source: ce-plan-bootstrap
type: fix
date: 2026-07-25
issue: ENG-135
related: ENG-90 (source verification, PR #434 / #435)
depth: standard
migration: none
---

# fix: U8 claim check over-blocks well-sourced factual pieces

## Summary

The publish-time claim check (U8) blocks genuinely well-sourced factual pieces because
the evidence it judges against is page-navigation chrome, not article text. U2 persists
a blind **head-500 slice** of the extracted page; for mainstream news sites that slice is
menus, teasers and bylines. The fix is to persist **claim-bearing** evidence — positively
select the article body during extraction, then persist the topic-relevant 4,000-char
window of it — and to stop the enlarged excerpts from silently overflowing the U8 judge's
prompt. Two smaller changes ride along: U8's instruction is narrowed so it gates facts and
attributions rather than editorial argument, and a structured log makes the next block
diagnosable without a manual session.

No migration. `content_outputs.sources` is free-form jsonb.

---

## Goal Capsule

**For** the operator publishing factual pieces for a client workspace,
**who** currently hits `BLOCKED_UNSUPPORTED_REASON` on essentially every real multi-source
news article,
**this change** makes the persisted verification evidence actually contain the claims a
later check will test,
**so that** the `factual` publish happy path works — while the AE7 misattribution
detection U8 was built for keeps firing.

The gate is not loosened. It fails closed exactly as before; it is given the right
material to judge.

---

## Problem Frame

Two judges disagree over the same thin evidence:

- **U2 (verify time)** asks the *weak* question — "does this page substantiate the topic?"
  It judges up to 12k of extracted page text, so a chrome headline like *"World Cup Rank:
  The 50 best players"* satisfies it. The source **passes**, and its head-500 excerpt —
  which contains none of the rankings — is persisted.
- **U8 (publish time)** asks the *strong* question — "is every specific claim and outlet
  attribution supported?" It judges only the persisted excerpts (no re-fetch, by KTD15).
  Chrome cannot supply specifics, so it **blocks**.

Live repro (South Era Network, `content_outputs` row `3e0d3bd4-8a71-4655-8ab9-1274387e8abc`):
three of four sources persisted pure navigation chrome; only the ESPN scoring-stats page
carried any claimed fact. The Sonnet judge returned `unsupported` **correctly given its
inputs**.

Root cause, `src/lib/ai/verify-sources.ts:406`:

```ts
const excerpt = network.text.slice(0, EXCERPT_MAX_CHARS)   // head-500 of the whole page
```

A third asymmetry compounds it, found while planning: the **writer never reads this text at
all**. `research-topic.ts:192` sets `summary: r.raw_content ?? r.content`, so the writer
drafts from **4,000 chars of Tavily's already-boilerplate-stripped parse**
(`wrapUserContent('web_source', block, 4000)`), while U8 judges 500 chars of our cheerio
head-slice. The writer and the gate have never been looking at comparable material.

---

## Requirements

| ID | Requirement | Source |
|---|---|---|
| **R1** | The persisted excerpt for a verified source contains the topic-relevant portion of the **article body**, not page chrome. | ENG-135 root cause |
| **R2** | Excerpt extraction positively selects the article body where the page exposes one, and falls back to today's whole-body behavior when it does not — no source may become unverifiable because of the new selector. | ENG-135 companion #1 + AC4 |
| **R3** | No verified source is silently dropped from the U8 judge when N sources each carry a full-size excerpt. | ENG-135 AC3 |
| **R4** | U8 gates **facts and outlet attributions** only — interpretation, analysis, prediction and editorial framing are not treated as claims requiring source support. | ENG-135 secondary concern |
| **R5** | A piece whose evidence predates this fix is not permanently unpublishable. | Plan decision (KTD6) |
| **R6** | A U8 block emits enough structured signal to diagnose the evidence gap from logs, carrying **no page-derived text**. | Plan decision (KTD7) |
| **R7** | The AE7 detection U8 exists for — a claim attributed to an outlet whose excerpt does not support it — still blocks. | ENG-135 AC2 |
| **R8** | Every existing security invariant on this path holds: fail-closed (KTD7), no re-fetch on the publish path (KTD15), enum-only verdicts with no page-populated free-text (KTD14), nonce-wrapped untrusted blocks. | `verify-sources.ts` / `grounded-judge.ts` module contracts |

### Acceptance Examples

- **AE1** — The Yamal repro topic, re-researched through the fixed verifier, publishes
  without tripping U8; each persisted excerpt contains the ranking/attribution facts the
  body credits to that outlet.
- **AE2** — A body attributing a claim to CBS News when only the NY Post excerpt supports it
  still returns `unsupported`.
- **AE3** — Five sources × 4,000-char excerpts: every outlet label and excerpt is present in
  the payload the judge actually receives; none is truncated away.
- **AE4** — `reuters.com` negative control still extracts a non-empty body after the sharper
  chrome strip and the positive selector chain.
- **AE5** — A page whose `<article>` element wraps only a stub falls back to whole-body
  extraction rather than being rejected `empty_body`.
- **AE6** — A pre-fix row (excerpts carrying no version marker) skips the claim check with a
  log line rather than blocking forever.

---

## Key Technical Decisions

**KTD1 — Positive main-content selection *plus* a topic-relevance window.**
*(session-settled: user-directed — chosen over the ticket's window-only sketch: the sketch
treats the symptom; chrome-dense text still poisons the window on sites the remove-list
misses.)* `extractHtmlText()` gains an expanded remove-selector list **and** an ordered
positive selector chain (`article`, `[itemprop="articleBody"]`, `[class*="article-body"]`,
`[class*="story-body"]`, `main`); the first candidate clearing a minimum length wins,
otherwise today's whole-body text is used. `verifyOne` then persists the highest
topic-term-overlap window of that text.

**KTD2 — The window selector stays code-only and deterministic.**
The judge continues to return enum + bounded integer only. No free-text span comes back
from a model, so KTD14 is untouched. Scoring is term-overlap against the caller's topic
(never attacker-controlled, capped at 200 chars by `sanitizeForPrompt` upstream), and the
window snaps to a word boundary so we never persist a mid-token fragment.

**KTD3 — U2's judged text is NOT switched to the excerpt.**
*(session-settled: user-directed — chosen over judging the selected window: aligning them
would make "persisted == verified" literally true but changes U2's pass/fail behavior and
risks new false source rejections. Persistence-only keeps the blast radius on the reported
bug.)* `judgeGrounded({ untrustedText: network.text })` is unchanged.
**Honest consequence:** KTD1 still changes `network.text` itself, so U2 verdicts *can*
shift — see Risks R-A. The change removes noise rather than signal, so the expected
direction is better U2 judgments, but this is an assumption to watch, not a guarantee.

**KTD4 — `EXCERPT_MAX_CHARS = 4_000`, matching the writer's per-source window.**
*(session-settled: user-directed — chosen over the ticket's 2,000: the writer already reads
4k per source via `wrapUserContent('web_source', block, 4000)`. Matching it is the tightest
available fix for the writer/gate asymmetry short of sharing a corpus.)* Five sources ≈ 20.2k
of the 24k two-block cap; ≈20KB added per `content_outputs` row. Excerpts are **not** in the
citation-only projection returned to the model, so no attacker page text re-enters model
context.

**KTD5 — Judge budget fixed at both ends.**
*(session-settled: user-directed — chosen over cap-raise-only or budget-only: `MAX_SOURCES`
is 5 today and 5 × 4k fits, but only by arithmetic luck; a future bump would silently drop
later sources again.)* `grounded-judge.ts` gets a larger `untrustedText` cap on the two-block
(U8) path, symmetric with the existing 24k `MAX_CHECKED_BODY_LENGTH`; `buildVerifiedSet`
additionally budgets per source so N excerpts always fit whatever the cap is. U2's
single-block path keeps `MAX_JUDGE_BODY_LENGTH = 12_000` byte-identically.

**KTD6 — Pre-fix evidence is detected by a carriage version marker, not by length.**
*(session-settled: user-approved — the settled decision is "skip U8 when the evidence is
pre-fix"; the chosen preview keyed that off `excerpt length <= 500`. A length test
false-skips a legitimate post-fix row whose pages are genuinely short — that would silently
disable the gate on real content. A `excerpt_v` marker written at persist time is a clean
binary with no false-skip, satisfies the same intent, and self-expires.)* `checkClaims`
no-ops with a log when **no** source carries `excerpt_v >= 2`, mirroring the existing
`count === 0` no-op for legacy pre-U2 rows. Those rows still passed U2 and the sources
existence gate; U8 simply has no material calibrated for it.

**KTD7 — Block diagnostics are metadata-only.**
*(session-settled: user-directed — chosen over an operator diagnostic view or a per-piece
override: the operator-platform plan designates `CLAIM_CHECK_ENABLED` as the outage-only
escape hatch, and widening that stance is a separate decision.)* One structured
`[claim-check] blocked` line carries output id, class, source count, per-source excerpt
lengths, a trimmed flag, verdict and score. **No excerpt text, no body text** — the R7
rejection-log discipline in `verify-sources.ts` applies here too.

**KTD8 — U8's instruction is narrowed, not re-tuned against a corpus.**
*(session-settled: user-directed — chosen over a labeled-corpus tuning loop: the corpus is
its own piece of work and the instruction edit removes the most likely remaining
false-block class at near-zero cost.)* `buildInstruction()` gains an explicit exclusion for
interpretation, analysis, prediction, opinion and editorial framing.

---

## High-Level Technical Design

The evidence path, before and after. Only the boxed stages change.

```mermaid
flowchart TB
  subgraph BEFORE["Today — the evidence gap"]
    B1["Tavily raw_content<br/>(parsed article, 4k)"] --> B2["WRITER<br/>drafts specific claims"]
    B3["our safeFetch<br/>+ cheerio"] --> B4["extractHtmlText<br/>= nav + teaser + body"]
    B4 --> B5["U2 judge<br/>head-12k · weak question"]
    B4 --> B6["persist head-500<br/>= CHROME"]
    B6 --> B7["U8 judge<br/>strong question"]
    B2 --> B7
    B7 --> B8["BLOCKED<br/>correctly, given its inputs"]
  end

  subgraph AFTER["After — claim-bearing evidence"]
    A1["Tavily raw_content<br/>(parsed article, 4k)"] --> A2["WRITER<br/>drafts specific claims"]
    A3["our safeFetch<br/>+ cheerio"] --> A4["extractHtmlText v2<br/>strip chrome → select article body<br/>→ fallback whole body if &lt; MIN"]
    A4 --> A5["U2 judge<br/>head-12k · unchanged call"]
    A4 --> A6["selectRelevantExcerpt<br/>topic-overlap window, 4k<br/>+ excerpt_v: 2"]
    A6 --> A7["buildVerifiedSet<br/>per-source budget under 24k cap"]
    A7 --> A8["U8 judge<br/>facts + attributions only"]
    A2 --> A8
    A8 --> A9["published<br/>· AE7 misattribution still blocks<br/>· block emits structured log"]
  end

  style B6 fill:#8b2f16,color:#fff
  style B8 fill:#8b2f16,color:#fff
  style A4 fill:#1f5d3a,color:#fff
  style A6 fill:#1f5d3a,color:#fff
  style A7 fill:#1f5d3a,color:#fff
```

Extraction decision, made in code with no model in the loop:

```mermaid
flowchart LR
  S["raw HTML"] --> R["remove:<br/>script/style/nav/header/footer/aside<br/>role=navigation, class~menu|promo|teaser|<br/>related|subscribe|newsletter|paywall|cookie"]
  R --> C{"first selector in<br/>article, [itemprop=articleBody],<br/>[class*=article-body],<br/>[class*=story-body], main<br/>with text &ge; MIN_ARTICLE_CHARS?"}
  C -->|yes| Y["use that element's text"]
  C -->|no| N["use whole &lt;body&gt; text<br/>(today's behavior — always safe)"]
  Y --> W["selectRelevantExcerpt(text, topic, 4000)"]
  N --> W
```

*Directional guidance for review — not implementation specification.*

---

## Implementation Units

### U1. Article-body extraction with a length-threshold fallback

**Goal:** Stop feeding chrome into everything downstream, without ever making a page
unverifiable.

**Requirements:** R2, R8. Covers AE4, AE5.

**Dependencies:** none.

**Files:**
- `src/lib/ai/verify-sources.ts` (`extractHtmlText`, ~line 229)
- `src/lib/ai/__tests__/verify-sources.test.ts`
- `src/lib/ai/__tests__/fixtures/` (new directory — see U2)

**Approach:**
Widen the remove selector to add `aside, [role="navigation"], [class*="menu"],
[class*="promo"], [class*="teaser"], [class*="related"], [class*="subscribe"],
[class*="newsletter"], [class*="paywall"]` alongside the existing entries. Then try an
ordered `ARTICLE_SELECTORS` chain; a candidate wins only if its cleaned text reaches
`MIN_ARTICLE_CHARS` (start at 600 — see Open Questions). Otherwise return the stripped
whole-body text, which is exactly today's output. Keep the whitespace collapse and the
existing `empty_body` contract unchanged.

Keep the strip list conservative: `[class*="related"]` and `[class*="promo"]` are the two
most likely to over-match on a real newsroom template, so the fallback must be provably
reachable.

**Patterns to follow:** `src/lib/net/extract-text.ts` (the cheerio strip this mirrors); the
module's own KTD12 comment block — the single-branch fetch→HTML→text path must stay single.

**Test scenarios:**
- Chrome-heavy page with a real `<article>` → extracted text starts with article prose, and
  the nav/teaser strings are absent.
- Page whose `<article>` holds under `MIN_ARTICLE_CHARS` → falls back to whole-body text
  (assert the body prose is present, not an empty/short string).
- Page with no `article`/`main`/`articleBody` at all → falls back; output equals the
  stripped whole-body text.
- Covers AE4. `reuters.com` control fixture → non-empty body after the sharper strip.
- Page where every positive selector matches only removed chrome → falls back rather than
  returning `''` (would otherwise become an `empty_body` rejection).
- Existing over-cap / non-HTML / social-host rejection tests still pass unchanged.

**Verification:** `npx vitest run src/lib/ai/__tests__/verify-sources.test.ts` green;
no existing verifier test modified except where extraction output legitimately changed.

---

### U2. Topic-relevance excerpt window at 4,000 chars

**Goal:** Persist the part of the article that actually carries the claims.

**Requirements:** R1, R8 (KTD2/KTD14). Covers AE1.

**Dependencies:** U1.

**Files:**
- `src/lib/ai/verify-sources.ts` (`EXCERPT_MAX_CHARS`, new `topicTerms` /
  `selectRelevantExcerpt`, `verifyOne` signature, `verifySources` call site)
- `src/lib/ai/__tests__/verify-sources.test.ts`
- `src/lib/ai/__tests__/fixtures/espn-50-best.html`
- `src/lib/ai/__tests__/fixtures/nyt-top-50.html`
- `src/lib/ai/__tests__/fixtures/fox-remaining.html`
- `src/lib/ai/__tests__/fixtures/reuters-control.html`

**Approach:**
Raise `EXCERPT_MAX_CHARS` to `4_000` with a comment recording *why* 500 failed (a head-500 of
a news page is chrome) and why 4,000 (parity with the writer's `web_source` window). Add two
pure helpers: `topicTerms(topic)` returning deduped lowercased content words of length ≥ 4,
and `selectRelevantExcerpt(text, topic, maxChars)` sliding a window in `maxChars/4` steps and
keeping the highest term-overlap start, snapped back to the preceding word boundary. Return
`text` unchanged when it already fits.

Thread the raw `topic` into `verifyOne` alongside `question` — `verifySources` has it at line
433 and currently only bakes it into the judge question string. Hash the *selected* excerpt,
not the head slice.

Export both helpers so they are unit-testable without a fetch.

**Technical design (directional):**

```ts
const EXCERPT_MAX_CHARS = 4_000

export function selectRelevantExcerpt(text: string, topic: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  const terms = topicTerms(topic)
  const STEP = Math.max(1, Math.floor(maxChars / 4))
  let best = { start: 0, score: -1 }
  for (let start = 0; start < text.length; start += STEP) {
    const window = text.slice(start, start + maxChars).toLowerCase()
    let score = 0
    for (const t of terms) if (window.includes(t)) score++
    if (score > best.score) best = { start, score }
  }
  const wordStart = best.start === 0 ? 0 : text.lastIndexOf(' ', best.start) + 1
  return text.slice(wordStart, wordStart + maxChars).trim()
}
```

Fixtures are **trimmed** real markup — enough structure to be representative, not whole
pages. Strip tracking scripts and inline base64 before committing.

**Patterns to follow:** the module's existing "Tunables" block — every constant carries a
comment explaining the number, not just the unit.

**Test scenarios:**
- Covers AE1. ESPN fixture + topic *"Lamine Yamal World Cup ranking"* → selected excerpt
  contains `Yamal` and the ranking figure; the nav strings (`Skip to main content`, `Forget
  whether Germany need Klopp`) are absent.
- NYT fixture → excerpt contains `Messi`, not the byline-only header chrome.
- Fox fixture → excerpt names Yamal, not `Sign In` / `my favs`.
- Text shorter than `maxChars` → returned verbatim, no window scan.
- Zero topic-term overlap anywhere → returns the head window (deterministic, never empty).
- Word-boundary snap: a window whose scored start falls mid-token begins at the token start;
  assert the excerpt does not begin with a partial word.
- `excerptHash` is the sha256 of the *returned* excerpt (guards against hashing the old head
  slice after the refactor).
- Topic of only short words (all < 4 chars) → `topicTerms` empty → head window, no crash.

**Verification:** the four fixtures produce excerpts containing the claims the ENG-135 table
says the body attributed to each outlet.

---

### U3. `excerpt_v` carriage marker through the persist hop

**Goal:** Make "this row's evidence is post-fix" a fact the publish path can read.

**Requirements:** R5.

**Dependencies:** U2.

**Files:**
- `src/lib/ai/verify-sources.ts` (`VerifiedSource` interface)
- `src/lib/ai/research-topic.ts` (`persistedSources` map, ~line 415)
- `src/lib/content/sources.ts` (`Source` interface + the `normalizeSources` whitelist)
- `src/lib/content/sources.test.ts`

**Approach:**
Add `excerptVersion: 2` to `VerifiedSource`, persist it as `excerpt_v: 2` on the
`news.sources` row, and **add it to the `normalizeSources` whitelist**. That whitelist is the
one hop copying `news.sources → content_outputs.sources`; the module comment already warns
that a dropped field makes R23 inert — the same trap applies here, and dropping `excerpt_v`
would silently route every new row down the legacy skip in U5, disabling U8 entirely.

Free-form jsonb — no migration. Absent on every existing row, which is exactly the signal.

**Patterns to follow:** the `excerpt` / `excerpt_hash` / `final_url` carriage added by U2/U3
of the source-verification plan — same three-file shape, same comment discipline.

**Test scenarios:**
- `normalizeSources` preserves `excerpt_v` when present and numeric.
- `normalizeSources` leaves it `undefined` for a legacy entry, and for a non-numeric value.
- The existing whitelist tests (excerpt / excerpt_hash / final_url preserved, unknown keys
  dropped) still pass.

**Verification:** `npx vitest run src/lib/content/sources.test.ts` green.

---

### U4. Judge budget — 24k two-block cap plus per-source budgeting

**Goal:** Enlarged excerpts must never push a later source out of the judge's prompt.

**Requirements:** R3, R8. Covers AE3.

**Dependencies:** none (parallel-safe with U1–U3; sequence before U5, which shares
`claim-check.ts`).

**Files:**
- `src/lib/ai/grounded-judge.ts` (new `MAX_MULTI_SOURCE_BODY_LENGTH`, cap selection in
  `judgeGrounded`)
- `src/lib/content/claim-check.ts` (`buildVerifiedSet` signature + per-source budget)
- `src/lib/ai/__tests__/grounded-judge.test.ts`
- `src/lib/content/__tests__/claim-check.test.ts`

**Approach:**
In `judgeGrounded`, select the `untrustedText` cap by path: the single-block (U2) path keeps
`MAX_JUDGE_BODY_LENGTH = 12_000` **byte-identically**; the two-block path (when `checkedText`
is present) uses a new `MAX_MULTI_SOURCE_BODY_LENGTH = 24_000`, symmetric with the existing
`MAX_CHECKED_BODY_LENGTH`. Document why the U8 side needs the larger budget — it carries N
excerpts, not one page.

In `buildVerifiedSet`, take the budget as a parameter and divide it across the sources that
carry an excerpt, subtracting the per-entry framing overhead (`[N] Outlet: …\nVerified
excerpt: ` plus the `\n\n` separators). Slice each excerpt to its share and return a
`trimmed` flag when any slice actually bit. Note in the comment that `wrapUserContent`
truncates *before* whitespace collapse, so the budget must be computed against the
pre-sanitize string.

**Technical design (directional):**

```ts
// grounded-judge.ts
const cap = typeof checkedText === 'string'
  ? MAX_MULTI_SOURCE_BODY_LENGTH   // 24_000 — N excerpts, not one page
  : MAX_JUDGE_BODY_LENGTH          // 12_000 — U2 unchanged
const wrappedSource = wrapUserContent(tag, untrustedText, cap)

// claim-check.ts
function buildVerifiedSet(sources: Source[], budget: number):
  { text: string; count: number; excerptChars: number[]; trimmed: boolean }
```

**Patterns to follow:** the existing `MAX_CHECKED_BODY_LENGTH` comment — it states the reason
for asymmetry and names the residual (a longer body is still truncated). Match that shape.

**Test scenarios:**
- Covers AE3. Five sources × 4,000-char excerpts → the string handed to `wrapUserContent`
  contains all five `Outlet:` markers and all five excerpt heads; nothing is lost to the cap.
- Eight sources × 4,000 (simulating a future `MAX_SOURCES` bump) → each excerpt trimmed to
  its share, all eight outlet labels still present, `trimmed === true`.
- One source with a 4,000-char excerpt → not trimmed, `trimmed === false`.
- Sources with empty/whitespace excerpts are skipped and do not consume budget.
- `judgeGrounded` single-block path (no `checkedText`): system prompt and user message stay
  byte-identical to the current output — assert against the existing snapshot/injection test.
- `judgeGrounded` two-block path: a 20k `untrustedText` survives un-truncated; a 30k one is
  truncated at 24k (documented residual, not a silent drop of a whole source).
- Existing nonce-wrapper and strip-list injection tests unchanged and green.

**Verification:** `npx vitest run src/lib/ai/__tests__/grounded-judge.test.ts
src/lib/content/__tests__/claim-check.test.ts` green; the U2 prompt-equality test is the
guard that this unit did not change verify-time behavior.

---

### U5. Legacy-evidence skip and structured block diagnostics

**Goal:** Don't strand pre-fix rows; make the next block diagnosable from logs.

**Requirements:** R5, R6, R8 (KTD14 — metadata only). Covers AE6.

**Dependencies:** U3 (needs `excerpt_v`), U4 (shares `buildVerifiedSet`'s signature).

**Files:**
- `src/lib/content/claim-check.ts` (`checkClaims` — legacy skip, block log, new optional
  `outputId` arg)
- `src/app/api/content-feed/[id]/publish/route.ts` (~line 121 — pass `co.id`)
- `src/app/api/social/wordpress/publish/route.ts` (~line 163 — pass `contentOutputId`, bound at line 89)
- `src/lib/agent/agent-tools.ts` (~line 870 — pass `contentOutputId`)
- `src/lib/content/__tests__/claim-check.test.ts`

**Approach:**
Add an optional `outputId?: string` to `CheckClaimsArgs`, used **only** for log keying — never
written anywhere, mirroring the `taskId` discipline in `verify-sources.ts`. All three call
sites already have the id in scope.

After `buildVerifiedSet`, before the judge call: if no included source carries
`excerpt_v >= 2`, log `[claim-check] pre-fix excerpts — skipping claim check` and return
`{ ok: true }`. Place it immediately after the existing `count === 0` no-op and document it
as the same posture — the row passed U2 and the sources existence gate; U8 has no material
calibrated for it. Note that the branch self-expires: every row written after U3 carries the
marker.

On any block (unsupported/unclear **and** judge-failed), emit one structured
`[claim-check] blocked` line: `outputId`, `contentClass`, `sourceCount`, `excerptChars[]`,
`trimmed`, `verdict`, `score`. Assert in the comment — and in a test — that no excerpt text
and no body text appears in it.

**Execution note:** write the "log carries no page text" test first; it is the invariant most
likely to be broken by a well-meaning later edit that adds the excerpt to the log line for
convenience.

**Test scenarios:**
- Covers AE6. All sources lack `excerpt_v` → returns ok, judge never called, skip logged.
- At least one source carries `excerpt_v: 2` → judge is called normally.
- Mixed row (one marked, three legacy) → judge is called; the legacy excerpts still
  participate (they are evidence, just thin).
- Covers AE2. Judge returns `unsupported` → blocked with `BLOCKED_UNSUPPORTED_REASON`, and
  the structured line is emitted with the right `sourceCount` / `excerptChars`.
- Judge fails closed → blocked with `BLOCKED_JUDGE_FAILED_REASON`, and the block line still
  emits (verdict recorded as the closed sentinel).
- The emitted log payload contains **no** substring from any excerpt and none from the body —
  assert against distinctive sentinel strings planted in both.
- `outputId` omitted → logs `null`, no throw.
- Kill switch off, non-`factual` class, empty body, `count === 0`: existing no-op behavior
  unchanged, and no block line emitted.

**Verification:** `npx vitest run src/lib/content/__tests__/claim-check.test.ts` green;
`npx tsc --noEmit` clean across the three call sites.

---

### U6. Narrow the U8 instruction to facts and attributions

**Goal:** Stop the judge from treating a thesis sentence as an unsupported claim.

**Requirements:** R4, R7.

**Dependencies:** U5 (same file; keep the diffs separable).

**Files:**
- `src/lib/content/claim-check.ts` (`buildInstruction`)
- `src/lib/content/__tests__/claim-check.test.ts`

**Approach:**
Add an explicit exclusion clause to `buildInstruction()`: interpretation, analysis,
prediction, opinion and editorial framing are **not** checkable claims. Keep the
`"supported" / "unsupported" / "unclear"` decision rule and the outlet-attribution language
exactly as they are — that language is what `considerSourceLabels: true` pairs with, and
weakening it would neuter AE7.

This is an instruction edit, not a calibration exercise. The plan does **not** claim it is
measured; the labeled-corpus tuning loop is deferred (see Scope Boundaries).

**Test scenarios:**
- The instruction string contains the exclusion clause and still contains both the
  every-factual-assertion rule and the outlet-attribution rule.
- Covers AE2 (regression). With a mocked misattribution verdict the block path is unchanged —
  this unit alters prompt text only, not control flow.
- `considerSourceLabels: true` is still passed from `checkClaims` (guard against an
  accidental drop while editing the adjacent call).

**Verification:** `npx vitest run src/lib/content/__tests__/claim-check.test.ts` green.

---

## Verification Contract

| Gate | Command / action | Expected |
|---|---|---|
| Types | `npx tsc --noEmit` | clean |
| Unit — changed surface | `npx vitest run src/lib/ai/__tests__/verify-sources.test.ts src/lib/ai/__tests__/grounded-judge.test.ts src/lib/content/__tests__/claim-check.test.ts src/lib/content/sources.test.ts` | green |
| Unit — full suite | `npm run test:run` | green (baseline ~2750 passing) |
| Build | Vercel preview deploy | pass |
| Live tail (post-deploy) | Re-run the FIFA/Yamal topic in the South Era Network workspace; publish the resulting output | publishes, no `BLOCKED_UNSUPPORTED_REASON` |
| Live tail (post-deploy) | Publish a piece with a deliberately swapped outlet attribution | still blocked |

**CI note:** the three GitHub Actions checks (`rpc-trycatch-guard`, `vitest`,
`vitest (real Postgres)`) fail in 1–2s with empty steps on every PR in this org — that is the
Actions billing block, not code. Validate locally; Vercel is the real build gate.

---

## Definition of Done

- [ ] U1–U6 landed on one PR against `main` (branch `andreteow01/eng-135-u8-claim-check-over-blocks-well-sourced-factual-pieces-u2`).
- [ ] Every gate in the Verification Contract green, with the local-validation note recorded on the PR.
- [ ] `EXCERPT_MAX_CHARS`, `MIN_ARTICLE_CHARS` and `MAX_MULTI_SOURCE_BODY_LENGTH` each carry a comment explaining the number.
- [ ] U2's single-block judge prompt proven byte-identical by test.
- [ ] The `[claim-check] blocked` log proven to carry no page-derived text by test.
- [ ] `excerpt_v` proven to survive the `normalizeSources` hop by test.
- [ ] Both live tails run and recorded on ENG-135; ENG-135 closed.
- [ ] Follow-up issue filed for writer/verifier corpus divergence (see Scope Boundaries).
- [ ] Follow-up issue filed for the U8 interpretive-prose corpus (see Scope Boundaries).
- [ ] No migration shipped and none needed — confirm `content_outputs.sources` untouched at the DDL level.

---

## Scope Boundaries

### In scope
Excerpt evidence selection, extraction quality, judge budget, the legacy-evidence skip, block
diagnostics, and the U8 instruction narrowing.

### Deferred to Follow-Up Work

- **Writer/verifier corpus divergence.** The writer drafts from Tavily's `raw_content`; U8
  judges our cheerio extract. A fact present in one and absent from the other (paywall,
  JS-rendered content, A/B variant) still false-blocks even with a perfect window. File as its
  own issue. Options surveyed: feed the writer our verified text, or persist and judge both
  corpora.
- **U8 calibration against a labeled corpus.** U6 is an instruction edit, not a measurement.
  Building grounded-but-analytical pieces that should pass and misattributed pieces that
  should block, then tuning against them, is separate work.
- **Aligning U2's judged text with the persisted excerpt** (KTD3). Would make
  "persisted == verified" literally true; deferred because it changes source recall.

### Out of scope (not deferred — decided against)

- **Backfilling already-live or already-blocked rows.** Fix-forward, per ENG-90. The U5
  legacy skip unstrands pre-fix rows; it does not repair their evidence.
- **A re-verify script** rewriting `excerpt` / `excerpt_hash` in place. It would put
  arbitrary-URL fetches on an admin path and reintroduce the verify→publish TOCTOU that KTD15
  exists to prevent.
- **A per-piece operator override on U8.** The operator-platform plan designates
  `CLAIM_CHECK_ENABLED` as the outage-only escape hatch; widening that is a separate decision.
- **The Kane 6-vs-7-goals discrepancy** in the repro body. A genuine writer error, incidental
  to this bug.

---

## Risks

| ID | Risk | Mitigation |
|---|---|---|
| **R-A** | **U2 verdicts shift.** KTD1 changes `network.text`, which U2 judges — so despite KTD3's persistence-only framing, a source whose topic evidence lives *outside* the selected article element could now fail U2 where it previously passed. | The change removes chrome, so the expected direction is better judgments. Guarded by the length threshold + whole-body fallback (never empty), the `reuters` negative control, and the "no `article`" fallback test. Watch the `off_topic` rejection rate in `[verify-sources] source rejected` logs after deploy. |
| **R-B** | Over-matching remove selectors (`[class*="related"]`, `[class*="promo"]`) strip real article content on some templates. | Kept conservative; fallback path always reachable; negative control asserted. If recall drops, narrow the two loosest patterns first. |
| **R-C** | `MIN_ARTICLE_CHARS = 600` is a guess. Too high → the positive selector never wins; too low → a stub `<article>` beats the real body. | Both failure modes degrade to today's behavior or better, never to `empty_body`. Recorded as an Open Question to measure against real pages. |
| **R-D** | The U5 legacy skip is a gate-open path. A bug in `excerpt_v` carriage (e.g. dropped by `normalizeSources`) would silently disable U8 on **all** new rows. | U3's whitelist test is the specific guard; U5's mixed-row test proves the marker is read, not assumed. Call this out explicitly in code review. |
| **R-E** | 4k excerpts grow `content_outputs.sources` ~4× (≈20KB/row at 5 sources) and the U8 prompt to ~84% of its cap. | Bounded by `MAX_SOURCES = 5` and the per-source budget; excerpts are excluded from the citation-only projection, so nothing extra reaches model context. |
| **R-F** | Committed real-outlet HTML fixtures go stale or bloat the repo. | Trim to representative structure, strip scripts and inline base64, and treat them as frozen shape fixtures — they test our extractor, not the live sites. |

---

## Open Questions

1. **`MIN_ARTICLE_CHARS` value.** 600 is the starting point. Worth a one-off measurement
   across ~15 real news URLs (extracted length before/after) during implementation; adjust if
   the positive selector rarely or always wins. Not blocking — both directions degrade safely.
2. **Do any of the four fixture outlets forbid committing trimmed markup?** If so, substitute
   a synthetic page with the same chrome-then-claims shape for that outlet; the assertion is
   about our extractor, not the outlet.

---

## Sources & Research

- **ENG-135** (Linear) — root cause, repro row, proposed fix sketch, acceptance criteria.
- **ENG-90 / PR #434, #435** — the source-verification work this follows up; KTD7 (fail
  closed), KTD10 (judge model as a parameter), KTD12 (owned extraction path), KTD14
  (enum-only verdicts, body-only judging), KTD15 (no re-fetch at publish).
- `docs/plans/2026-07-23-001-feat-source-verification-plan.md` — U2, U8, U11 contracts.
- `docs/plans/2026-07-25-001-chore-operator-backlog-sequencing.md` — Track A1; ENG-135 lands
  before ENG-143 (Track C) because both want `grounded-judge.ts`.
- Codebase read during planning: `src/lib/ai/verify-sources.ts`, `src/lib/ai/grounded-judge.ts`,
  `src/lib/ai/prompt-safety.ts`, `src/lib/ai/research-topic.ts`, `src/lib/content/claim-check.ts`,
  `src/lib/content/sources.ts`, and the three `checkClaims` call sites. The
  `MAX_SOURCES = 5` cap and the Tavily `raw_content` writer path were both found here, not in
  the issue.
