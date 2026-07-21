---
title: Backlog Hardening Sprint (5 issues, 2 PRs) - Plan
type: feat
date: 2026-07-20
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-plan-bootstrap
execution: code
---

# Backlog Hardening Sprint (5 issues, 2 PRs) - Plan

Close five open GitHub issues (#349, #398, #364, #348, #360) in one sprint across **two independent PRs**, split by area. #316 (durable runtime) is explicitly deferred and out of scope.

---

## Goal Capsule

**Objective:** Ship the remaining non-urgent backlog as two parallelizable PRs — PR 1 "Agent & backend correctness" (#349, #398, #364) and PR 2 "Workspace live feed & chat" (#348, #360) — each merged to `main` with its migration applied and verified on prod.

**Authority hierarchy:** Operator decisions locked this session (below) override defaults. User instruction > this plan > repo conventions > implementer discretion on details the plan leaves open.

**Locked operator decisions (2026-07-20):**
- PR split **by area**, not by risk.
- #349: **light** robust library search + the lens-version bug fix. **Not** full semantic search.
- #348: **per-workspace live feed only.** The staff cross-workspace / Mission Control live view is deferred (needs an RLS policy change).
- #360: **include** the resumable mid-stream retry alongside the 3 quick wins — scoped to **Tier 1 server-side prefill-continuation** (see U9/U10). Surviving a browser reload (Tier 2) is out of scope.
- #398: escalate to the paid Gemini Omni backup **only at true terminal failure** (retry the cheap same-model first for transient codes), always before any refund.

**Stop conditions:** Both PRs pass `vitest` + `next build`; both migrations applied to prod and verified; live smoke on the feed-realtime and chat paths. The resumable-retry unit (U10) may be **split out to a follow-up PR** if the U9 spike shows prefill-continuation is unreliable — this must not block the rest of PR 2 (feed + 3 chat polish items), which is why PR 2 is sequenced small-items-first.

**Execution profile:** Two PRs, no cross-dependency, safe to build in parallel. Within PR 2, land U5–U8 first (all shippable on their own), then U9→U10 last.

**Tail ownership:** Two operator-applied migrations are hard dependencies — U4 (`story_*`, hand-run by Ken in the Supabase SQL Editor) and U5 (a realtime-publication migration, operator-applied). Neither PR is "done" until its migration is applied to prod and probed.

---

## Product Contract

### Summary

Five issues remain open after the transformation work; all are non-blocking hardening, correctness, and polish. This sprint clears them in two area-scoped PRs so review stays coherent and the one architectural item (resumable chat retry) is isolated at the end of PR 2 where it can be descoped without stranding the rest.

### Problem Frame

The backlog's big rocks (P0 security, agent-native video, wizard retirement) are done. What is left is a long tail of small correctness gaps and UX rough edges that individually never justified a sprint. Batching them into two PRs is the efficient way to retire the list. One item (#360's resumable retry) is deceptively large — it is an architectural change to the chat streaming transport — so scope and sequencing must protect the cheap wins from it.

### Requirements

**PR 1 — Agent & backend correctness**

R1. (#349b) The agent's system prompt must read a deterministic, correct lens version — the definitive-current version for client/master workspaces (matching what the generation pipeline selects), and the newest current version for personal (`qa`/`sample`) workspaces. Today `loadBrandIdentity` applies no version filter and `firstOrSelf` picks arbitrarily, so the prompt and the render can diverge. (The strict same-version *parity* claim is scoped to client/master workspaces — `orchestrator.prepareRun` throws rather than selecting a version for a personal workspace with no definitive lens, so there is no counterpart to be in parity with there.)

R2. (#349a) The agent's `search_articles` tool must match on more than a raw substring of the title, without changing the corpus or losing the existing privacy filter.

R3. (#398) A video that submits successfully but fails at **poll time** must escalate to the Gemini Omni backup when it is a moderation/terminal failure and already past stage 0 — reaching Omni only at true terminal, and always before any refund.

R4. (#364) `story_shots.motion_board_status` must be covered by the `story_studio_block_client_writes` guard, closing a client-forgeable write on the CAS claim that prevents double-charging.

**PR 2 — Workspace live feed & chat**

R5. (#348) Content whose run the viewer owns (`run.publisher_id = auth.uid()` — the viewer's own chat/automation output in a workspace) must appear in the feed **live**, without a manual refresh. The cross-staff case (a co-viewer seeing a *colleague's* automation content live) is out of scope — it needs the deferred Option B RLS change — and must not be implied by R5.

R6. (#360.1) Source citation chips must show a freshness date ("· 2h ago"). Note: the `research_topic` path does **not** carry a date today (its prompt schema omits `published_date` and Tavily runs `topic:'general'`), so delivering R6 requires adding the field to the research prompt schema and a Tavily topic decision — it is not pure UI threading. See U6 and the Risks note; this is the sprint's weakest "quick win" and a drop candidate.

R7. (#360.2) The end-of-turn reconcile must merge messages by DB id, not swap the whole list — preserving client-only notes and removing the flicker.

R8. (#360.3) The "Thinking…" indicator must clear itself once tokens start streaming.

R9. (#360.4) A chat answer whose upstream stream breaks **after** tokens are on screen must recover and continue the same answer, rather than being lost. Scope: server-side prefill-continuation for text turns (Tier 1).

### Scope Boundaries

**In scope:** the five issues above, their targeted tests, and the two migrations.

**Deferred to Follow-Up Work:**
- **Staff cross-workspace live feed** (#348 Option B) — the Mission Control cross-client view updating live. Requires a workspace-membership arm on the `content_outputs` SELECT RLS policy (browser realtime runs as `authenticated` and cannot use service-role). Security-reviewed change; log as a follow-up.
- **Tier 2 durable resumable retry** (#360.4) — surviving a browser reload / lost connection mid-answer. Needs durable partial-turn persistence + a client reconnect protocol (EventSource `Last-Event-ID`) + idempotent writes. Explicit non-goal this sprint.
- **Semantic article search** (#349a) — meaning-based retrieval over `feed_articles.embedding`. Rejected: the embedded corpus is a separate staff feed that can't feed `generate_full_pipeline`, and the agent already prefers `research_topic` (live web).

**Out of scope:** #316 (durable runtime). Any change to the wizard/Figma paths (already retired).

### Sources

Investigation this session (repo-relative anchors):
- Lens filter: `src/lib/brand/brand-identity.ts` (`loadBrandIdentity`), `src/lib/automation/orchestrator.ts` (the correct `is_current`+`is_definitive` filter to mirror), `src/lib/supabase/utils.ts` (`firstOrSelf`).
- Search: `src/lib/agent/agent-tools.ts` (`executeSearchArticles`), `search_news` RPC (in baseline), `src/lib/agent/tool-definitions.ts`.
- Moderation fallback: `src/lib/ai/moderation-fallback.ts` (`attemptModerationFallback`), `src/app/api/cron/poll-dashscope/route.ts`, `src/lib/ai/reconcile-generation-failure.ts`, `supabase/migrations/20260719_ai_video_moderation_fallback.sql`.
- Story guard: `supabase/migrations/20260716_extend_story_block_client_writes_camera_move.sql`, `src/lib/story-studio/generate-shot-motion-board.ts`, `__tests__/integration/rls-smoke.test.ts`, `__tests__/integration/db.ts` (`asRole`).
- Feed realtime: `src/components/workspace/WorkspaceProvider.tsx`, `src/components/workspace/ContentFeed.tsx`, `src/components/credits/CreditBalanceProvider.tsx`, `supabase/migrations-archive/20260422_enable_credits_realtime.sql`, `src/app/api/content-feed/route.ts`, `src/lib/automation/pipeline.ts`.
- Chat: `src/lib/ai/research-topic.ts`, `src/components/workspace/ChatMessage.tsx`, `src/components/workspace/ChatPanel.tsx`, `src/lib/agent/agent-loop.ts`, `src/components/ai-videos/utils.ts` (`timeAgo`), `__tests__/lib/agent/stream-assistant-turn.test.ts`.

---

## Planning Contract

### Key Technical Decisions

**KTD1 — Deterministic lens pick, not a static filter.** `is_current` is scoped per `(lens_id, lens_type)`, so one `lens_id` can carry up to three `is_current = true` rows (`qa`/`sample`/`master`) — a pure `is_current` filter is **non-unique**, and `firstOrSelf` would still pick arbitrarily. So select `is_current`, `is_definitive`, **and** `version_number`, filter `is_current = true`, then pick deterministically in JS: prefer the `is_definitive = true` row, else the max `version_number`. Do not rely on `firstOrSelf` for the choice. `is_definitive` only ever exists for master lenses, so this naturally yields the definitive version for client workspaces and the newest current version for personal (`qa`/`sample`) workspaces without a blind `is_definitive = true` that would return no lens. A dedicated lens query (mirroring `orchestrator.ts`) is likely cleaner than a two-level nested embed filter. (R1)

**KTD2 — Light search = tokenize over title + summary, preserving the privacy filter.** Rather than switch to the `search_news` RPC (which hardcodes `source_type = 'editorial'` and would drop the existing `publisher_id` own-articles branch), tokenize the keywords and build an `.or()` across `title` and `summary` while keeping the current `source_type/publisher_id` filter. Improves recall, changes no corpus, loses no capability. (R2)

**KTD3 — Poll-time escalation is gated on true-terminal AND on a code Omni can plausibly clear, and runs before the refund.** In the poll-dashscope failed/cancelled branch, while the row is still `processing`: escalate via `attemptModerationFallback` only when `fallback_stage >= 1`, the failure is non-transient or gen-retries are exhausted (reuse `RETRYABLE_GEN_CODES` / `MAX_GEN_RETRIES` from `reconcile-generation-failure.ts` — **these are currently module-private, so export them or a small `isTransientGenCode()` helper first**), **and the code is not a hard moderation/copyright block** (`DataInspectionFailed`, `IPInfringementSuspect`). Gemini Omni is a *stricter* moderator, so escalating those wastes a ~$1 paid call and only delays an owed refund — refund them immediately instead. On escalation, count it as still-running and return **before** `reconcileGenerationFailure` fires — the helper never touches `credit_cost`, so the single original charge persists (same-cost model, no double-charge). Both writes are CAS-guarded. The escalated stage-2 `google`/`pending` row is rendered by the existing `submitGoogleFallbackJobs` leg of the `ai-video-queue` cron (no new drainer). (R3)

**KTD4 — New migration file for the guard; never edit the applied one; and fix the one user-client writer FIRST.** `story_studio_block_client_writes` is extended by writing a **new** migration that `CREATE OR REPLACE`s the whole function (a superset of the 20260716 body) adding one `motion_board_status` clause, keeping it **BEFORE UPDATE only** and re-asserting the `REVOKE … / GRANT TO service_role` footer. Editing the already-applied 20260716 file is a silent no-op (prod keeps the gap; fresh-replay self-skips). Hand-run by Ken (story_* convention). **Load-bearing caveat:** the shot-edit route (`src/app/api/story-studio/shots/[id]/route.ts`) writes `motion_board_status = 'none'` through the **user's RLS client** (line 101, on a board reset), so shipping the guard without moving that write to the route's existing `serviceClient` block would 42501 → 500 every prompt edit on a shot with a generated board. The guard and the route change must land together. (R4)

**KTD5 — Feed realtime is INSERT-only, filtered by `client_workspace_id`, delivered under the viewer's RLS.** The subscription listens for `INSERT` on `content_outputs` filtered `client_workspace_id=eq.<id>` and bumps the existing `feedRefreshKey`. INSERT-only avoids the `video_progress` heartbeat UPDATE firehose and re-shipping the large `content` jsonb. **Delivery boundary (not parity):** browser realtime runs as `authenticated`, so Supabase evaluates the `content_outputs_select_own` policy (`run_id IN (SELECT runs.id WHERE runs.publisher_id = auth.uid())`) per event — it delivers only rows whose run the **viewer personally owns**. `/api/content-feed` authorizes differently: `resolveWorkspaceActor` (`created_by OR is_staff`) over a **service-role** client, so it returns a *superset* (a staffer sees a colleague's rows). Realtime therefore delivers a strict **subset** — no leak (the RLS subquery fails closed even against a forged filter), but **it will not deliver a colleague's automation content live** to a co-viewer. That cross-staff case is the deferred Option B. Two verification caveats: (1) `content_outputs`'s policy is a cross-table **subquery**, unlike the `credits` precedent's direct-column compare — Realtime's per-event evaluation of a subquery policy is heavier and less-exercised, so the credits mirror is not proof of delivery; **live smoke is the acceptance gate.** (2) If delivery fails under the subquery policy, U5 silently no-ops with no automated backstop (a NOTIFY-trigger or lightweight poll fallback is unscoped). (R5)

**KTD6 — Resumable retry = server-side prefill-continuation, text turns only, with a seam guard.** On a qualifying error **after** emission, `streamAssistantTurn` captures the server-accumulated partial content and issues a continuation request with the partial as a prefilled assistant message (`{role:'assistant', content: partial}`), then keeps emitting `text_delta`. The client is unchanged — it sees one continuous stream. Three things the naive framing misses, all in scope:
- **`streamTurnOnce` must expose partial state on the throw path.** Today it accumulates content in a local and tool-call deltas in an internal Map and, on a mid-stream throw, returns nothing. It must attach `{ partialContent, sawToolCallDelta }` to the thrown error (or a shared ref) so the wrapper can (a) build the prefill and (b) take the restart branch when a tool call was mid-stream. The `onTextDelta` shim alone can reconstruct text but has **no** visibility into tool-call-in-flight.
- **The trigger must be broader than `isRetryableStreamError` (status-only 429/502/503).** The two realistic "stream broke after tokens" manifestations fall outside it: a mid-stream connection reset throws a **no-`status`** network error (today → thrown), and a truncated stream ends `done=true` with an unterminated turn (today → returns the partial as a *complete* turn, no continuation). Both are continuation-eligible. U9 must first characterize which break mode #360 actually reported.
- **Seam correctness cannot rest on the spike alone.** The live path runs at **temperature 0.7** — seam behavior is stochastic, so a 2-3 sample "go" is not a bound on the production dup/drop rate. And the failure is worse than status quo: today a post-emission break is an honest, visible partial-turn *failure*; a bad splice is presented as a *normal complete answer*. So U10 must ship a **runtime seam guard** — overlap-dedupe the boundary and/or a visible "answer continued" marker — not just trust U9's point estimate. (R9)

### High-Level Technical Design — resumable mid-stream retry (U9/U10)

The only unit whose control flow isn't obvious from prose. Today the retry wrapper gives up the moment a token is emitted, because a naive re-request replays the whole reply. The change adds a continuation path:

```mermaid
flowchart TD
    A[streamTurnOnce begins] --> B{token emitted yet?}
    B -->|no error| Z[return full assembled turn]
    B -->|error, nothing emitted| C[existing pre-token retry<br/>429/502/503 x3]
    C --> A
    B -->|error, AFTER emission| D{retryable transport error?<br/>text turn, no tool-call in flight?}
    D -->|no| E[throw — persist partial-turn failure<br/>unchanged behavior]
    D -->|yes| F[capture server-accumulated partial text]
    F --> G[re-request with partial as<br/>prefilled assistant message:<br/>role:assistant, content: partial]
    G --> H[continue emitting text_delta<br/>from the continuation]
    H --> I{continuation completes?}
    I -->|yes| J[splice partial + continuation<br/>dedupe seam, persist full turn]
    I -->|error again| E
    J --> Z
```

Seam handling: Claude prefill continues *from* the assistant content, so `partial + continuation` normally concatenates cleanly; U9 confirms whether any boundary dedupe is needed. A mid-tool-call interruption takes the `D → no` branch (restart is safe — tools haven't executed).

### #398 escalation decision (KTD3, tabular)

| Poll-time failure | `fallback_stage` | Action |
|---|---|---|
| Transient code (in `RETRYABLE_GEN_CODES`), retries remaining | any | Existing same-model gen-retry (cheap) — no escalation |
| Hard moderation/copyright code (`DataInspectionFailed`, `IPInfringementSuspect`) | any | `reconcileGenerationFailure` (fail + refund now) — Omni is stricter, escalation is hopeless |
| Other non-transient / retries exhausted | `>= 1` | `attemptModerationFallback` → Omni; count still-running; **skip refund** |
| Other non-transient / retries exhausted | `0` | `reconcileGenerationFailure` (fail + refund) — helper self-gates stage 0 on face-block anyway |

### Assumptions

- Scope was confirmed with the operator this session via four decisions (above); no further product-scope confirmation is pending.
- `fallback_stage` (from `20260719_ai_video_moderation_fallback.sql`) is live in prod (additive, defaulted; forward-safe if not).
- `content_outputs.client_workspace_id` is populated by the automation pipeline; NULL rows simply won't match the realtime filter (acceptable).
- Tavily returns `published_date` reliably only for `topic:'news'`; under the current `topic:'general'` the date may be sparse — the chip renders only when a date is present (R6 degrades gracefully).

### Sequencing

PR 1 units are independent of PR 2. Within PR 1, U1–U4 are independent (any order). Within PR 2: U5, U6, U7, U8 first (each shippable), then U9 (spike) → U10 (implement). If U9 is negative, ship PR 2 without U10 and move #360.4 to a follow-up.

---

## Implementation Units

| U-ID | Title | Key files | Depends on |
|---|---|---|---|
| U1 | Lens-version filter (#349b) | `src/lib/brand/brand-identity.ts`, `src/lib/supabase/utils.ts` | — |
| U2 | Light article search (#349a) | `src/lib/agent/agent-tools.ts` | — |
| U3 | Poll-time moderation escalation (#398) | `src/app/api/cron/poll-dashscope/route.ts`, `src/lib/ai/reconcile-generation-failure.ts` (export consts) | — |
| U4 | Story guard: `motion_board_status` (#364) | new migration, **`src/app/api/story-studio/shots/[id]/route.ts`** (move user-client write), `__tests__/integration/rls-smoke.test.ts` | — |
| U5 | Feed realtime, per-workspace (#348) | new migration, `src/components/workspace/WorkspaceProvider.tsx` | — |
| U6 | Citation freshness dates (#360.1) — **drop candidate** | `src/lib/ai/search-prompts.ts`, `src/lib/ai/research-topic.ts`, `src/components/workspace/ChatMessage.tsx` | — |
| U7 | Reconcile merge-by-DB-id (#360.2) | `src/components/workspace/ChatPanel.tsx` | — |
| U8 | "Thinking…" auto-clear (#360.3) | `src/components/workspace/ChatPanel.tsx` | — |
| U9 | Prefill-continuation spike (#360.4) | throwaway script / finding | — |
| U10 | Resumable mid-stream retry (#360.4) | `src/lib/agent/agent-loop.ts`, `__tests__/lib/agent/stream-assistant-turn.test.ts` | U9 |

### U1. Lens-version filter so the prompt matches the render

**Goal:** The agent reads a deterministic, correct lens version — definitive-current for client/master, newest-current for personal — not an arbitrary one. (R1)

**Files:** `src/lib/brand/brand-identity.ts` (the `loadBrandIdentity` lens select + the pick that replaces `firstOrSelf(lens.lens_versions)`), `src/lib/supabase/utils.ts` (add `is_definitive` **and** `version_number` to `LensVersionRow`, not just `is_current`), `__tests__/lib/agent/` (new/extended test).

**Approach:** Per KTD1. `is_current` is scoped per `(lens_id, lens_type)`, so a pure `is_current` filter is **non-unique** and `firstOrSelf` would still pick arbitrarily. Select `is_current`, `is_definitive`, and `version_number`; filter `is_current = true`; then pick in JS — prefer the `is_definitive = true` row, else the max `version_number`. Do **not** add a blind `is_definitive = true` filter (personal `qa`/`sample` lenses have none → zero rows). A dedicated lens query mirroring `src/lib/automation/orchestrator.ts` is likely cleaner than a two-level nested embed filter. Keep the sibling `loadApprovedEditorialGuideline` (already correctly filtered) untouched.

**Patterns to follow:** `orchestrator.ts` version filter; `staff-client-list.ts` (`is_definitive`+`is_current` for master lenses).

**Test scenarios:**
- Client/master lens with multiple versions → resolves the `is_definitive`+`is_current` one; equals the version `orchestrator.prepareRun` selects (parity regression — well-posed only for master/client, since `prepareRun` throws for a definitive-less personal lens).
- Personal `qa` lens with **two** `is_current` rows (`qa` + `sample`) → resolves deterministically to the max `version_number`, never arbitrary.
- Personal `qa` lens, no definitive → resolves the newest current version, not empty.

**Verification:** Client/master prompt version equals the render's; personal-workspace pick is deterministic and non-empty; test green.

### U2. Light robust article search

**Goal:** `search_articles` matches beyond a raw title substring, same corpus, same privacy filter. (R2)

**Files:** `src/lib/agent/agent-tools.ts` (`executeSearchArticles`), `__tests__/lib/agent/agent-tools.test.ts` (add query-behavior coverage — none exists today).

**Approach:** Per KTD2 — tokenize the keyword string, build an `.or()` across `title` and `summary` `ilike` fragments, keep the existing `.or('source_type.eq.editorial,publisher_id.eq.${userId}')` privacy filter, the `recency_days` clamp, and the `%`/`_` escaping. Do **not** adopt the `search_news` RPC (drops own-articles). Leave the tool description's "prefer research_topic" steer intact. **PostgREST footgun:** emit the tokenized title/summary search as its **own** `.or()` call (or nested `and()`), never merged into the privacy `.or()` group — a single merged `.or()` flattens to one disjunction and the `source_type/publisher_id` gate becomes *optional*, leaking a foreign publisher's article. Two separate `.or()` calls AND-combine.

**Test scenarios:**
- Multi-word query matches an article whose words are split across title and summary (fails today's title-only `ilike`).
- `%`/`_` in the query stay escaped (no injection / no accidental wildcard).
- Privacy filter preserved: a foreign publisher's non-editorial article **whose title/summary contains the query tokens** never returns (the fixture must match the query, or a flatten passes undetected).
- `recency_days` out of range still clamps.

**Verification:** Agent finds a relevant library article that the old title-only match missed; privacy filter proven in test.

### U3. Poll-time moderation escalation

**Goal:** A stage ≥1 video that fails at poll time reaches Omni at true terminal, before any refund. (R3)

**Files:** `src/app/api/cron/poll-dashscope/route.ts` (extend the SELECT; add the escalation branch), `src/lib/ai/reconcile-generation-failure.ts` (**export** `RETRYABLE_GEN_CODES` + `MAX_GEN_RETRIES`, or a small `isTransientGenCode()` helper — they are module-private today), `src/app/api/cron/poll-dashscope/__tests__/` (first-ever route test).

**Approach:** Per KTD3. Extend the poll SELECT to include `provider`, `options`, `fallback_stage`. In the failed/cancelled branch, before `reconcileGenerationFailure`, while status is still `processing`: escalate via `attemptModerationFallback(client, row, errMsg)` only when `fallback_stage >= 1`, the failure is non-transient or gen-retries exhausted, **and** the code is not a hard moderation/copyright block (`DataInspectionFailed`/`IPInfringementSuspect` — Omni is stricter and won't clear them, so refund those immediately). On escalation, increment the still-running counter and return (skip fail+refund). Otherwise fall through to the existing reconcile. Import from `@/lib/ai/moderation-fallback`. The escalated `google`/`pending` row is rendered by `submitGoogleFallbackJobs` in the `ai-video-queue` cron — no new drainer.

**Patterns to follow:** the submit-time call sites in `src/lib/ai/drain-pending-jobs.ts`; the transient-code set in `src/lib/ai/reconcile-generation-failure.ts`.

**Test scenarios:**
- stage 1 + non-transient, non-moderation code → `attemptModerationFallback` called, row re-routed to Omni, **no** refund.
- stage 1 + `DataInspectionFailed`/`IPInfringementSuspect` → **no** Omni call, immediate fail+refund.
- stage 1 + transient code with retries left → same-model retry path, **no** escalation.
- stage 0 failure → existing fail+refund unchanged.
- Escalation happens while status is `processing` (ordering: before reconcile); `credit_cost` untouched (no double-charge).

**Verification:** A forced poll-time non-moderation terminal failure on a stage-1 row escalates instead of refunding; a moderation-code failure refunds immediately; stage-0 and transient paths unchanged; test green.

### U4. Story Studio guard covers `motion_board_status`

**Goal:** Close the client-forgeable write on the motion-board CAS claim. (R4)

**Files:** `supabase/migrations/20260720_extend_story_block_client_writes_motion_board_status.sql` (new), `src/app/api/story-studio/shots/[id]/route.ts` (**move the user-client `motion_board_status = 'none'` write to the service client — see below**), `__tests__/integration/rls-smoke.test.ts` (add a `story_shots` guard describe-block — none exists today).

**Approach:** Per KTD4. New migration `CREATE OR REPLACE`s the whole `story_studio_block_client_writes` function as a superset of the 20260716 body, adding one clause: `OR NEW.motion_board_status IS DISTINCT FROM OLD.motion_board_status`. Keep **BEFORE UPDATE only** (no INSERT arm — the storyboard route inserts via the user's RLS client and would 42501). Re-assert the `REVOKE … FROM PUBLIC, anon, authenticated` + `GRANT … TO service_role` footer. Header notes hand-apply by Ken.
**Load-bearing prerequisite:** the shot-edit `PATCH` in `src/app/api/story-studio/shots/[id]/route.ts` sets `update.motion_board_status = 'none'` (line ~101) through the **user's RLS client** (`createClient()`) on a board reset — NOT service-role. Most server writers (`generate-shot-motion-board.ts`, `drain-queued-shots.ts`, the motion-board route) already use the service client and are safe, but this one is not. Once the guard is live it would 42501 → 500 every prompt edit on a shot with a generated board. Fix: drop `motion_board_status: 'none'` from the user-client `update`, add it to the route's existing `serviceClient` board-reset write (line ~117-119, which already nulls `motion_board_url`/`motion_board_path`), and extend `boardPatch` (line ~122) to include `motion_board_status: 'none'` so the client response still reflects the reset. **The guard migration and this route change must land in the same PR.**

**Execution note:** DDL is hand-run by Ken in the Supabase SQL Editor (story_* convention — never `apply_migration`). The route change lands first (or same commit) so prod is never in a window where the guard blocks a live PATCH. Prod probe mirrors the camera_move method: rolled-back `DO` block under a forged claim — but it MUST include the real user-client UPDATE path (below), not only INSERT + forged-UPDATE, or it reports a working guard while prompt edits 500.

**Test scenarios (integration, `asRole` helper):**
- Forged own-row `UPDATE story_shots SET motion_board_status='ready'` by `authenticated` (owning userId, `request.jwt.claims` only, **no** SET ROLE) → 42501.
- **The break case:** a user image_prompt PATCH on a shot with `motion_board_status='ready'` still succeeds AND resets the board to `'none'` (proves the route change moved the write to the service client — this is the scenario the guard family exists to catch and the plan previously missed).
- Service-role `UPDATE … motion_board_status='generating'` → succeeds (CAS unaffected).
- User INSERT of a shot (relies on the `'none'` default) still succeeds (BEFORE UPDATE only).
- A non-guarded owner UPDATE (e.g. `image_prompt` with no board reset) still succeeds (not a blanket block).

**Verification:** Both-ways prod probe including the real image_prompt-PATCH-on-`ready`-board path (not only INSERT/forged-UPDATE); `pg_get_functiondef` contains the new clause; `has_function_privilege('authenticated', …)` false. Integration test green, including the break case.

### U5. Per-workspace feed realtime

**Goal:** Content whose run the viewer owns appears live in the workspace feed (the viewer's own chat/automation output). (R5) — see KTD5 for the delivery boundary and the two verification caveats.

**Files:** `supabase/migrations/20260720_enable_content_outputs_realtime.sql` (new), `src/components/workspace/WorkspaceProvider.tsx` (subscriber).

**Approach:** Per KTD5. Migration copies `migrations-archive/20260422_enable_credits_realtime.sql`: idempotent `ALTER PUBLICATION supabase_realtime ADD TABLE public.content_outputs` guarded by a `pg_publication_tables` existence check + a `COMMENT ON TABLE` privacy warning (every column ships on the event; keep future sensitive columns out or drop the table from the publication). Subscriber (~30 lines) in `WorkspaceProvider.tsx` (it owns `bumpFeedRefresh` + `workspace.id`), mirroring `CreditBalanceProvider.tsx`: `channel('content:'+workspace.id).on('postgres_changes', { event:'INSERT', schema:'public', table:'content_outputs', filter:'client_workspace_id=eq.'+workspace.id }, () => bumpFeedRefresh())`, plus `TOKEN_REFRESHED` re-auth and `removeChannel` cleanup. `ContentFeed` already refetches on `feedRefreshKey`; the realtime event is just a fourth trigger.

**Execution note:** Migration is operator-applied (a realtime-publication change, not the story_* hand-run convention). Verify `content_outputs` is in `supabase_realtime` after apply.

**Test scenarios:** Minimal automated coverage (realtime is integration-shaped); rely on live smoke. If a provider test is added, assert the subscription filters on `client_workspace_id` and calls `bumpFeedRefresh` on an INSERT payload.

**Verification (live smoke — the acceptance gate, since the subquery RLS policy is unproven by the credits mirror):** Trigger an automation you own that writes a `content_outputs` row → the card appears without a manual refresh (this confirms Realtime actually delivers under the `run_id IN (SELECT … publisher_id = auth.uid())` subquery policy). Confirm no UPDATE firehose (video heartbeats don't spam the feed). Document the known boundary: a co-viewer does NOT get a colleague's automation content live (deferred Option B) — so #348's DoD is "owner-viewing-own-content is live," not "all workspace content is live."

### U6. Citation freshness dates

**Goal:** Source chips show "· 2h ago" — which, done honestly, means making the `research_topic` path actually *produce* a date first. (R6)

**⚠️ Scope reality (review finding, conf 100):** the primary `research_topic` path carries **no** date today. `TOPIC_RESEARCH_SYSTEM_PROMPT`'s output schema (`src/lib/ai/search-prompts.ts`) has no `published_date` field (only the unrelated `SEARCH_`/`BRAND_SEARCH` prompts do), and Tavily is called with `topic:'general'`, which does not reliably return the date. So threading a field the source never carries ships **test-green but prod-dead**. This is the sprint's weakest quick-win and a **drop candidate** — decide before building.

**Files:** `src/lib/ai/search-prompts.ts` (add `published_date` to `TOPIC_RESEARCH_SYSTEM_PROMPT`'s schema), `src/lib/ai/research-topic.ts` (thread the field + Tavily topic decision), `src/components/workspace/ChatMessage.tsx` (render), `__tests__/lib/ai/research-topic.test.ts`.

**Approach:** To deliver R6 (not just wire an inert chip): (1) add `published_date` to `TOPIC_RESEARCH_SYSTEM_PROMPT`'s output schema so the model emits it; (2) thread `published_date?: string` through `research-topic.ts` (Tavily response type, source map, `WebSource`, `ResearchedArticle.sources`, final `.map()`); (3) decide the Tavily leg — switch to `topic:'news'` (accepts a recall/semantics shift for the *whole* research feature) or accept Grok-fallback-only dates and document it; (4) render via the existing `timeAgo` export in `src/components/ai-videos/utils.ts`, only when a date is present. Confirm `TAVILY_API_KEY`'s prod state first (it decides which leg is primary).

**Test scenarios:**
- `research_topic` end-to-end (not just the render) yields a source carrying `published_date` — the assertion that guards against the inert-chip trap.
- A source with `published_date` renders "· Nh ago"; a source without one renders no suffix (no "Invalid Date").

**Verification:** A real `research_topic` call in dev returns a dated source and the chip shows "· Nh ago" — not just a mocked-date unit test.

### U7. Reconcile merge-by-DB-id

**Goal:** End-of-turn reconcile preserves client-only notes and removes the flicker. (R7)

**Files:** `src/components/workspace/ChatPanel.tsx` (the `case 'done'` handler), `__tests__/components/workspace/ChatPanel-reconcile.test.tsx` (new — the workspace component harness at `__tests__/components/workspace/` exists to build on).

**Approach:** Replace the wholesale `setMessages(data.messages.map(...))` swap with a merge: dedupe DB rows by `id`, re-append the surviving client-only `done-*` note (the "✅ Content ready" note — the whole point of #360.2), and drop transient `status-*` and `err-*` bubbles (both are mid-turn transients superseded by the completed `done` reconcile).

**Test scenarios:**
- After `done`, the client-only "Content ready" (`done-*`) note survives the reconcile.
- A DB message already shown optimistically is not duplicated (dedupe by id).
- Transient `status-*` and `err-*` bubbles are dropped at reconcile.

**Verification:** Turn completes with no flicker and the "Content ready" note intact; test green.

### U8. "Thinking…" auto-clear

**Goal:** The "Thinking…" spinner clears when tokens start. (R8)

**Files:** `src/components/workspace/ChatPanel.tsx` (`text_delta` handler, and/or `tool_call_start`).

**Approach:** On the first `text_delta` (and/or `tool_call_start`), drop the trailing `status-*` "Thinking…" message from state. Pure client, one handler. (The backend still emits it in `agent-loop.ts`; no backend change.)

**Test scenarios:** Add a case to U7's `ChatPanel-reconcile.test.tsx` (same harness): the first `text_delta` removes the trailing `status-*` "Thinking…" message from state.

**Verification:** During a streamed reply the spinner disappears as the first token lands, not at end-of-turn.

### U9. Prefill-continuation spike (de-risk U10)

**Goal:** Confirm OpenRouter assistant-prefill continuation works for the pinned Claude model, and characterize seam behavior, before wiring it into the live path. (R9)

**Files:** a throwaway script under the scratchpad (not committed) + a written finding appended to this plan's follow-up notes or the PR description.

**Approach:** Two parts. (1) **Pin the real break mode** #360 reported — an in-band OpenRouter 5xx (covered by the existing retryable set), a client/upstream connection reset (no-`status` error), or a truncated EOF — since that decides whether Tier-1 as scoped even fixes the reported case (see KTD6). (2) **Estimate the seam rate, not a point sample.** Send a truncated assistant turn back as a prefilled `{role:'assistant', content: partial}` at the live **temperature 0.7** across many samples and several partial lengths (mid-sentence, mid-word), and measure how often the continuation duplicates or drops at the seam — a 2-3 sample "clean" is not a bound. Decide: (a) go with the specific seam-guard rule U10 must ship (overlap-dedup and/or a visible "answer continued" marker); (b) no-go — defer U10 to a follow-up and ship PR 2 (U5–U8) without it.

**Execution note:** Spike only — no production code. Output is a go/no-go decision, the pinned break mode, the measured seam dup/drop rate, and the seam-guard rule U10 will ship.

**Test expectation:** none — spike produces a finding, not shipped behavior.

**Verification:** A recorded go/no-go decision, the identified break mode, a measured (not single-sample) seam behavior, and the exact seam-guard rule.

### U10. Resumable mid-stream retry (server-side)

**Goal:** A text answer whose upstream stream breaks after emission continues instead of being lost — client unchanged. (R9)

**Dependencies:** U9 (go decision).

**Files:** `src/lib/agent/agent-loop.ts` (`streamAssistantTurn` / `streamTurnOnce`), `__tests__/lib/agent/stream-assistant-turn.test.ts`.

**Approach:** Per KTD6 and the HTD flow, with three review-hardened pieces:
1. **Expose partial state from `streamTurnOnce`.** It must attach `{ partialContent, sawToolCallDelta }` to the thrown error (or a shared ref) so `streamAssistantTurn` can build the prefill and take the restart branch when a tool call was in flight. This is a refactor of `streamTurnOnce`, not just the wrapper.
2. **Broaden the after-emission trigger** beyond `isRetryableStreamError` (status-only): also treat a no-`status` mid-stream network error and a truncated EOF (`done=true` with an unterminated turn + non-empty partial) as continuation-eligible — those are the realistic "stream broke" modes.
3. **Ship the seam guard from U9** — overlap-dedup the boundary and/or a visible "answer continued" marker — so a stochastic (temp 0.7) dup/drop doesn't surface as a silently-corrupt "complete" answer.
Then: capture the partial, issue the continuation as a prefilled assistant message, keep emitting `text_delta`, splice (via the seam guard), persist the full turn. Leave the pre-emission retry, the abort path, and the mid-tool-call restart unchanged. Note the continuation issues a fresh `max_tokens` request, so a resumed answer can exceed a single-turn budget (partial + up to the cap) — acceptable, but real.

**Test scenarios:**
- Pre-emission retryable error → existing retry (unchanged).
- Post-emission in-band 5xx on a text turn → continuation fires; final content = partial + continuation via the seam guard, emitted as one stream.
- Post-emission **no-status network error** and **truncated EOF with non-empty partial** → continuation fires (broadened trigger), not a lost/`complete` turn.
- Seam guard: a continuation that duplicates the boundary is deduped (no doubled text in the final content).
- Post-emission error mid-tool-call (`sawToolCallDelta`) → restart/throw path (no prefill), tools not double-executed.
- Continuation itself errors → falls to the existing partial-turn failure (no infinite loop).
- Abort after emission → never retried.

**Verification:** A forced mid-stream break (each pinned mode from U9) in dev yields a complete, non-duplicated answer; the seam guard demonstrably dedups a duplicated boundary; all `stream-assistant-turn` tests green; no client changes required.

---

## Verification Contract

- **Unit/behavior:** `npm run test:run`, or a single file via `npx vitest run <path>`. New/changed tests: `__tests__/lib/agent/` (U1, U2), `poll-dashscope/__tests__/` (U3), `__tests__/lib/ai/research-topic.test.ts` (U6), `__tests__/components/workspace/ChatPanel-reconcile.test.tsx` (U7 + U8), `__tests__/lib/agent/stream-assistant-turn.test.ts` (U10).
- **Integration (needs DB):** `npx vitest run __tests__/integration/rls-smoke.test.ts` for U4's guard probe — must include the **break case** (user image_prompt PATCH on a shot with `motion_board_status='ready'` still succeeds), not only INSERT + forged-UPDATE.
- **Build:** `npm run build` after U3 and U4 (both edit a `route.ts` — Next 16 fails the build on any non-handler export from a route file; confirm none was introduced).
- **Migrations (operator):** U4 hand-run by Ken in the Supabase SQL Editor + both-ways prod probe including the real user-client PATCH path — **and the U4 route change must land in the same PR/commit** so prod never runs the guard against the un-migrated route; U5 operator-applied + confirm `content_outputs` is in the `supabase_realtime` publication.
- **Live smoke:** U5 (an automation **you own** produces content that appears without refresh — proving subquery-policy realtime delivery); U10 (each pinned break mode yields a complete, non-duplicated reply, seam guard dedups).

---

## Definition of Done

**Global:** Both PRs merged to `main`; both migrations applied to prod and verified; `vitest` + `next build` green; no dead/experimental code left in the diff; each closed issue referenced from its PR.

**Per PR:**
- **PR 1 (#349, #398, #364):** U1–U4 landed; U4's route change + guard migration land together, migration applied by Ken and probed both ways **including the break case** (prompt-edit on a generated board still succeeds); lens pick deterministic (client parity + personal non-empty); poll-time escalation proven on a stage-1 row and moderation codes refund immediately; search privacy filter proven in a token-matching-fixture test.
- **PR 2 (#348, #360):** U5–U8 landed; U5's migration applied, publication verified, and **owner-owned** content proven live in smoke (the boundary — colleague content live is the deferred Option B — is documented, so #348 closes as "owner-content live," not "all-workspace live"); U6 either delivers a real dated citation end-to-end **or** is dropped per its scope reality. U10 landed **or** explicitly split to a follow-up per the U9 decision — with U5–U8 shipped regardless.

**Issue bookkeeping:** close #349, #398, #364, #348, #360 on merge (or with a pointer if a PR doesn't auto-close). If U10 is deferred, keep #360 open scoped to the resumable-retry tail. If U6 is dropped, note it on #360 too.

---

## Risks & Dependencies

- **U4 guard + route change MUST co-land (P1, review-caught).** The `#364` guard would 42501 → 500 the live shot-edit PATCH because that route writes `motion_board_status` via the user client. The route fix and the migration are one atomic change; the prod probe must exercise the real PATCH path or it reports a working guard while prompt edits break. This is the sprint's highest-severity trap.
- **U10 introduces a silent-corruption risk, not just a build risk.** Today a post-emission break is an honest, visible failure; a bad splice would be an *invisible* wrong answer (temp 0.7 makes the seam stochastic). U9 must measure the seam rate (not a point sample) and U10 must ship a runtime seam guard. Continuation also issues a fresh `max_tokens` request, so a resumed answer can exceed a normal single-turn length. U9 gates U10 and the sequencing lets PR 2 ship without it — do not let U10 block U5–U8.
- **U5 delivers less than R5's plain reading, and its delivery is unproven until smoke.** Live updates reach only content whose run the viewer owns; a colleague's automation content in a shared workspace won't arrive live (deferred Option B). And `content_outputs`'s RLS is a cross-table *subquery* (unlike the `credits` direct-column precedent), so Realtime delivery is verified only by live smoke — if it fails, U5 silently no-ops with no automated backstop (a NOTIFY-trigger/poll fallback is unscoped).
- **U6 is inert unless the research prompt changes (P1 accuracy, review-caught).** The `research_topic` schema has no `published_date` and Tavily runs `topic:'general'`, so a naive thread ships test-green/prod-dead. Delivering it means editing the research prompt schema + a Tavily topic decision — beyond a "quick win." Weakest item; **drop candidate.**
- **U2/U6 earn weak keep.** The agent is steered to prefer `research_topic` (live web) over `search_articles`, so U2's recall gain is modest and U6 (as scoped) delivers little — reasonable to trim if effort tightens.
- **Two operator-applied migrations** (U4 hand-run by Ken; U5 operator-applied) are hard dependencies. Hand-run DDL never lands in `schema_migrations`, so verify via `pg_get_functiondef` / publication membership, not the migrations table.
- **Realtime privacy (U5):** `content_outputs` ships every column on the event. INSERT-only limits exposure and the `COMMENT` warns future editors; do not add sensitive columns without revisiting the publication. (No cross-tenant leak: the RLS subquery fails closed even against a forged filter.)
