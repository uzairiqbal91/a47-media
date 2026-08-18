---
title: Research Recency Contract - Plan
type: feat
date: 2026-08-18
topic: eng335-research-recency-contract
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Research Recency Contract - Plan

## Goal Capsule

- **Objective:** An operator's time words produce sources that match them. After this ships, "the recent X" either returns coverage inside the requested window or states plainly that nothing exists there and names the newest thing found. A 17-month-old story can no longer silently satisfy "recent" (Linear ENG-335).
- **Means:** Server-owned per-turn recency window + date-bounded search with an in-call widening ladder + one posture-weighted ranking before the single citation cut (KTD1, KTD3, KTD4).
- **Product authority:** Linear ENG-335 (settled design, 2026-08-17) → this plan's Product Contract → Planning Contract. The 2026-08-18 dialogue settled first-delivery scope, authority-signal scope, rollout, the 7-day default, and the four research-driven call-outs (KD6–KD8, KTD6).
- **Stop conditions:** Stop and surface if the Tavily `start_date` parameter does not behave as documented on the `news` topic, or if the `news.research_recency` migration cannot be applied to prod before merge.
- **Execution profile:** All work on one branch; migration applied to prod before merge; local full-suite runs are the merge gate; live AE1 verification on prod immediately after deploy.
- **Product Contract preservation:** changed per confirmed 2026-08-18 synthesis — R3 gained precedence rules, R9/R11 scoped to searched sources under a news window (pinned exempt); added R12–R15, AE6–AE8, KD6–KD8. Post-review, user-confirmed: R5 gained the rung-advance rule and the final search probe, R9 gained the fallback-provider exemption, and R16 + AE9 added the Studio search-box behavior (time words only, no default window).

---

## Product Contract

### Summary

Teach the research pipeline what "latest" means: the agent learns today's date, operator time words become hard date bounds on the web search, surviving sources are re-ordered by one posture-weighted score (recency + authority + depth) with every component score persisted for audit, and an empty window widens automatically and announces itself. Live for all workspaces at deploy; the ranking-validation study (ENG-338) and client-declared outlet boosts (ENG-339) follow as separate tickets.

### Problem Frame

Observed 2026-08-17 in the test workspace: an operator asked for "the recent malaysia DAP convention" and research returned a March 2025 convention — roughly 17 months stale — with every layer treating that as a correct result. The full forensic is in Linear ENG-335; the shape is seven compounding faults. The agent is never told the current date, and the research tool's own example teaches baking a year into the query, so the model guesses the year and guesses wrong. The search runs with no date filter against a provider that cannot sort by date. `published_date` is captured and displayed but never used to sort, filter, or gate — and it is stripped before the model ever sees it. The citation judge is asked only whether a source substantiates the topic, so staleness cannot fail it. The fallback prompt merely asks nicely for recent sources. The internal-DB search tool already does recency correctly — the live-web tool the agent is told to prefer is the only research surface without it. All twelve of the ticket's code claims were re-verified against `main` on 2026-08-18 (post-#597 and post-#601); all still hold.

### Key Decisions

- KD1. **Adopt ENG-335's settled design (D1–D7, decided 2026-08-17) as the product rule set.** The ticket is the design authority; this contract records it as requirements and adds the dialogue's deltas. Governs R1–R11.
- KD2. **Ship the full build first; run the pre-registered ranking study on real usage immediately after (ENG-338).** (session-settled: user-directed — chosen over gating the ship on a hand-labelled study: stops the live stale-news bug days sooner, and persisted component scores keep the later study honest.) Governs R10.
- KD3. **Authority signals are structural-only in v1 (ENG-339 adds client outlets).** (session-settled: user-directed — chosen over reading client-declared outlets from approved guidelines now: leaner first ship; the ticket's fail-neutral default for undeclared clients already covers everyone.) Governs R8.
- KD4. **No rollout flag — live for every workspace at deploy.** (session-settled: user-directed — chosen over a workspace-gated rollout: widen-and-announce is the built-in safety net, and a switch risks the shipped-inert failure mode.) Governs SC1.
- KD5. **No time words in news posture defaults to a 7-day window.** (session-settled: user-directed — chosen over 30 days or no limit: news posture should mean news, and the widening ladder makes tightness cost a sentence rather than a failed request.) Governs R3.
- KD6. **Operator time words force news-mode research for that turn.** (session-settled: user-approved — chosen over letting the workspace's evergreen default or a model-supplied posture argument void the window: "latest" must work in every workspace, and posture must not be a window escape hatch.) Governs R13.
- KD7. **Malay/Arabic/Urdu/Tamil/Indonesian time words and the workspace timezone are in scope.** (session-settled: user-approved — chosen over English-only detection and server-clock day boundaries: the product's home markets are MY/GCC, and a UTC "today" is up to 8–12 hours wrong there.) Governs R14.
- KD8. **The tool's existing advisory fields are co-fixed through the output contracts.** (session-settled: user-approved — chosen over leaving six already-produced fields silently stripped: it is the exact trap the new recency block must avoid, in the same files.) Governs R15.

### Actors

- A1. **Operator** — the human whose raw message is the only trusted source of time intent.
- A2. **Agent (model)** — issues research calls; may widen the window, never narrow it; must relay window reports.
- A3. **Server pipeline** — owns the window computation, the date bound, the ranking, and the single citation cut.
- A4. **Search providers** — supply candidates under a date bound; never trusted for ordering.

### Requirements

**Time awareness**

- R1. The agent's system prompt states the current date, resolved in the workspace's timezone.
- R2. The research tool's guidance contains no year in its example topic; time bounds come from the recency window, never from the query string.

**The recency window**

- R3. The server computes a recency window once per turn from the operator's raw message — not from the tool argument, where time words have already been laundered away. Mapping: today / right now / breaking / this morning → 24 hours; latest / most recent / just announced → 48 hours; this week → 7 days; recent / recently / lately → 30 days; explicit phrases ("since August", "last 48 hours") → parsed; no time words → 7 days in news posture, no window in evergreen posture. Precedence: a parsed explicit phrase beats the word map; among word-map matches the widest window wins.
- R4. The model may widen the window, never narrow it: a model-supplied widen request takes effect only when larger than the server's window.
- R5. An empty window widens automatically inside the same tool call, one ladder step at a time; a step advances to the next rung strictly larger than the current effective window on the ladder 7 days → 30 days → 365 days → unbounded (a 48-hour window's first step is 7 days). The ladder is bounded by the caller's deadline and the byte budget; when it stops early it reports the best window reached, after one final unbounded search-only probe captures the newest candidate date. When even unbounded search yields no survivors, the failure message names the ladder outcome and the newest candidate date seen.
- R16. The Studio topic-search route derives its window from the typed topic text itself — time words bind exactly as in chat; with no time words it applies no window, preserving current behavior for undated topics.
- R6. Every live-web research path (primary provider and fallback) receives the window as a real date bound; soft prompt-level preferences are not a substitute.

**Search and ranking**

- R7. Surviving searched sources are ordered by one weighted score — recency + authority + depth — with weights supplied by research posture (news 0.6 / 0.3 / 0.1; evergreen 0 / 0.5 / 0.5) held as configuration, not call-site constants. Provider ordering is never trusted.
- R8. Authority scoring uses structural signals only: machine-readable publish date present; press-release wire; aggregator or roundup; primary or official source, including national domains. No outlet tier list of any kind.
- R9. Under a news-posture window, undated searched sources from the primary provider form a lower partition — every dated searched source outranks every undated one — and under a window of 48 hours or less, undated primary-provider sources are dropped. The rule never applies to operator-pasted sources, to evergreen research, or to fallback-provider results, whose window enforcement is the dated-outside-window post-filter (KTD3).
- R10. Each searched source's component scores and the provider's original order are persisted alongside the run's window record, so any citation's ranking can be audited and ENG-338 can run on real usage.
- R11. All filtering and ordering completes before the single citation cut; nothing re-filters, re-caps, or re-orders after it (the ENG-170 invariant, made citation-load-bearing by #601), and operator-pasted URLs keep their paste order and priority — only searched sources are ranked.

**What the model sees**

- R12. Every successful research result carries the window report — requested window, effective window, whether it widened, newest source date — not only widened runs, so the agent can answer "how far back did you look?" and size a widen request on a follow-up.
- R13. Operator time words in the raw message force news-mode research for that turn's calls; neither the workspace's evergreen default nor a model-supplied posture argument removes a window derived from the raw message.
- R14. The recency word mapping covers the platform's first-class content languages (per `src/lib/i18n/content-languages.ts`), and day boundaries plus the prompt date use the workspace's IANA timezone with a UTC fallback.
- R15. Every field a prompt rule names survives both output-contract layers: the new window report, each source's `published_date`, and the tool's existing advisory fields (`read_urls`, `unread_urls`, `thin_urls`, `unverified_reason`, `unverified_note`).

### Acceptance Examples

- AE1. **The pre-registered test.** **Covers R3, R5.** **Given** the prompt "write an article on the recent malaysia DAP convention" in the test workspace, **when** research runs, **then** cited sources are from the last 30 days, or the reply states nothing was published in that window and names the date of the newest thing found. Returning March 2025 silently is the failure.
- AE2. **Latest means 48 hours.** **Covers R3, R4, R5.** **Given** "the latest news on X" with no coverage in 48 hours, **then** the ladder widens and the operator is told the effective window and the newest source's age. A model request for a window narrower than the server's has no effect.
- AE3. **Undated searched sources.** **Covers R9.** **Given** a 24-hour window, an undated searched source is dropped; **given** a 30-day window, the same source ranks below every dated searched source regardless of its other scores.
- AE4. **Pasted URLs are untouched.** **Covers R9, R11.** **Given** the operator pastes source URLs and the search also returns results, **then** the pasted URLs keep paste order and priority, are never dropped for lacking a date, and only the searched half is re-ranked.
- AE5. **No time words.** **Covers R3.** **Given** a news-posture request with no time words, **then** a 7-day window applies (widening per R5 if empty); an evergreen request applies no window.
- AE6. **Search further back.** **Covers R4, R12.** **Given** the operator says "search further back" after a windowed result, **then** the agent issues a widened call and the second result's effective window exceeds the first's.
- AE7. **Evergreen workspace, news words.** **Covers R13.** **Given** a workspace whose approved posture is evergreen and an operator message saying "the latest X", **then** the research runs in news mode with a 48-hour window; a model-supplied `research_posture: evergreen` does not remove it.
- AE8. **Home-market time words.** **Covers R14.** **Given** an operator message using "terkini" (Malay for "latest"), **then** the 48-hour window applies exactly as for "latest"; **given** "today" typed at 08:00 in Kuala Lumpur, the 24-hour boundary is computed in the workspace's timezone, not UTC.
- AE9. **The Studio search box.** **Covers R16.** **Given** "latest Malaysia news" typed into the Studio topic search, **then** a 48-hour window applies with the same widening ladder; **given** "Malaysia palm oil industry history", no window applies and results match today's behavior.

### Success Criteria

- SC1. AE1 passes as a live run in the test workspace immediately after deploy (preview deployments cannot exercise agent chat).
- SC2. Every research run persists its window record and per-source component scores plus provider order — ENG-338 is runnable from persisted production data alone, with the provider's relevance order as its pre-registered baseline.

### Scope Boundaries

Deferred for later:

- **The ranking-validation study** — ENG-338. This build only guarantees its data (R10).
- **Client-declared outlets as an authority input** — ENG-339. V1 is structural-only (KD3).
- **Evergreen's measured score floor** — the ticket's D7; the value needs `general`-mode score-distribution measurement first; depth and authority weights carry evergreen quality until then.
- **Search-provider replacement (ENG-301)** — decoupled: the date bound is passed per-caller, so an adapter swap touches no recency logic.
- **Internal news-DB roles for the agent (ENG-336)** — separate ticket, same family.
- **Cross-turn window carry-over** — a follow-up turn with no time words gets the posture default; the operator restates tightness ("try again, today only"). Same same-turn boundary as ENG-334's rescue.
- **Operator-visible UI for widening** — the chat freshness chip stays as is; F2's outcome rides the agent's relayed prose. A UI counterpart is a later ticket.
- **`news.date` staleness on regeneration** — `news.date` is stamped at research time, not source-publish time, so a re-generated old row looks fresh; the persisted window record (R10) makes this diagnosable, fixing it is out of scope.

### Outstanding Questions

Deferred to implementation:

- Exact widen-token names for the enum and the per-language word lists (the i18n content-language list is the source; word lists are data, not architecture).
- Exact structural-signal heuristics (wire domain list, aggregator detection, national-domain set) and depth-curve normalization constants.

### How This Work Fits Together

<!-- ce-section: work-relationships -->
This plan owns the recency contract for live-web research. The surrounding work is the current understanding, not a committed roadmap:

- **Enables** ENG-338 (ranking-validation study) — runnable entirely from data U5 persists.
- **Enables** ENG-339 (client-outlet authority) — slots into R8's scoring as a third input.
- **Can proceed independently of** ENG-301 (provider swap); date-filter precision and date-sort support become evaluation criteria for any replacement.
- **Shares** the server-holds-the-truth pattern with the shipped ENG-334 fix: the model may not degrade a value the server already owns.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **The window is computed once at turn start, in `initialState()`, from `agent_tasks.input.message`, and carried as `TurnRecencyState` — the third persisted sibling of `TurnResearchState` and `TurnUrlState`.** `createTurnUrlState` (`src/lib/agent/agent-tools.ts:344-351`) is the only factory that already takes the raw message; mirror it. The state is declared in `persistedTurnStateSchema` (`src/lib/agent/durable/turn-state-store.ts:12-30`) as optional + nullable **in the same commit that first writes it**: save `.parse()` throws on an undeclared key (fails the research step in prod) and load `.safeParse()` falls back to a fresh state (silently wipes the turn). Field semantics differ per field and are doc-commented: the derived window is fixed at turn start; the effective window is monotonically widenable, never narrowable. One window per turn — a second research call in the same turn reuses it. The workspace timezone is resolved once at turn creation and stamped onto `agent_tasks.input` beside `message`, so `initialState()` stays synchronous and client-free and a schema-fallback re-derivation reads the same zone.
- KTD2. **The widen param is a stable-token enum (`widen_search: 'week' | 'month' | 'year' | 'all'`, mapping to the ladder's rungs: 7 / 30 / 365 days / unbounded), optional, no default — a pure schema widening, no version bump.** Every recorded call still validates (the ENG-334 `article_id` optional-ification argument, `src/lib/agent/tool-registrations.ts:69-121`); no repair hook exists or may be added (`repair-tool-input.ts` took prod down across the step-serialization boundary), so the schema itself must accept what the model sends — an enum cannot arrive as `"7"` the way a number can. Name deliberately distinct from `search_articles`' `recency_days`. The clamp is shared server arithmetic — `effectiveDays = max(serverWindowDays, widenTokenDays)` — in one function both producers call.
- KTD3. **The widening ladder runs inside one tool call: search-only re-runs, judge reuse, hard caps.** Model-driven retry-as-widen is forbidden by three existing facts: `checkRateLimit` counts calls (`agent-tools.ts:961`), every successful call persists a new `news` row and moves `TurnResearchState.articleId`, and the model has no retry signal. Each ladder step re-runs only the Tavily search with the widened `start_date`; already-verified URLs reuse their judge verdicts (dedupe on `finalUrl`). The stop rule is split: the byte budget (`MAX_BATCH_BYTES` and the `ByteBudget` type, exported from `src/lib/ai/verify-sources.ts` for this purpose) and the deadline gate only the verify half — search is cheap — and on a stop one final unbounded search-only probe captures the newest candidate date before the ladder reports the best window reached. The deadline is a required absolute parameter on `researchTopicToArticle`, set by each caller from its own route cap (agent chat: 300s route with a 180s tool timeout; Studio search: 120s), threaded into `verifySources` as `signal` plus a derived per-source timeout (both already accepted at `verify-sources.ts:761-763`). The Grok fallback fires as today (zero Tavily survivors / outage) but receives the effective window: concrete dates in its prompt replacing the soft "last 30 days" line, plus a post-filter on dated results outside the window; undated fallback results are exempt from R9's drop, and on a Tavily outage the fallback fires once at the current effective window with no ladder.
- KTD4. **Ranking reorders `searchedSurvivors` only, strictly before `selectCitedSurvivors(searched, pinned)` at `src/lib/ai/research-topic.ts:1021`.** Pinned pass through untouched (paste order, never displaced — R11 by construction). Nothing reorders, filters, or caps after the cut: #601 made array position load-bearing (writer `[n]` and reader `n.` both number by caller-array index), so a post-cut reorder reopens the exact divergence ENG-287 closed. Each searched survivor's provider-original index is recorded before reordering — that is ENG-338's frozen baseline frame.
- KTD5. **Score components derive from fields every `VerifiedSource` already carries; weights live in a named pure config module.** Recency: age of `candidate.published_date` inside the effective window. Authority: structural signals from `finalUrl || candidate.url` host/path. Depth: `excerpt.length` on a log curve against `EXCERPT_MAX_CHARS`, `MIN_EXCERPT_CHARS` as the thin boundary, `excerptVersion >= 2` as a validity guard (`src/lib/content/source-budget.ts`, `verify-sources.ts:248-254`). Weights: `Record<ResearchPosture, {recency, authority, depth}>` following the `claim-check-config.ts` named-config pattern and `source-budget.ts`'s derive-never-literal discipline, with a sum-equals-1 test.
- KTD6. **Scores and the window record persist to one new nullable jsonb column, `news.research_recency` — never into `news.sources`.** (session-settled: user-approved — chosen over embedding per-source keys in `news.sources`: the `normalizeSources` whitelist silently drops unknown fields on the copy hop, `message-store.ts`'s `z.strictObject` source schema throws on them, and `pipeline.ts:306/:488` stringify `news.sources` straight into generation prompts.) Shape: `{ window: {requested_days, effective_days, widened, newest_source_date, posture, forced_news}, sources: [{url, provider, provider_index, recency, authority, depth, total, undated}] }` — `provider` separates the primary and fallback populations for ENG-338. Advisory by construction: the column joins the structural gate-read guard (the `an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate` mechanism) so no gate may ever read it. Migration applied to prod before merge (the `20260812_news_research_posture.sql` precedent), verified by a PostgREST read round-trip rather than a catalog probe — `docs/solutions/conventions/a-catalog-probe-does-not-prove-postgrest-can-read-the-column.md` records the incident that precedent migration caused. Governs how R10 is met.
- KTD7. **The window report reaches the model through every layer that would otherwise delete it, always on success.** A pure `recencyWindowFields()` module (the `articleIdRescueFields` / `graphicQueuedHonestyFields` shape) is emitted by **both** producers — the inline executor (`agent-tools.ts:1040-1065`) and the durable path, where it is added to the `research` checkpoint schema as optional (`tool-operation-checkpoints.ts:87-97`, the `researchPosture.optional()` replay-compat precedent) and threaded through `persistArticle`'s input (`content.ts:179-187`, `:1227-1251`) — and declared in **both** contract layers (`TOOL_OUTPUT_SCHEMAS.research_topic` and `TOOL_SAFE_OUTPUT_CONTRACTS.research_topic`, `tool-output-contracts.ts:70-77`, `:478-484`). A widened run additionally writes an idempotent `research_recency_widened` audit event via `appendTaskEvent` (the `article-id-rescue.ts:187-221` pattern), whose metadata key is declared in the **base** `agentMessageMetadataSchema` (`message-store.ts:140-172`) because the event schema spreads it — declaring only the superset is the direction that took prod down. The exhausted-ladder case is a `no_survivors` failure whose arms carry no data (`finalizeAuthoredRefusal`), so its ladder summary rides the error prose, ENG-334-style.
- KTD8. **The prompt date is date-only, timezone-resolved, and clock-injectable.** It lands in `buildAgentSystemPrompt`'s identity block (`workspace-context.ts:130-190`). `buildSystemPromptFromDatabase` is a memoized durable step (`src/workflows/agent-turn.ts:394-401`), so the date freezes per turn; date-only keeps prompt-prefix caching stable within a day, and a turn resumed after midnight showing yesterday's date is accepted. The clock is a dependency (the `now: () => new Date()` seam at `src/workflows/agent-turn.ts:860`), never `new Date()` inside the builder. Timezone: `publishers.timezone`, IANA with UTC fallback, mirroring `src/lib/automation/scheduler.ts:11-27`.
- KTD9. **`published_date` and the five stripped advisory fields are declared in both contract layers in the same change.** `safeSource` currently deletes `published_date`, making the existing "describe it as recent only when source dates support that claim" prompt rule (`workspace-context.ts:175`) unsatisfiable; `read_urls` / `unread_urls` / `thin_urls` / `unverified_reason` / `unverified_note` are produced and prompt-referenced but stripped today. Inherits KD8's label; governs how R15 is met.
- KTD10. **News-mode forcing happens at window computation, and overrides the posture the search actually runs with.** Time words in the raw message set `forced_news` on `TurnRecencyState`; when set, the posture value passed into `researchTopicToArticle` / `findVerifiedResearchSources` is `current_news` for that turn's calls — the Tavily topic, score floor, and Grok prompt all key off that value (`research-topic.ts:447-467`), so overriding only the window-binding decision would leave AE7 searching the dateless `general` index. `resolveResearchPosture` (`content.ts:391-428`) stays unchanged as the input to the override; the inline executor's existing posture drift (it ignores the workspace-approved posture) becomes load-bearing, so both producers take the posture decision from the turn state, not from per-executor resolution. Inherits KD6's label; cites R13.

### High-Level Technical Design

The window's path from operator message to bounded, ranked, persisted research:

```mermaid
flowchart TB
  A[Operator raw message] --> B["initialState(): TurnRecencyState<br/>window + forced_news (KTD1)"]
  B --> C{Producer}
  C --> D[Inline executor<br/>agent-tools.ts]
  C --> E[Durable research op<br/>content.ts]
  D --> F["Shared clamp: max(server, widen token) (KTD2)"]
  E --> F
  F --> G["Tavily search with start_date (R6)"]
  G --> H{Survivors in window?}
  H -->|no, budget left| I[Widen one ladder step<br/>search-only, judge reuse]
  I --> G
  H -->|no, exhausted| J[Grok fallback with window<br/>prompt dates + post-filter]
  H -->|yes| K[Substantiation judge - unchanged]
  J --> K
  K --> L["Rank searched only: recency+authority+depth,<br/>undated partition (KTD4, KTD5)"]
  L --> M["selectCitedSurvivors(searched, pinned)<br/>the single cut - untouched"]
  M --> N["news insert + research_recency column (KTD6)"]
```

The window report's survival path back to the model — every box is a layer that deletes undeclared fields:

```mermaid
flowchart TB
  A["recencyWindowFields() - one pure module"] --> B[Inline executor result]
  A --> C["durable research checkpoint (.strict, optional field)"]
  C --> D["persistArticle result build (re-read + checkpoint)"]
  B --> E["TOOL_OUTPUT_SCHEMAS.research_topic (strips unknown)"]
  D --> E
  E --> F["TOOL_SAFE_OUTPUT_CONTRACTS.research_topic (projects + strict)"]
  F --> G["Model sees the field; prompt rule names it (workspace-context)"]
  A --> H["research_recency_widened audit event<br/>key declared in BASE agentMessageMetadataSchema"]
```

### Assumptions

- Tavily's `start_date` behaves as its API reference documents on the `news` topic (verified against provider docs in ENG-335 on 2026-08-17). The window never binds `general`-topic (evergreen) searches, so `general`-mode date-parameter behavior is not load-bearing.
- Prod migration access via the established Supabase pooler path; apply-before-merge is feasible as it was for `20260812_news_research_posture.sql`.

---

## Implementation Units

### U1. Recency window module (pure logic + weights config)

- **Goal:** One dependency-free module owns word detection, window mapping, precedence, timezone day boundaries, the ladder definition, and the clamp; a sibling config module owns the posture weight table.
- **Requirements:** R3, R4 (clamp arithmetic), R13 (detection sets `forced_news`), R14. Cites KTD1, KTD2, KTD5, KD5–KD7.
- **Dependencies:** none.
- **Files:** `src/lib/ai/recency-window.ts` (new), `src/lib/ai/research-ranking-config.ts` (new), `src/lib/ai/__tests__/recency-window.test.ts` (new), `src/lib/ai/__tests__/research-ranking-config.test.ts` (new).
- **Approach:**
  1. Word maps per language keyed off `src/lib/i18n/content-languages.ts`'s language set; the explicit-phrase parser floor ("since August", "last 48 hours"); precedence per R3.
  2. Day-boundary math takes an IANA timezone + injectable clock; UTC fallback mirrors `src/lib/automation/scheduler.ts:11-27`.
  3. Ladder steps and `effectiveDays = max(server, widenToken)` exported as functions of named constants — no literals in derivations (`source-budget.ts` discipline).
  4. Weight table as `Record<ResearchPosture, {recency, authority, depth}>` per KTD5.
- **Execution note:** Test-first — the mapping table, precedence, and timezone edges are the spec.
- **Patterns to follow:** `src/lib/content/source-budget.ts` (pure constants, derive-never-literal), `src/lib/content/claim-check-config.ts` (named config).
- **Test scenarios:**
  - Covers AE8. "terkini" → 48h; "آخر الأخبار" → 48h; "hari ini" → 24h (one scenario per supported language, table-driven).
  - Covers AE5. Empty message → news 7d / evergreen null; "recent" → 30d; "this week" → 7d; "breaking" → 24h.
  - Precedence: "recent developments since 2024" → parsed phrase wins; "today's take on the latest saga" → widest word-map match wins (48h).
  - Covers AE8. "today" at 2026-08-18T00:30 Asia/Kuala_Lumpur resolves the boundary in MYT, not UTC; missing/invalid timezone falls back to UTC.
  - Clamp: server 30d + widen 'week' → 30d; server 2d + widen 'month' → 30d; widen omitted → server window; sum of each posture's weights === 1.
  - Covers AE7 (detection half). Time words set `forced_news: true`; a message with none leaves it false.
- **Verification:** `npx vitest run src/lib/ai/__tests__/recency-window.test.ts src/lib/ai/__tests__/research-ranking-config.test.ts` green.

### U2. `TurnRecencyState` — the third persisted sibling

- **Goal:** The window computed in U1 is carried per turn exactly the way `TurnResearchState` and `TurnUrlState` are, surviving the durable save/load round-trip.
- **Requirements:** R3 (once per turn, raw message), R13. Cites KTD1, KTD10.
- **Dependencies:** U1.
- **Files:** `src/lib/agent/agent-tools.ts`, `src/lib/agent/durable/turn-state-store.ts`, `src/lib/agent/durable/task-store.ts`, `src/lib/agent/durable/__tests__/turn-state-store.test.ts`.
- **Approach:**
  1. Declare `TurnRecencyState` beside `TurnUrlState` (`agent-tools.ts:167-187`) with per-field semantics doc-commented (derived window fixed at turn start; effective window monotonic).
  2. Factory takes the raw message plus the resolved timezone, mirroring `createTurnUrlState` (`:344-351`).
  3. Add `recency?` to `AgentToolContext` (`:434-455`), to `persistedTurnStateSchema` as optional + nullable **in this same commit**, to `initialState()` (`turn-state-store.ts:41-46`), and to `agentToolContextFromTurnState` (`:96-110`).
  4. Stamp the resolved workspace timezone onto `agent_tasks.input` at turn creation (`src/lib/agent/durable/task-store.ts`), per KTD1 — `initialState()` reads it from the input and stays synchronous.
- **Patterns to follow:** the ENG-334 `articleId` addition (optional/nullable for rows persisted before the field; `turn-state-store.ts:22-28` warning).
- **Test scenarios:**
  - Round-trip: a state carrying a recency window survives `saveAgentTurnState` → `loadAgentTurnState` without falling back to fresh.
  - Backward compat: a row persisted before the field loads with `research.outcome` and `urls` intact (copy the AE7-style test at `turn-state-store.test.ts:60-77`); an input row with no stamped timezone falls back to UTC.
  - Two research calls in one turn read the same window object (single computation, by reference).
  - A schema-fallback re-parse (`safeParse` reject path) re-derives the identical window from the same stamped input — same message, same timezone.
- **Verification:** `npx vitest run src/lib/agent/durable/__tests__/turn-state-store.test.ts` green.

### U3. Date-bounded search + the widening ladder

- **Goal:** The research pipeline searches under the effective window, widens inside the call under hard budgets, and returns the window outcome; the fallback is windowed too.
- **Requirements:** R5, R6. Cites KTD3.
- **Dependencies:** U1.
- **Files:** `src/lib/ai/research-topic.ts`, `src/lib/ai/verify-sources.ts`, `src/lib/ai/search-prompts.ts`, `src/app/api/search/topic/route.ts`, `src/lib/ai/__tests__/research-provider-fallback.test.ts`, `__tests__/lib/ai/research-topic.test.ts`.
- **Approach:**
  1. `tavilySearch` gains an opt-in `start_date` via conditional spread — the brand-research `searchWeb` request stays byte-identical (`research-topic.ts:250-271` doc rule).
  2. `findVerifiedResearchSources` takes the window and an absolute deadline as required parameters (the posture-required precedent at `:406-408`); export `MAX_BATCH_BYTES` and the `ByteBudget` type from `verify-sources.ts` so the ladder can read remaining budget.
  3. Ladder per KTD3: search-only re-runs, judge-verdict reuse by `finalUrl`, deadline + byte-budget caps gating the verify half only, final unbounded search-only probe on a stop, best-window-on-stop; outcome object `{requestedDays, effectiveDays, widened, newestSourceDate}` returned to the caller.
  4. Grok fallback: `topicResearchSystemPrompt` gains concrete window dates replacing the soft "last 30 days" line when a window binds; dated results outside the window are filtered; undated fallback results are kept per R9's exemption; on a Tavily outage the fallback fires once at the current effective window.
  5. The Studio route (`src/app/api/search/topic/route.ts`) derives its window from its `topic` string via the U1 word-map — time words only, no default (R16) — and passes its own 120-second deadline.
- **Patterns to follow:** dependency-injection test style of `research-provider-fallback.test.ts:50-54`; fetch-level Tavily mocks at `research-topic.test.ts:1501-1570`.
- **Test scenarios:**
  - `start_date` present in the Tavily body when a window binds; absent when none (evergreen); `searchWeb`'s body byte-identical to before.
  - Covers AE2 / F2. Zero in-window survivors → ladder widens 48h→7d→30d and the outcome reports `widened: true` with the newest date.
  - Judge reuse: a URL verified at step 1 is not re-verified at step 2.
  - Budget stop: an exhausted byte budget or elapsed deadline stops verification, the final unbounded search-only probe still runs, and the outcome reports the best window reached plus the newest candidate date — not a 504.
  - Deadline threading: each of the three callers passes its own route cap, and a deadline already elapsed at a step boundary prevents that step's verification from starting.
  - Fallback: Grok fires only after Tavily's windowed path yields zero survivors; its prompt carries the concrete dates; a dated Grok result outside the window is filtered; an undated Grok result survives (R9 exemption); on a Tavily outage the fallback fires once with no ladder.
  - Covers AE9. The Studio route with "latest X" in its topic applies a 48-hour window; with no time words it searches unwindowed.
  - Covers R5's terminal case. Unbounded and still empty → `no_survivors` error text names the ladder outcome and newest candidate date.
- **Verification:** `npx vitest run __tests__/lib/ai/research-topic.test.ts src/lib/ai/__tests__/research-provider-fallback.test.ts` green.

### U4. Weighted ranking before the single cut

- **Goal:** Searched survivors are ordered by the posture-weighted score with the undated partition, strictly before `selectCitedSurvivors`; provider order is captured for the study.
- **Requirements:** R7, R8, R9, R11. Cites KTD4, KTD5.
- **Dependencies:** U1, U3.
- **Files:** `src/lib/ai/research-ranking.ts` (new), `src/lib/ai/__tests__/research-ranking.test.ts` (new), `src/lib/ai/research-topic.ts`, `src/lib/ai/__tests__/pinned-source-budget.test.ts`.
- **Approach:**
  1. Score each `VerifiedSource` from fields it already carries (KTD5); record `provider_index` before reordering.
  2. Partition: dated block ordered by score, then undated block ordered by score; drop undated when the effective window ≤ 48h — searched array only, news-window only, primary-provider only (R9).
  3. Reorder `searchedSurvivors` at its build site (`research-topic.ts:1003`) and pass the reordered array to `selectCitedSurvivors(:1021)`; `pinned` and everything after the cut untouched.
- **Patterns to follow:** `src/lib/content/source-budget.ts` and `src/lib/content/claim-check-config.ts` for the config module. The ranking itself stands alone as a pure module because ENG-338's study harness must import the exact production scoring rather than a copy (`docs/solutions/conventions/a-harness-that-mirrors-production-inherits-the-bug-it-measures.md`), and so its unit tests run without the research pipeline's heavy mocks.
- **Test scenarios:**
  - Covers AE3. Undated dropped at 24h; ranked-last at 30d despite a higher authority score.
  - Covers AE4. Pinned array reaches `selectCitedSurvivors` unreordered and undropped; `pinned-source-budget.test.ts`'s byte-identity property still passes.
  - Posture weights: identical survivor set orders differently under news vs evergreen weights; evergreen applies no undated partition.
  - A press-release-wire host scores lower authority than a `.gov.my` host with equal recency and depth.
  - Provider order captured: each ranked source carries its original index.
  - Determinism: equal-score ties keep provider order (stable sort) so reruns are reproducible.
- **Verification:** `npx vitest run src/lib/ai/__tests__/research-ranking.test.ts src/lib/ai/__tests__/pinned-source-budget.test.ts` green.

### U5. Persist the audit record — migration + write

- **Goal:** Every research run writes its window record and per-source component scores to `news.research_recency`, readable by ENG-338 and by no gate.
- **Requirements:** R10. Cites KTD6, KD2.
- **Dependencies:** U3, U4.
- **Files:** `supabase/migrations/20260818_news_research_recency.sql` (new), `src/lib/ai/research-topic.ts` (insert at `:1131-1150`), `src/types/database.ts` (regenerated), the structural gate-read guard test file the advisory-flag mechanism lives in (extend its named list), `__tests__/lib/ai/research-topic.test.ts`.
- **Approach:**
  1. One nullable jsonb column; migration hand-applied to prod **before** merge (the `20260812_news_research_posture.sql` precedent — `migrations-fresh-replay` proves validity, never application).
  2. Write the KTD6 shape in the same insert that writes `news.sources`; `news.sources` itself is untouched.
  3. Extend the gate-read guard so the column can never join a gate's read set.
- **Test scenarios:**
  - The insert carries `research_recency` with window + per-source scores + `provider_index` for a windowed run, and `window.forced_news` when KD6 fired.
  - `news.sources` byte-identical to pre-change output for the same inputs (no score leakage into prompts or `normalizeSources`).
  - The gate-read guard fails if a gate file references `research_recency`.
  - Test expectation for the migration file itself: none — validated by `migrations-fresh-replay`; prod application is a Definition of Done item.
- **Verification:** migration applied to prod (probe the column before merge); `npx vitest run __tests__/lib/ai/research-topic.test.ts` green.

### U6. The window report reaches the model — all layers, plus the advisory co-fix

- **Goal:** The always-present recency block, `published_date`, and the five stripped advisory fields survive to the model on both producers; widened runs leave an audit event.
- **Requirements:** R12, R15, R5 (failure prose). Cites KTD7, KTD9, KD8.
- **Dependencies:** U2, U3.
- **Files:** `src/lib/agent/recency-window-fields.ts` (new), `src/lib/agent/agent-tools.ts`, `src/lib/agent/effects/handlers/content.ts`, `src/lib/agent/tool-operation-checkpoints.ts`, `src/lib/agent/tool-output-contracts.ts`, `src/lib/agent/durable/message-store.ts`, `src/lib/agent/__tests__/tool-registry.test.ts`, `src/lib/agent/durable/__tests__/step-metadata-contract.test.ts`, `src/lib/agent/effects/handlers/__tests__/content.test.ts`.
- **Approach:**
  1. `recencyWindowFields()` pure module (the `articleIdRescueFields` shape: frozen object + agent-directed `note` + operator-facing one-liner helper).
  2. Durable path: optional field on the `research` checkpoint schema (replay-compat precedent `researchPosture.optional()`, test at `tool-registry.test.ts:625`); thread through `persistArticle`'s input type and result build.
  3. Inline path: emit from `executeResearchTopic`.
  4. Declare in `TOOL_OUTPUT_SCHEMAS.research_topic` **and** `TOOL_SAFE_OUTPUT_CONTRACTS.research_topic`; add `published_date` to `safeSource`; declare `read_urls`, `unread_urls`, `thin_urls`, `unverified_reason`, `unverified_note` in both layers (KD8).
  5. Audit: idempotent `research_recency_widened` `appendTaskEvent` on widened runs, key declared in the **base** `agentMessageMetadataSchema`.
  6. Exhausted-ladder failure prose per U3's terminal case (failure arms carry no data).
- **Patterns to follow:** `src/lib/agent/article-id-rescue.ts` (fields module `:111-140`, audit `:166-221`), `graphic-queued-honesty.ts`.
- **Test scenarios:**
  - Cross-layer round-trip: a widened result rendered through `renderSafeResult` still carries the recency block, `published_date`, and the five advisory fields (the `tool-registry.test.ts:527-557` shape); update `SAFE_SUCCESS_DATA` and the 22-tool exhaustive suites.
  - Durable-vs-inline parity: the same window outcome yields the same model-visible block on both producers.
  - Replay compat: a pre-field `research` checkpoint row still parses (the `:625` pattern).
  - Step-metadata contract: the widened-event key parses in both metadata schemas; an undeclared sibling key still throws.
  - Audit idempotency: two emissions for one `toolCallId` write one event; audit failure never fails the research result (best-effort `.catch`).
- **Verification:** `npx vitest run src/lib/agent/__tests__/tool-registry.test.ts src/lib/agent/durable/__tests__/step-metadata-contract.test.ts src/lib/agent/effects/handlers/__tests__/content.test.ts` green.

### U7. Widen param, shared clamp, and posture forcing in both producers

- **Goal:** The model can widen (never narrow) via the new tool param; both producers derive window-and-posture from the turn state through one clamp; time words force news mode.
- **Requirements:** R4, R13, R2 (the year-free example rides this schema edit). Cites KTD2, KTD10, KD6.
- **Dependencies:** U1, U2, U3.
- **Files:** `src/lib/agent/tool-registrations.ts`, `src/lib/agent/agent-tools.ts`, `src/lib/agent/effects/handlers/content.ts`, `src/lib/agent/__tests__/research-outcome-state.test.ts`, `src/lib/agent/effects/handlers/__tests__/content-research-identity.test.ts`.
- **Approach:**
  1. Add `widen_search` enum, optional, no default, to `research_topic`'s input schema (`tool-registrations.ts:146-158`); rewrite the `topic` description's example without a year.
  2. Both producers: read `TurnRecencyState`, apply the shared clamp, pass the effective window into `researchTopicToArticle` / the durable `research` operation; `forced_news` overrides the posture used for window binding (KTD10) — workspace-approved posture resolution itself is unchanged.
  3. Write the effective window back to the turn state (monotonic — never narrower than what is recorded).
- **Test scenarios:**
  - Covers AE6. `widen_search: 'month'` under a 48h server window → 30d effective; `widen_search: 'week'` under a 30d window → 30d (no narrowing).
  - Covers AE7. Raw message "the latest X" + model arg `research_posture: 'evergreen'` → window binds, the effective posture is news, and the Tavily request body carries `topic: 'news'`; no time words + evergreen workspace → no window, `topic: 'general'`.
  - Schema: every previously valid `research_topic` call still validates (no param, unknown-token rejection message readable); tool description contains no four-digit year.
  - Both producers produce the same effective window for the same state + args (parity assertion in each path's suite).
- **Verification:** `npx vitest run src/lib/agent/__tests__/research-outcome-state.test.ts src/lib/agent/effects/handlers/__tests__/content-research-identity.test.ts src/lib/agent/__tests__/tool-registry.test.ts` green.

### U8. Prompts — the date line and the teaching rules

- **Goal:** The system prompt states the date and teaches the widen param and the relay obligation; every prompt-named field is one the contracts actually deliver.
- **Requirements:** R1, R12 (relay rule), R14 (timezone date). Cites KTD8.
- **Dependencies:** U6, U7.
- **Files:** `src/lib/agent/workspace-context.ts`, `src/lib/agent/workspace-context.article-honesty.test.ts` (pattern to extend; add `workspace-context.recency.test.ts` if cleaner).
- **Approach:**
  1. Date line in the identity block, built from an injected clock + the workspace timezone (KTD8).
  2. One prompt bullet naming the recency block by backtick (the `articleIdRescue` rule shape at `:166`): relay the effective window and newest date whenever `widened` is true; use `widen_search` when the operator asks to look further back.
  3. Align the existing `:175` recency-honesty rule with the now-visible `published_date`.
- **Test scenarios:**
  - Prompt contains the injected date rendered in the workspace timezone; changing the injected clock changes the line (no real `new Date()` in the builder).
  - Prompt-teaches-only-real-fields: every backticked field the research rules name is declared in `TOOL_SAFE_OUTPUT_CONTRACTS.research_topic` (guards the KD8 class of drift structurally).
  - Existing prompt suites (`article-honesty`, `learning-isolation`, visual-identity, video-steer, lens-threading) stay green.
- **Verification:** `npx vitest run src/lib/agent/workspace-context.article-honesty.test.ts` (plus the new file) green.

---

## Verification Contract

| Gate | Command / action | Proves |
|---|---|---|
| Unit + contract suites | `npx vitest run <files named per unit>` | Each unit's scenarios, including the cross-layer and parity tests |
| Full local suite | `npm run test:run` | No regression across the 22-tool contract suites, repo-scan guards, and prompt suites (the merge gate — run locally) |
| Migration applied | PostgREST read round-trip on prod before merge: a REST select naming `news_id,research_recency` on `news` returns HTTP 200 | KTD6's apply-before-merge ordering — a catalog probe proves the DDL ran, never that the app can read the column (KTD6's cited learning) |
| Live pre-registered test (SC1) | After deploy: "write an article on the recent malaysia DAP convention" in the `andre-trungphan` workspace | AE1 end-to-end on the durable production path — the path unit tests cannot fully exercise; previews cannot run agent chat |
| Study readiness (SC2) | Inspect one prod `news.research_recency` row post-deploy | ENG-338's data contract exists in reality, not just in tests |

Repo-scan guard note: new files under `src/` are walked by the R29 copy scan, the requirements-flag scan, and the slop-seam import graph — new modules here match none of their patterns, but a red on those suites after adding files means the guard, not the feature.

---

## Definition of Done

- All eight units merged with their test scenarios green in a full local `npm run test:run`.
- `news.research_recency` migration applied to prod **before** the code merge; post-deploy row inspection confirms window + scores + provider order (SC2).
- Live AE1 run passes in the test workspace (SC1); the result of that run is recorded on ENG-335 before the ticket moves to Done.
- ENG-338 unblocked: its baseline data is flowing; ENG-339 remains blocked only on prioritization.
- No abandoned-attempt code in the diff; the tool description carries no year; no gate reads `research_recency` (guard green).
