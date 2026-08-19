---
title: Research Source Quality Gate - Plan
type: feat
date: 2026-08-18
topic: eng276-source-quality-gate
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Research Source Quality Gate - Plan

## Goal Capsule

- **Objective:** Articles are written only from sources that are actually about their topic and honestly labeled. Clear junk — off-topic pages and paid ad placements — never reaches the writer; borderline material ranks last; and when good evidence is scarce, the operator is told instead of the gap being filled with junk.
- **Means:** A second per-source relevance judgment through the existing guarded judge (KTD1), a deterministic paid-placement scan (KTD3), a block tier ahead of the single cited-set cut (KTD4), relevance as a fourth ranking component (KTD6), a `source_class` label on stored sources (KTD7), and a budget-bounded refill with a structured disclosure marker (KTD9, KTD10).
- **Authority:** Linear ENG-276 and the confirmed dialogue of 2026-08-18/19. Constraints inherited from `docs/SOURCE-FIDELITY.md` and the shipped ENG-335 plan (`docs/plans/2026-08-18-1708-feat-eng335-research-recency-contract-plan.md`).
- **Stop conditions:** Surface rather than guess if (a) the verify judge's calibrated question or verdict schema would have to change, (b) the single-cut invariant cannot be preserved, or (c) any publish gate would need to read `news.research_recency`.
- **Tail ownership:** The implementing session owns tests-green, the backfill run, and the post-ship measurement kickoff (U7).

---

## Product Contract

Product Contract preservation: R1–R10, KD1–KD7, AE1–AE5 unchanged in meaning. Extended with user-confirmed additions from the plan-time synthesis (2026-08-19): R11 (always-disclose drops), R12 (judge-failure keeps the source), AE6, AE7.

### Summary

Extend the research pipeline's shipped source ranking with a quality gate: every searched source gets an AI read for topic relevance and a scan for paid-placement disclosures; clearly off-topic pages and paid placements are removed before the cited set is cut, borderline pages are kept but downranked, ordinary press releases are kept, downranked, and labeled as company statements. When blocking leaves evidence thin, the system re-searches more broadly within the run's existing budget and then discloses what it could not fill. Rounded out by backfilling legacy mislabeled outlet names and a before/after measurement of the off-topic evidence share.

### Problem Frame

The ENG-274 audit found junk stored as verified evidence: a Panama City, Florida local-news roundup attached to a U.S.–Iran piece on two separate articles, and a forex broker's paid press release cited twice as an authoritative "study". Measurement on live bodies (2026-08-09) put the off-topic share of the evidence budget at roughly a quarter on a median body, with 2 of 18 bodies majority off-topic.

The mechanism is now understood. Every searched source already passes a per-source judge, but its question is substantiation — "Does the SOURCE TEXT substantiate this topic?" — not aboutness. A ten-story roundup with one on-topic paragraph substantiates honestly, and the excerpt selector then keeps the 4,000-character window with maximum topic-term overlap, so the persisted evidence looks clean even when the page is 95% about something else. No question anywhere asks "is this page about the topic?". The shipped ENG-335 ranking penalizes some structural junk (wire hosts, aggregator hosts and paths) but never inspects page text and never removes a source. The one prior topic gate (article-level `assessTopicAdherence`) was removed for false positives.

The same 2026-08-09 measurement killed this ticket's original causal theory: off-topic evidence does not predict claim-check refusals (the sign ran backwards). The junk is real; the refusal link is not. This work is justified as evidence quality — cleaner inputs to the writer and honest sourcing shown to clients — and nothing else.

### Key Decisions

- KD1. **Block only clear junk; borderline downranks.** (session-settled: user-directed — chosen over downrank-only and block-below-a-bar: the retired article-level topic gate was removed for flagging good sources, and the block tier must not repeat that.) Governs R3, R4.
- KD2. **An AI relevance read runs on every searched source.** (session-settled: user-directed — chosen over rules-only and rules-first-AI-on-borderline: accuracy over a few seconds and cents per run.) Governs R1.
- KD3. **Paid placements are blocked; ordinary press releases are kept and labeled.** (session-settled: user-directed — chosen over block-all and keep-all: legitimate company announcements stay usable, but never as independent evidence.) Governs R2, R7.
- KD4. **Thin evidence triggers a broader re-search, then honest disclosure.** (session-settled: user-directed — chosen over proceeding silently and over keeping junk when thin: mirrors the shipped recency widen-and-announce pattern.) Governs R8.
- KD5. **Relevance is judged against the topic as the server holds it, never against the drafted article.** The 2026-08-09 study's method lesson: judging against a drafted lede biases the verdict toward an invented angle. Governs R1, R10.
- KD6. **Operator-pasted URLs are exempt.** (session-settled: user-approved — a pasted link IS the source per the ENG-176 rule; the gate polices only what the system found on its own.) Governs R5.
- KD7. **Sold as evidence quality, never as refusal-rate reduction.** (session-settled: user-approved — the refusal causal chain was tested and disproved; claiming it would misrepresent the measurement.) Governs R10.

### Requirements

**The junk check**

- R1. Every searched source is judged for topic relevance — whether the page is about the requested topic, not whether it merely mentions it — before the cited set is cut.
- R2. Every searched source's page text is scanned for a paid-placement disclosure (e.g., a literal "this is a paid press release" notice), independent of whether its host is a known press-release wire.
- R12. When the relevance judge fails on a source, the source is kept and recorded as unchecked, never dropped.

**Blocking and downranking**

- R3. Clearly off-topic sources and paid placements are removed before the single cited-set cut, and never after it.
- R4. Borderline-relevance sources are kept, with relevance joining the shipped weighted ranking as an input rather than forming a separate ordering path.
- R5. Operator-pasted URLs are never blocked, downranked, or reordered by the junk check.
- R6. Every removal is recorded with its reason, so the sourcing of any article can be audited.

**Press-release handling**

- R7. An ordinary (non-paid) press release is kept and ranked low, carrying a label that travels with the source so the writer and the claim-check judge treat it as a company statement, never as an independent study.

**Thin-evidence recovery and disclosure**

- R8. When blocking leaves fewer usable searched sources than the cited-set target, the system re-searches more broadly within the run's existing time and byte budget; if the set is still thin — or no budget remains — the run proceeds and the operator is told via a structured marker, not free prose.
- R11. Any run that dropped at least one searched source reports the drops (count and reasons) through the structured marker, and the agent tells the operator in one line even when the cited set is still full.

**Data cleanup**

- R9. Legacy source rows whose stored outlet label names the search intermediary ("google.com") are backfilled with the publisher name derived from their URL.

**Measurement**

- R10. The off-topic share of the evidence budget is measured before and after shipping, reusing the 2026-08-09 angle-dilution method (angle taken from the stored topic per KD5, judged by a capably sized model), and the result is reported whichever way it points.

### Acceptance Examples

- AE1. **The Panama City case.** **Covers R1, R3, R6.** **Given** a research run for a U.S.–Iran story, **when** search returns the "Morning Coffee: Top headlines" Panama City roundup, **then** the page is removed before the cut with its reason recorded, and it never appears among the article's sources.
- AE2. **The APME FX case.** **Covers R2, R3.** **Given** a returned page whose text opens with "This is a paid press release", **when** its host is not on the press-release wire list, **then** it is still blocked.
- AE3. **An ordinary press release.** **Covers R7.** **Given** a company's own launch announcement relevant to the topic, **then** it survives the gate, ranks below reported coverage, and carries its label, so the article may say "the company announced" but never cite it as an independent study.
- AE4. **A pasted URL.** **Covers R5.** **Given** an operator pastes a link that the relevance check would call off-topic, **then** it is attached unchanged, in paste position.
- AE5. **The thin case.** **Covers R8.** **Given** the gate blocks 4 of 6 found sources, **when** the broader re-search still yields only 2 usable sources, **then** the run completes and the operator is told the evidence is thin.
- AE6. **Blocked but not thin.** **Covers R11.** **Given** the gate blocks 2 of 8 found sources and the cited set still fills, **then** the structured marker carries the 2 drops with reasons and the agent mentions the exclusion in one line.
- AE7. **Judge outage.** **Covers R12.** **Given** the relevance judge times out on one source, **then** that source stays in the set, ranks without a relevance contribution, and the audit records it as unchecked.

### Success Criteria

- The two audited failure cases cannot recur: AE1 and AE2 pass against replayed fixtures of the original pages.
- The measured off-topic share of the evidence budget falls from the ~25% median baseline, on the pre-registered method.
- Added cost and latency stay within the accepted envelope: seconds and cents per research run, not minutes or dollars.

### Scope Boundaries

- No claim of reducing the claim-check refusal rate; the measurement that disproved that link stands (per KD7).
- The verify judge's question, verdict schema, and fail-closed behavior are untouched — it is the calibrated substrate of the gate stack (ENG-171).
- Client-declared preferred outlets stay in ENG-339; the ranking-effectiveness study stays in ENG-338. This work must keep ENG-338's persisted per-run scores reproducible, but does not run the study.
- No global outlet quality list of any kind — the shipped ENG-335 decision (structural signals only) stands.
- The retired article-level topic-adherence gate stays retired; this gate is per-source.
- An all-press-release cited set keeps its `content_class` — press releases are independently fetched non-social sources; no `derivePipelineContentClass` change.
- The ENG-176 adapter-gated social exemption is not widened here.

### Dependencies / Assumptions

- Builds directly on the shipped ENG-335 ranking (`src/lib/ai/research-ranking.ts`, PR #604) and its constraints: ranking and filtering complete before the single cut; pinned sources never enter `rankSearchedSurvivors`.
- Assumption: legacy mislabeled rows number ~11 (measured 2026-08-09; the live count is unverified until the backfill's dry run confirms it).
- Assumption: the paid-placement disclosure is usually literal and near the top of page text, so a conservative deterministic scan catches the audited class.
- The research call's deadline has no slack at either caller (route `maxDuration` minus a 60s tail reserve; the agent-tools registration the same shape) — the refill must live inside that budget, never extend it.

### Sources / Research

- `docs/plans/2026-08-18-1708-feat-eng335-research-recency-contract-plan.md` — the shipped ranking this extends (R7–R11, KTD6 advisory-only scores).
- `docs/analysis/2026-08-09-eng276-angle-dilution.md` and `scripts/eng276-angle-dilution.ts` — the baseline measurement, the disproved refusal causal chain, and a working prototype of the second-call relevance judge.
- `docs/SOURCE-FIDELITY.md` — the single-cut rule (ENG-170) and pasted-URL rules (ENG-176).
- `docs/solutions/conventions/an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md` — governs how drop audits are persisted.
- `docs/solutions/conventions/gate-evidence-must-be-about-the-exact-thing-being-gated.md` — the relevance judge reads the verified excerpt and the server-held topic.
- `src/lib/ai/verify-sources.ts` (`verifyOne`, the substantiation question, `selectRelevantExcerpt`), `src/lib/ai/grounded-judge.ts` (the guarded judge; 15s/3,000-token reasoning-model trap at its header), `src/lib/ai/research-topic.ts` (ladder loop ~659–694, `selectCitedSurvivors` ~862, `persistedSources` ~1481), `src/lib/agent/recency-window-fields.ts` (the marker pattern and its four strip layers).

---

## Planning Contract

### Key Technical Decisions

- KTD1. **Relevance is a second `judgeGrounded` call per verified survivor; the verify call stays byte-identical.** (session-settled: user-approved — chosen over widening the verify question/verdict schema: that pair is the calibrated substrate of the gate stack and rewording it owes a full ENG-171-style recalibration.) The two questions compose as a conjunction — verify gates existence (fail closed), relevance gates quality (R12 semantics) — so there is no disagreement case. `scripts/eng276-angle-dilution.ts` is the working prototype. Governs how R1 is built.
- KTD2. **The relevance judge runs on Sonnet (`anthropic/claude-sonnet-4.5`) with an explicit timeout/maxTokens pair.** (session-settled: user-approved — chosen over Haiku: the 2026-08-09 study's method call that a judge too weak for a subtle question returns noise, and noise biases toward the null.) `judgeGrounded`'s defaults (15s, 3,000 tokens shared) are tuned for non-reasoning Haiku; the new call passes its own pair per the trap documented at the top of `grounded-judge.ts`. Verdict is a closed enum `on_topic | tangential | off_topic` plus a bounded score, mirroring the verify schema shape.
- KTD3. **Paid-placement detection is a deterministic text scan, not a model verdict.** Literal disclosure phrases (e.g., "paid press release", "press release distributor") matched in a bounded head slice (~first 1,500 chars) of the cleaned page text, captured during verification while the full text still exists and carried on the verified source for the scan only, never persisted — the topic-matched excerpt is not a valid input, since its window can start below a top-of-page notice. Same principle as ENG-335's rejection of teaching the judge recency: compute exactly what is computable. The wire-host list stays a ranking penalty, unchanged.
- KTD4. **The gate runs on searched survivors only, after verify and before `rankSearchedSurvivors`.** Blocks remove from the searched array; the single cut (`selectCitedSurvivors`) is untouched, and nothing after it reorders, re-filters, or re-caps (array position is the citation number). Pinned sources never enter this path by construction, which satisfies R5 for free. The gate sits in the shared post-verify path so the Grok fallback provider gets it identically.
- KTD5. **Judge-failure semantics: keep, mark, never drop.** (session-settled: user-approved — chosen over the codebase's default fail-closed drop: this gate's adverse action is deleting evidence that already passed the fail-closed substantiation gate, and an infra outage must not silently thin the corpus.) A failed relevance call keeps the source, exempts it from blocking, contributes no relevance term to its rank, and records `judge_failed` in the audit. The deterministic paid scan has no failure mode and always applies. Governs R12.
- KTD6. **Relevance joins the ranking as a fourth weighted component.** New weights row in `RESEARCH_RANKING_WEIGHTS` (per posture, summing to 1); starting contribution `on_topic = 1.0`, `tangential = 0.4`, `judge_failed` excluded from the weighted sum by renormalizing the remaining weights for that source. Starting values are configuration, not call-site constants. The component score is persisted in `researchRecencySourceRecords` so ENG-338's study stays reproducible from the audit record.
- KTD7. **The press-release label is a new structured `source_class` field (`'press_release'`) on source rows.** (Chosen over folding "(press release)" into the `source_name` string: the structural-marker convention, outlet-identity pollution in a field the claim-check judge weighs, and `source_name` rendering verbatim in reader-facing citation chips.) The field is a server-derived enum, never page text, so it is a safe named exception to the writer-block rule. Declared touchpoints, in data order: `persistedSources` build → `normalizeSources` whitelist + the `Source` interface (`src/lib/content/sources.ts`) → the strict `sourceSchema` in `src/lib/agent/durable/message-store.ts` → `sourceOutputSchema` and the strict `safeSource` projection in `src/lib/agent/tool-output-contracts.ts` (follow the `published_date` precedent) → a fifth named line in `buildSourceBlock` with the sentinel test updated deliberately → the outlet line in `buildVerifiedSet` (`src/lib/content/claim-check.ts`) → the two citation-only producers, which must EMIT the field for it to reach agent and chat at all: the citation projection in `research-topic.ts` (the `sources = persistedSources.map(...)` block) and its durable-parity twin `citationOnlySource` in `src/lib/agent/effects/handlers/content.ts` (the schemas declare the field optional, so a producer that omits it fails silently). Governs how R7 is built.
- KTD8. **Drop audit lives as a `dropped` array in `news.research_recency`.** Third top-level key: `[{url, provider, reason}]` with a closed reason enum (`off_topic`, `paid_placement`, plus `undated` to close the existing blind spot where R9's undated drops vanish without trace). Writing there is sanctioned — the advisory rule constrains reads ("no gate may ever read it"), not writes. Page text never enters the record. Governs how R6 is built.
- KTD9. **Refill is one additional search round inside the same `findVerifiedResearchSources` invocation.** It shares the `judged` dedupe set, the byte budget, and the deadline through the existing `canVerifyMore()` gate; it fires only when post-gate searched survivors are fewer than the cited-fill target and budget remains; it never extends the deadline; a skipped refill is still disclosed. When a recency window is active, the refill uses the ladder's own next rung — the recency contract is never relaxed outside its own ladder. Governs how R8 is built.
- KTD10. **The disclosure marker mirrors `recency-window-fields.ts` exactly.** One module exporting the zod schema and a fields helper returning `{ source_quality: { dropped_count, reasons, refill_ran, final_searched_count, note } }`, with the agent-directed imperative note present whenever `dropped_count > 0`. Declared in all four strip layers (durable research checkpoint schema, `persistArticle` rebuild, `TOOL_OUTPUT_SCHEMAS.research_topic`, `TOOL_SAFE_OUTPUT_CONTRACTS.research_topic`) and emitted by both producers (the inline executor in `agent-tools.ts` and `effects/handlers/content.ts`) — a field declared in only some layers is silently deleted (the ENG-217 failure). Telemetry is best-effort and idempotent, mirroring `recordRecencyWidening`. Governs how R8 and R11 are built.
- KTD11. **The Tavily score floor is unchanged.** It is a pre-verify provider-score filter; the relevance gate is post-verify. They compose; neither replaces the other.

### High-Level Technical Design

Pipeline placement of the gate (new nodes marked):

```mermaid
flowchart TB
  S[Provider search results] --> F[Provider score floor, current_news only]
  F --> V{Substantiation judge, unchanged, fail closed}
  V -->|does not support or judge failed| X1[Dropped by verify, existing]
  V -->|supports| G{Source quality gate, NEW}
  G -->|paid placement scan hit| B1[Blocked, reason paid_placement]
  G -->|off_topic verdict| B2[Blocked, reason off_topic]
  G -->|relevance judge failed| K[Kept, marked unchecked]
  G -->|on_topic or tangential| R[Ranked on recency, authority, depth, relevance]
  B1 --> RF{Survivors below fill target and budget left?}
  B2 --> RF
  RF -->|yes| S2[One broader re-search round, shared budget] --> V
  RF -->|no| C
  K --> C[Single cited-set cut, untouched]
  R --> C
  P[Operator-pasted URLs, exempt] --> C
  C --> W[Writer, claim check, persist, marker to agent]
```

The `source_class` label's path to every consumer (each hop is a declared touchpoint from KTD7):

```mermaid
flowchart TB
  D[Wire-host or path detection at research time] --> SC[source_class on the source row]
  SC --> N1[persistedSources into news.sources]
  N1 --> N2[normalizeSources whitelist into content_outputs.sources]
  SC --> W1[buildSourceBlock line in the writer prompt]
  SC --> J1[buildVerifiedSet outlet line to the claim-check judge]
  SC --> A1[safeSource projection to agent and chat]
```

---

## Implementation Units

### U1. Relevance judge and paid-placement scan module

- **Goal:** A pure module answering, per verified source: is this page about the topic (`on_topic | tangential | off_topic`), and does it carry a paid-placement disclosure.
- **Requirements:** R1, R2, R12 (KTD1, KTD2, KTD3, KTD5).
- **Dependencies:** none.
- **Files:** `src/lib/ai/source-quality.ts` (new), `src/lib/ai/__tests__/source-quality.test.ts` (new).
- **Approach:**
  1. Relevance: one `judgeGrounded` call per source with a caller-supplied aboutness question built from the server-held topic, the closed three-verdict enum, Sonnet, and an explicit timeout/maxTokens pair (KTD2). Each call's effective timeout is the lesser of that configured pair and the time remaining before the run's deadline, mirroring the verify pass's remaining-time clamp. Input text is the same verified excerpt the writer will read (per the gate-evidence convention).
  2. Paid scan: pure function over the head slice KTD3 defines (captured in the verify step alongside the excerpt, scan-only, never persisted) matching a small closed phrase list; returns a boolean plus the matched phrase for the audit.
  3. Failure: the judge's fail-closed sentinel is translated at this seam into KTD5's keep-and-mark result, never a drop.
- **Patterns to follow:** `scripts/eng276-angle-dilution.ts` (the prototype question and Sonnet rationale); `verify-sources.ts` `verifyOne` (schema shape, per-field re-validation, outage-canary discrimination); `grounded-judge.ts` header (timeout trap).
- **Test scenarios:**
  - On-topic page returns `on_topic`; roundup fixture with one on-topic paragraph returns `off_topic` (replayed Panama City text — Covers AE1's judge half).
  - Page opening "This is a paid press release" returns a paid hit even on a non-wire host, with the fixture exercising the same head-slice field the live pipeline hands the scanner and an excerpt window that starts below the notice (replayed APME FX text — Covers AE2's scan half).
  - Disclosure phrase buried far below the head window does not match (conservative scan boundary).
  - Judge timeout/sentinel maps to `judge_failed`, never a drop verdict.
  - Prompt-injection content in the excerpt cannot alter the verdict enum (mirror the grounded-judge injection test shape).
- **Verification:** `npx vitest run src/lib/ai/__tests__/source-quality.test.ts` green; no change to `verify-sources.ts` question or schema.

### U2. Gate wiring, block tier, and drop audit

- **Goal:** Blocks fire in the live pipeline between verify and ranking, with every drop recorded.
- **Requirements:** R3, R5, R6, R12 (KTD4, KTD5, KTD8).
- **Dependencies:** U1.
- **Files:** `src/lib/ai/research-topic.ts`, `src/lib/ai/research-ranking.ts` (dropped-record builder), `src/lib/ai/__tests__/research-provider-fallback.test.ts`.
- **Approach:**
  1. After each provider's verify pass, run U1 on the searched survivors; remove `off_topic` and paid hits from the searched array before `rankSearchedSurvivors` (KTD4).
  2. Accumulate `{url, provider, reason}` drop records; extend the `research_recency` write with the `dropped` array, including the previously invisible undated drops (KTD8).
  3. `judge_failed` sources pass through marked, per KTD5. A gate that runs out of deadline mid-batch records `judge_failed` keep-and-mark for the remaining unjudged survivors rather than blocking them or overrunning the route.
- **Execution note:** Extend the existing `VerifiedResearchFallbackDeps` injection seam rather than module-mocking; freeze the clock for date math but take deadlines from the real clock (the ENG-335 test trap).
- **Test scenarios:**
  - Off-topic searched source is absent from survivors, present in `dropped` with reason (Covers AE1).
  - Paid-placement source blocked on a non-wire host (Covers AE2).
  - Pinned source with an off-topic verdict-bait URL is untouched, keeps paste order (Covers AE4).
  - Judge failure keeps the source in survivors and records unchecked state (Covers AE7).
  - Grok-fallback survivors pass through the same gate (provider recorded in drop records).
  - Undated drop (existing R9 behavior) now appears in `dropped`.
- **Verification:** targeted vitest file green; a run's persisted `research_recency` shows `window`, `sources`, and `dropped`.

### U3. Relevance as a ranking component

- **Goal:** Borderline sources sink in the ranking; the component is persisted for the ENG-338 study.
- **Requirements:** R4 (KTD6).
- **Dependencies:** U1, U2.
- **Files:** `src/lib/ai/research-ranking.ts`, `src/lib/ai/research-ranking-config.ts`, `src/lib/ai/__tests__/research-ranking.test.ts`, `src/lib/ai/__tests__/research-ranking-config.test.ts`.
- **Approach:** Add `relevance` to the component set and a weights row per posture summing to 1 (starting values in config, not call sites); renormalize weights for a `judge_failed` source so it takes no relevance term (KTD6); extend `researchRecencySourceRecords` with the new component.
- **Test scenarios:**
  - `tangential` ranks below `on_topic` at equal recency/authority/depth.
  - Weights sum to 1 per posture (extend the existing config test).
  - `judge_failed` source's total equals the renormalized three-component score, not a zeroed four-component one.
  - Persisted audit record carries the relevance component.
- **Verification:** both targeted vitest files green.

### U4. The `source_class` label end to end

- **Goal:** Ordinary press releases carry a label every consumer sees; nothing strips it.
- **Requirements:** R7 (KTD7).
- **Dependencies:** U2.
- **Files:** `src/lib/ai/research-topic.ts` (`persistedSources`, `buildSourceBlock`, the citation-only projection), `src/lib/content/sources.ts`, `src/lib/agent/durable/message-store.ts`, `src/lib/agent/tool-output-contracts.ts`, `src/lib/agent/effects/handlers/content.ts` (`citationOnlySource`), `src/lib/content/claim-check.ts`, `__tests__/lib/ai/research-topic.test.ts`, `src/lib/content/__tests__/sources.test.ts` (or nearest existing).
- **Approach:**
  1. Derive `source_class: 'press_release'` at research time from the existing wire-host list and path hints; paid hits never reach this point (blocked in U2).
  2. Thread the field through every declared touchpoint in KTD7's list, in data order; the durable `sourceSchema` is a strictObject and THROWS on unknown keys, so it must be declared there before any producer emits it.
  3. Writer: a fifth named line in `buildSourceBlock` (e.g., `Note: company press release — attribute as the company's own statement`); update the sentinel-seeding test deliberately, recording the new named exception.
  4. Claim check: append the class to the outlet line in `buildVerifiedSet` so `considerSourceLabels` shows the judge what kind of source spoke.
- **Test scenarios:**
  - Wire-host source persists with `source_class` and survives `normalizeSources` (Covers AE3).
  - Durable message-store schema accepts the field; absent field (legacy rows) parses cleanly — absent-field semantics, not a migration.
  - Sentinel test: exactly five named writer-visible fields, nothing else leaks.
  - `buildVerifiedSet` output includes the label on labeled sources and is unchanged for unlabeled ones.
  - Regeneration path: a labeled source re-read from `news.sources` keeps its label (one integration-shaped scenario).
- **Verification:** targeted vitest files green; `npm run test:run` green (the sentinel guard lives in the broad suite).

### U5. Refill loop and the `source_quality` disclosure marker

- **Goal:** Thin sets refill within budget; every drop is disclosed to the operator.
- **Requirements:** R8, R11 (KTD9, KTD10).
- **Dependencies:** U2.
- **Files:** `src/lib/agent/source-quality-fields.ts` (new, mirroring `recency-window-fields.ts`), `src/lib/ai/research-topic.ts`, `src/lib/agent/agent-tools.ts`, `src/lib/agent/effects/handlers/content.ts`, `src/lib/agent/tool-operation-checkpoints.ts` (declare the optional field on BOTH the `research` and `persist_article` checkpoint schemas under `TOOL_OPERATION_CHECKPOINT_SCHEMAS.research_topic`, following the `recency` precedent already on both), `src/lib/agent/tool-output-contracts.ts`, plus the matching test files (`src/lib/agent/__tests__/source-quality-fields.test.ts` new).
- **Approach:**
  1. Refill: inside `findVerifiedResearchSources`, after the gate, when searched survivors < fill target and `canVerifyMore()` holds, run one more search round (next ladder rung when windowed; a broadened re-query otherwise) through the same verify+gate path; the `judged` set already prevents re-judging (KTD9).
  2. Marker: build the `source_quality` outcome alongside the recency outcome; fields helper adds the agent-directed note whenever drops occurred (KTD10); declare the field in all four strip layers and emit from both producers.
  3. Telemetry mirrors `recordRecencyWidening` (best-effort, idempotent key).
- **Test scenarios:**
  - Blocks below fill target with budget → refill searches once, excludes judged URLs, new survivors gated (Covers AE5's refill half).
  - Refill still thin → marker carries `refill_ran: true` and final count; note present (Covers AE5).
  - Budget exhausted → no refill, marker discloses drops anyway.
  - Drops with a full cited set → marker present with count and reasons (Covers AE6).
  - Zero drops → no note, marker absent or empty per the recency pattern.
  - Strip-layer round trip: the field survives checkpoint → persistArticle rebuild → tool output → safe projection.
- **Verification:** targeted vitest files green; one manual dev-run transcript shows the agent relaying the drop line.

### U6. Legacy `source_name` backfill

- **Goal:** The ~11 rows labeled "google.com" show their real publisher.
- **Requirements:** R9.
- **Dependencies:** none (independent).
- **Files:** `scripts/eng276-source-name-backfill.ts` (new); export or mirror `sourceNameFromUrl`.
- **Approach:** Mirror the script conventions of `scripts/eng276-angle-dilution.ts` (env loader before imports, service-role client, `--dry` default that prints the corpus and intended writes, explicit `--apply`); derive from `final_url || url`; log any row landing on the `'Web'` parse-failure fallback instead of silently writing it; report actual row count against the assumed ~11.
- **Execution note:** This is a data fix; verification is the dry-run diff plus a spot-check read-back, not unit coverage.
- **Test scenarios:** `Test expectation: none — one-off script; the --dry output and post-apply read-back are the verification.`
- **Verification:** dry run reviewed, apply run logged, read-back shows no remaining "google.com" labels (or named unfixable rows).

### U7. Post-ship measurement

- **Goal:** The before/after junk-rate claim is measured, not asserted.
- **Requirements:** R10 (KD5, KD7).
- **Dependencies:** U1–U5 deployed to production.
- **Files:** `scripts/eng276-angle-dilution.ts` (re-run; extend only if the corpus query needs the post-ship window), `docs/analysis/` (new dated writeup).
- **Approach:** Re-run the pre-registered method on post-ship bodies (angle = stored topic, Sonnet judge); compare the off-topic share of the evidence budget against the 2026-08-09 baseline (~25% median); additionally replay AE1/AE2 fixtures against the deployed gate. Report the result whichever way it points; never frame as refusal-rate work.
- **Test scenarios:** `Test expectation: none — this unit IS the measurement; its output is the analysis doc.`
- **Verification:** analysis doc committed with the numbers and the AE replay outcomes.

---

## Verification Contract

| Check | Command / method | Proves |
|---|---|---|
| Unit + integration suite | `npm run test:run` | All units, the sentinel guard, strip-layer round trips |
| Targeted files during work | `npx vitest run <file>` | Per-unit scenarios above |
| Fixture replays | U1/U2 tests carrying the Panama City and APME FX page texts | AE1, AE2 |
| Local build | `npm run build` | Next 16 route/export constraints hold |
| Live smoke | One production run on a staff workspace with a junk-prone topic (previews cannot run generation) | Marker reaches chat; `research_recency.dropped` populated; labels visible in sources |
| Backfill | `--dry` diff, then `--apply`, then read-back query | R9 |

CI note: GitHub Actions has been billing-blocked (status flip-flops); if red-with-zero-steps, merge on the local suite per repo convention, and treat the "Trigger.dev deployment" check as environmental.

---

## Definition of Done

- U1–U5 merged with their test scenarios green in `npm run test:run`; the writer-block sentinel test updated deliberately, not weakened.
- The verify judge's question, schema, and behavior byte-identical to before this work.
- Live smoke run: drops audited, marker relayed by the agent, press-release label visible to writer and claim check.
- U6 backfill applied and read back; unfixable rows named in the run log.
- U7 measurement kicked off post-deploy with its analysis doc committed (the doc may land after the code PR; the unit is not optional).
- No abandoned experiment code in the diff; `docs/SOURCE-FIDELITY.md` gains a short section for the quality gate (block reasons, R12 semantics, marker name).

---

## Deferred / Open Questions

### From 2026-08-19 review

- **Unwindowed refill's "broadened re-query" is undefined** — KTD9 / U5, the refill loop (P2, feasibility, confidence 75)

  For evergreen topics the refill re-search silently does nothing: with no date window there is no next ladder rung, and re-running the same query returns only pages the shared dedupe set already excludes. "Broader" needs a definition — for example requesting more results for the refill round only, or relaxing the provider's relevance-score floor for that round — a product-visible choice governing the recovery promise (R8, the thin-evidence recovery requirement).
