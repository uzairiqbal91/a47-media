---
title: Editorial Source-Fidelity Gate - Plan
type: fix
date: 2026-08-19
topic: eng298-editorial-source-gate
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-brainstorm
execution: code
---

# Editorial Source-Fidelity Gate - Plan

## Goal Capsule

- **Objective:** Content built from the editorial news library can never again skip source checks because of a trust label — unsourced articles are unreachable for new work through every lane, provenance follows every output format, and a sourcing regression announces itself within a day instead of silently over months.
- **Means:** One app-code sourced-ness test applied at every article reach lane (KTD1, KTD2), a write-only refusal log (KTD5), and a daily watchdog cron alerting to ops and Linear (KTD3, KTD4).
- **Product authority:** Andre Teow; Linear ENG-298 (acceptance criteria); `docs/analysis/2026-08-16-a47news-workbench-source-provenance.md`.
- **Product Contract preservation:** changed R2 (the video-template article picker is dead code — deleted, not filtered), R3 (media provenance already ships correct — narrowed to regression pins), R6 (refusal records do not exist today — the report now reads the new R8 log); added R7 (by-id refusal) and R8 (refusal log). A same-day doc-review round extended R2 to the scheduled-automation picker, added R4's 7-day slow-burn arm, and reworded R6 to match the settled warn-first decision. All changes user-confirmed 2026-08-19.
- **Stop conditions:** A red `main` is a stop-the-line condition. Surface a genuine blocker (scope change, contradiction with a settled decision) instead of guessing.
- **Open blockers:** none.

---

## Product Contract

### Summary

Close the Workbench half of the editorial provenance hole: every lane that reaches an article for new work — agent search, the podcast picker, the scheduled-automation picker, and direct by-ID resolution — refuses articles without sources; a write-only refusal log makes publish-gate refusals measurable; and a daily watchdog alarms to ops and Linear if newly ingested editorial articles stop carrying sources.

### Problem Frame

The Workbench classes content from the editorial news feed as `creative` — publish freely, no sources required — on the assumption that the feed carries its own provenance. That assumption failed silently: over 30 days, 4,091 of 4,091 editorial rows carried zero sources, and every one was reachable through the agent's article search. The failure mode is not someone choosing an unsourced article: in the audited case, live research failed twice within 47 seconds and the agent silently fell back to the library, producing a publishable piece asserting a specific checkable claim with no sources and no signal that a fallback occurred.

ENG-299 settled whether this was policy or drift: the feed carried sources on 100% of March stories and lost them to a broken threshold gate upstream. That gate is fixed and verified — every editorial row that has reached the Workbench since the 2026-08-18 deploy carries sources (84/84, averaging 5.5 each).

What remains is the exposure the upstream fix does not touch: 16,847 legacy unsourced articles are still offered to the agent through search, the podcast picker, and direct by-ID reference; publish-gate refusals leave no queryable trace; and nothing would notice if sourcing silently broke a second time.

### Key Decisions

- **The `creative` label on editorial content was drift, not policy.** (session-settled: user-approved — chosen over treat-as-deliberate: the feed provably carried sources before a broken gate erased them, per ENG-299.)
- **Cut availability where articles are reached — pickers and new-work by-ID resolution — not publishability at the gate.** (session-settled: user-directed — chosen over publish-time quarantine, source backfill, or leave-alone: the problem stops before a client ever sees a stuck piece.) Governs R1, R2, R7.
- **No new warn-first gate machinery; measure refusals instead.** A small write-only refusal log supplies the numbers — measurement, not gating. (session-settled: user-approved — chosen over building a warn-only gate mode: the strict gate is already live for sourced rows and editorial-backed traffic is ~5 runs per 30 days.) Governs R6, R8.
- **The alarm files a Linear ticket alongside the existing ops alert.** (session-settled: user-directed — chosen over email or dashboard-only: it lands where Andre already works.) Governs R4, R5.
- **Legacy unsourced rows keep their stored class; nothing is migrated.** Cutting availability makes reclassification unnecessary and avoids the block-4,091-at-once trap ENG-298 warns against. Governs R1, R7.

### Requirements

**Cutting off unsourced availability**

- R1. The agent's article-library search returns only editorial articles that carry at least one source; unsourced articles stay viewable in the library UI but are never offered as writing material.
- R2. The podcast article selector and the scheduled-automation article picker apply the same source-presence rule as R1; the dead video-template article picker component is deleted rather than filtered.
- R7. Starting new work from an article reached by ID refuses an unsourced editorial article with an actionable message; regeneration of existing runs stays untouched.

**Provenance follows the content**

- R3. The existing article-provenance inheritance — output sources and content class derived from the backing article, on both the text and the media path — is pinned by regression tests.

**Watchdog**

- R4. A daily check alarms when zero editorial articles arrived (by `created_at`) in the trailing 24 hours, or when — with at least five arrivals — the sourced share falls below 80%. The same check also alarms when the trailing 7-day sourced share falls below 80%, so a low-volume or missed-day regression cannot slip between daily windows.
- R5. Each alarm raises the existing ops-alert surface and auto-files a Linear ticket on the Engineering board, reopening rather than duplicating on recurrence (mechanism: KTD4).

**Rollout watch**

- R8. Every publish-gate refusal — sources gate or claim check, on any refusing surface — writes a row to a write-only refusal log.
- R6. Two weeks after ship, the editorial-backed refusal rate is reported from the refusal log (per R8); whether to build a warn-only mode is a future decision informed by whether the rate exceeds 20%.

### Key Flows

- F1. **Sourced writing path.**
  - **Trigger:** A client asks the agent for a piece from the news library.
  - **Steps:** The search returns only sourced articles (per R1); the agent writes; the output inherits the article's sources and classes `factual` (pinned by R3); publish applies the source checks, and any refusal lands in the refusal log (per R8).
  - **Outcome:** No editorial piece publishes ungated.
  - **Covers R1, R3, R8.**
- F2. **Research-outage fallback.**
  - **Trigger:** Live research fails mid-task and the agent falls back to the library.
  - **Steps:** Every fallback candidate carries sources (per R1, R2), and an article carried by ID is refused if unsourced (per R7); the fallback piece is gated like any sourced piece.
  - **Outcome:** An outage can no longer degrade into a publishable unsourced piece — the shape of the audited incident.
  - **Covers R1, R2, R7.**
- F3. **Sourcing regression.**
  - **Trigger:** The upstream feed stops attaching sources again.
  - **Steps:** The next daily check detects the drop or the silence (per R4) and raises the ops alert plus a Linear ticket (per R5).
  - **Outcome:** A repeat of the March-to-July silent loss is caught within a day.
  - **Covers R4, R5.**

### Acceptance Examples

- AE1. **Covers R1.** Given an editorial article with zero sources, when the agent searches the library, then the article does not appear in the results.
- AE2. **Covers R3.** Given an editorial article with five sources, when the agent writes a text piece from it, then the piece inherits those sources, is classed `factual`, and publish applies the source checks.
- AE3. **Covers R3.** Given the same sourced article, when the agent generates a video from it, then the output inherits the article's provenance and is not classed `creative`.
- AE4. **Covers R4, R5.** Given a day where 3 of 10 newly arrived editorial articles carry sources, when the daily check runs, then an ops alert is raised and a Linear ticket is filed.
- AE5. **Covers R4.** Given a day with zero newly arrived editorial articles, when the daily check runs, then the alarm fires.
- AE6. **Covers R5.** Given the alarm fired yesterday and the condition persists, when the check runs again, then the existing alert reopens or updates — and the Linear ticket reopens only if it was closed — rather than a duplicate spawning.
- AE7. **Covers R1.** Given a search whose only keyword matches are unsourced articles, when the tool returns zero results, then the result names how many articles were excluded for missing sources, so the agent does not claim the articles do not exist.
- AE8. **Covers R7.** Given an unsourced editorial article's ID carried from an earlier conversation, when the agent starts a new video or text run from it, then the tool refuses with a message that names the reason and points at picking a sourced article or running live research.
- AE9. **Covers R8.** Given a publish attempt blocked by the sources gate or the claim check on any surface, when the refusal is returned, then exactly one refusal-log row exists for it — and a failed log write never blocks the publish response itself.
- AE10. **Covers R4.** Given only 2 editorial articles arrived in the window and both are unsourced, when the daily check runs, then the share alarm does not fire (below the five-arrival floor) and the zero-ingest alarm does not fire either.
- AE11. **Covers R4.** Given four consecutive low-volume days whose arrivals are mostly unsourced, when the daily check runs, then the 7-day slow-burn arm fires even though no single day tripped a daily arm.

### Success Criteria

- Zero new content outputs are created from unsourced editorial articles after ship (regeneration of pre-ship runs exempt), verifiable by query.
- A sourcing regression surfaces within 24 hours, against roughly four months undetected last time.
- The two-week refusal report (R6) is delivered with real numbers from the refusal log, not estimates.

### Scope Boundaries

- Backfilling sources onto the ~16,800 legacy unsourced articles — deferred; upstream `a47-trigger` work, roughly $140 one-off, its own ticket if wanted.
- Fixing the claim check's refusal rate — stays ENG-274.
- Reclassifying legacy rows or migrating publish state — unnecessary once availability is cut; the existing null-class grandfather stays untouched.
- The live video-template article input (`VideoCommandBuilder` pasted URLs, no library lookup) — ENG-176 pasted-URL territory, not this plan.
- Upstream feed reliability, including the 2026-08-19 story-production stall — ENG-351.
- Reviving the Workbench's own dead feed-ingest path — ENG-305 territory.

### Dependencies / Assumptions

- Upstream sourcing (ENG-299) is live and verified; the watchdog assumes ingestion continues. The ENG-351 outage may pause new rows — R4's zero-ingest arm exists for exactly that failure, and ops-alert dedupe keeps a known incident from re-paging daily.
- Live `news.sources` data profile (verified 2026-08-19): 0 NULLs; 16,834 empty arrays and 13 empty strings (unsourced); 11,693 non-empty arrays and 506 non-empty strings (sourced — the strings are single-URL rows from Jan–Mar 2026). Any filter must count non-empty strings as sourced; `docs/NEWS-TABLE.md` (2026-04-06) is stale on this column.
- Auto-filing Linear tickets requires a `LINEAR_API_KEY` secret — the first Linear integration in the Workbench; provisioned production-environment-only with minimum permissions and never logged.
- Claim-check strictness context: ENG-274/ENG-275 measured ~46% refusal on real drafts, which motivates R6's watch-before-soften stance.
- New DDL (the refusal-log table) follows the repo's hand-applied migration convention.

### Sources / Research

- Linear: ENG-298 (acceptance criteria), ENG-299 (upstream fix and production verification), ENG-274/ENG-275 (claim-check strictness), ENG-351 (current upstream stall).
- `docs/analysis/2026-08-16-a47news-workbench-source-provenance.md` — the audit that framed the decision.
- Code seams (verified 2026-08-19): class rule `src/lib/content/content-class.ts:46-72`; gate disposition `src/lib/content/publish-sources.ts:161-188,269`; agent search `src/lib/agent/agent-tools.ts:1254-1305` (`executeSearchArticles` — no sources column selected, `.limit(10)`); by-ID resolution `src/lib/agent/agent-tools.ts:2509-2566` (`resolveArticleSources` — already threads sources and class into `src/lib/agent/media-bridge.ts` inserts for `generate_video` and `generate_avatar`); text funnel `src/lib/automation/pipeline.ts` (fetches `news.sources`, sets `content_outputs.sources` + `content_class`); podcast picker `src/lib/podcast/article-selector.ts:21-44` (`fetchCandidateArticles`, `select('*')`, `MIN_ARTICLES=3` pool floor); dead component `src/components/video-templates/ArticleCombobox.tsx` (zero importers; query references nonexistent columns); cron pattern `src/app/api/cron/agent-reconcile/route.ts` (Bearer `CRON_SECRET`, `maxDuration`); `reportOpsAlert` `src/lib/ops/report-ops-alert.ts:33-130` (dedupe-upsert on kind+dedupe_key, CAS-reopen, never throws; does not report insert-vs-bump today, and replaces `context` wholesale on bump/reopen at :53 and :77 — U5 changes both); new-run creation seam `src/lib/automation/orchestrator.ts:472-508` (`prepareRun` — article-validation branch and the automation `selectArticle` branch); caption-gated refusal returns in `src/lib/content/publish-sources.ts:215-224` (`applyCaptionSources`, imported by the five social routes); `ops_alerts` columns incl. `context` Json `src/types/database.ts:3943-3968`; refusal sites `src/app/api/content-feed/[id]/publish/route.ts:143`, `src/app/api/social/wordpress/publish/route.ts:151`, `src/lib/agent/agent-tools.ts:1937-1955` (sources gate + claim check — all ephemeral today); automation picker `src/lib/automation/article-selector.ts:28-56` (`selectArticle` — its `editor_approved = true` filter matches zero editorial rows today, a trust proxy hardened by U2's source filter).
- Institutional learnings applied: `docs/solutions/conventions/gate-evidence-must-be-about-the-exact-thing-being-gated.md` (fix at the recording site), `docs/solutions/conventions/a-liveness-guard-must-read-evidence-that-survives-the-transitions-it-detects.md` (KTD3), `docs/solutions/conventions/an-advisory-flag-must-be-structurally-prevented-from-becoming-a-gate.md` (KTD5), `docs/solutions/conventions/a-surface-that-accepts-a-source-but-only-takes-a-query-discards-the-source.md` (server-owned filtering, not advisory).
- Linear API details (auth header, issue create/reopen GraphQL) are an implementation-time lookup at linear.app/developers — deliberately not pinned here.

---

## Planning Contract

### Key Technical Decisions

- KTD1. **Sourced-ness has one owner: `normalizeSources(...).length > 0`, applied in app code after fetch.** No DB-level jsonb filter exists anywhere in the repo, and the app-code test uniformly handles empty arrays, junk entries, and the 519 legacy string-typed rows. The search filters after fetch with bounded paging — pages of ~30, at most 3, until 10 sourced matches or the match set is exhausted — and reports exclusions across the whole scanned set, so a legacy-heavy pool cannot silently hide sourced matches. Cites R1, R2, R7.
- KTD2. **By-ID refusal lives at the existing resolution seams, not in the class rule.** `resolveArticleSources` (media) and the text path's new-run article fetch refuse a resolved editorial article whose sources normalize to empty, using the machine-readable actionable-refusal shape the ENG-334 rescue path established. The no-article creative lane is untouched, and regeneration paths never pass through these seams — that is the grandfather. (session-settled: user-directed — chosen over publish-time quarantine: refusal lands before credits and work are spent; cites R1, R2, R7.)
- KTD3. **The watchdog reads receipts, not flags.** It measures `news.created_at` arrivals (append-only evidence nothing on the happy path erases), counts sourced-ness with the KTD1 test in app code, and a probe that errors files a distinct could-not-measure ops alert — never counted as healthy, never conflated with the sourcing alarm. Governs the R4 mechanism.
- KTD4. **Ops alert first and unconditional; Linear reconciled best-effort after.** `reportOpsAlert` gains a return value naming its outcome (inserted / bumped / reopened), and its bump and reopen paths merge the new context over the existing row's instead of replacing it, so caller-recorded keys survive recurrences. Each firing run then reconciles the stored Linear link: file the issue if none was ever filed successfully, reopen it if it is closed while the alarm persists, otherwise leave it alone — the stored issue id plus a static per-kind dedupe key is what prevents duplicates. The issue id and last filing state live in `ops_alerts.context`; a Linear API failure is recorded there, retried on the next run, and never fails the cron. `LINEAR_API_KEY` is read inline per the repo's bare-`process.env` convention. (session-settled: user-directed — chosen over email or dashboard-only; cites R5.)
- KTD5. **The refusal log is a new insert-only table with one shared writer and zero gate readers.** One helper writes it from every refusing site; the write is best-effort and never blocks the publish response. Per the advisory-flag learning, no gate or publish path ever reads the table — enforced by a test, not a comment. Cites R8.
- KTD6. **Delete the dead picker; leave the live pasted-URL input alone.** `ArticleCombobox` has zero importers and a query against columns that do not exist — deletion, not filtering. The live video-template input takes pasted URLs and never queries the library; gating it is ENG-176 territory, out of scope. Cites R2.

### High-Level Technical Design

Every lane that reaches an article funnels through the same sourced-ness test; the watchdog and refusal log observe the system without gating it.

```mermaid
flowchart TB
  subgraph Reach lanes
    S[Agent search_articles] --> T{normalizeSources > 0?}
    P[Podcast picker] --> T
    AUT[Scheduled-automation picker] --> T
    B[By-ID: media resolveArticleSources / text new-run fetch] --> T
    G[Regeneration of existing runs] -.exempt.-> W[Generation]
  end
  T -->|yes| W
  T -->|no, picker| H[Hidden from results + excluded count]
  T -->|no, by-ID| RF[Actionable refusal]
  W --> C[Output inherits sources + class]
  C --> PG[Publish gates]
  PG -->|refusal| RL[(Refusal log - write-only)]
```

```mermaid
flowchart TB
  CR[Daily cron] --> Q{Query trailing 24h arrivals}
  Q -->|query fails| CM[Ops alert: could-not-measure]
  Q -->|0 arrivals in 24h| A1[Ops alert: zero ingest]
  Q -->|>=5 arrivals AND 24h sourced share < 80%| A2[Ops alert: sourcing drop]
  Q -->|7-day sourced share < 80%| A3[Ops alert: slow-burn drop]
  Q -->|otherwise| OK[No alarm]
  A1 --> L[Reconcile Linear ticket - best effort: file if missing, reopen if closed, else leave alone]
  A2 --> L
  A3 --> L
  L -->|API failure| CX[Record failure in context, retry next run]
```

---

## Implementation Units

### U1. Sourced-only agent article search

- **Goal:** `search_articles` returns only sourced articles and says how many it excluded.
- **Requirements:** R1 (AE1, AE7).
- **Dependencies:** none.
- **Files:** `src/lib/agent/agent-tools.ts` (`executeSearchArticles`), `src/lib/agent/tool-registrations.ts` (description), `__tests__/lib/agent/agent-tools.test.ts`.
- **Approach:**
  1. Add `sources` to the select; keep the two AND-combined `.or()` calls exactly as they are (privacy filter).
  2. Filter with the KTD1 test using bounded paging: fetch pages of ~30 (at most 3) until 10 sourced matches or the matches are exhausted, then cap at 10.
  3. Return an excluded-for-missing-sources count across the whole scanned set and note the sourced-only behavior in the tool description (mirror the ENG-335 recency-honesty fields).
- **Patterns to follow:** ENG-335 honesty fields on the same tool; the privacy-filter comment at the query site.
- **Test scenarios:**
  - Sourced editorial article matching keywords is returned.
  - Covers AE1. Unsourced editorial article matching keywords is excluded.
  - Legacy string-typed `sources` row (non-empty URL string) counts as sourced and is returned.
  - Pool of 60 matches with the first 30 all unsourced: paging continues and the sourced matches on the second page are returned; the excluded count covers all scanned pages.
  - Covers AE7. Zero-result response carries the excluded count.
  - Privacy filter regression: another publisher's `user_url` article is still invisible.
- **Execution note:** run the full `npm run test:run` — a `src/`-scoped vitest invocation skips the top-level `__tests__/` tree this unit's tests live in.
- **Verification:** live smoke on prod after deploy — a keyword known to match only legacy unsourced rows returns zero results plus the excluded count.

### U2. Podcast and automation picker filters, dead-picker deletion

- **Goal:** The podcast and scheduled-automation candidate pools are sourced-only, and the dead video-template picker is gone.
- **Requirements:** R2.
- **Dependencies:** none.
- **Files:** `src/lib/podcast/article-selector.ts` (`fetchCandidateArticles`), `src/lib/automation/article-selector.ts` (`selectArticle`), delete `src/components/video-templates/ArticleCombobox.tsx`, tests beside each selector.
- **Approach:** filter both fetched pools with the KTD1 test before ranking. The automation picker is blocked from editorial rows today only by its `editor_approved` filter — a trust proxy; the source filter is belt-and-braces so the lane stays safe if that proxy ever loosens. Deletion is safe — the component has zero importers (verified).
- **Test scenarios:**
  - Unsourced articles never enter the podcast candidate pool.
  - An unsourced editorial article is never auto-selected for an automation run (pool filtered before AI scoring).
  - Filter drops the pool below the existing `MIN_ARTICLES` floor: the existing not-enough-articles path returns cleanly, no crash.
  - Build passes with the component deleted.
- **Verification:** `npm run build` green; podcast generation smoke on a workspace with sourced articles.

### U3. By-ID refusal for new work, plus provenance pins

- **Goal:** An unsourced editorial article reached by ID cannot start new work, and the already-correct provenance inheritance is pinned so it cannot regress.
- **Requirements:** R7 (AE8), R3 (AE2, AE3).
- **Dependencies:** none.
- **Files:** `src/lib/agent/agent-tools.ts` (`resolveArticleSources`), `src/lib/automation/orchestrator.ts` (`prepareRun`'s pre-selected-article branch), `__tests__/lib/agent/agent-tools.test.ts`, `src/lib/automation/__tests__/pipeline-content-class.test.ts`.
- **Approach:**
  1. In `resolveArticleSources`: when an article ID was supplied or rescued AND the resolved article is editorial AND its sources normalize to empty, return a refusal instead of proceeding — same machine-readable shape as the ENG-334 rescue fields, message naming the reason and the two ways forward (pick a sourced article, or run live research). The no-article lane (genuine creative work) is untouched.
  2. In the text path: refuse inside `prepareRun`'s article-validation branch (the ENG-334 accessibility-check site in `src/lib/automation/orchestrator.ts`, ~lines 472-508), widening its select with `sources, source_type` — this branch runs only at run creation, before the run row is inserted or credits are spent. Do NOT add the refusal to `src/lib/automation/pipeline.ts`'s per-stage article fetches: regeneration traverses those, and refusing there would break the R7 grandfather.
- **Patterns to follow:** the ENG-334 `articleIdRescueFields` refusal shape; the three-line gate-evidence test from the gate-evidence learning.
- **Test scenarios:**
  - Covers AE8. Unsourced editorial article ID into `generate_video` → refusal with actionable message; no content_output row created; no credits spent.
  - Same for the text new-run path.
  - Covers AE2. Sourced editorial article through the text funnel → output carries the article's sources and `content_class = 'factual'`.
  - Covers AE3. Sourced article through `resolveArticleSources` → sources attached, class not `creative`.
  - Research-turn semantics regression: a research turn with zero survivors still lands `factual_unverified`, never `creative` (existing AE6/AE11 behavior untouched).
  - No article ID at all → creative lane unchanged.
- **Execution note:** write the two refusal tests first — they fail against current code and are the proof the side door exists.
- **Verification:** both test trees green via the full run.

### U4. Refusal log

- **Goal:** Every publish-gate refusal leaves one queryable row; nothing ever reads the log on a gate path.
- **Requirements:** R8 (AE9); enables R6.
- **Dependencies:** none.
- **Files:** new migration under `supabase/migrations/` (hand-applied per repo convention), new `src/lib/content/publish-refusals.ts` (single writer), call sites `src/app/api/content-feed/[id]/publish/route.ts`, `src/app/api/social/wordpress/publish/route.ts`, `src/lib/agent/agent-tools.ts` (publish tool: sources-gate and claim-check refusals), the five caption-gated social routes under `src/app/api/` (x/post, social/post, linkedin post-text / post-image / post-multi-image), a small report script `scripts/editorial-refusal-report.mjs`, tests beside the writer.
- **Approach:**
  1. Insert-only table (implementer names it; suggested columns: `created_at`, `workspace_id`, `content_output_id`, `news_id`, `surface`, `gate` — sources vs claim check, `reason`, `content_class`). `news_id` non-null is the editorial-backed discriminator for R6.
  2. The migration mirrors the ops_alerts access posture (`supabase/migrations/20260719_create_ops_alerts.sql`): ENABLE ROW LEVEL SECURITY with zero policies; REVOKE ALL from PUBLIC, `anon`, and `authenticated`; GRANT to `service_role` only — the sole reader is the operator-run report script on the service client.
  3. One exported write helper; call it at every refusal return — the three `sourcesGateReason` sites, the agent publish tool's claim-check refusal, and the five caption-gated routes that refuse via `applyCaptionSources` blocked returns. Best-effort: a log failure is swallowed (console + nothing else) and never changes the publish response.
  4. The module exports only the writer; a test asserts no publish/gate module imports a reader (KTD5's structural isolation).
  5. The report metric, defined now: numerator = distinct editorial-backed content outputs with at least one refusal row in the window; denominator = distinct editorial-backed content outputs with at least one publish attempt (refusal rows unioned with successful publishes from the existing publish-state records, e.g. `content_output_posts`); each output counted once. Implementation verifies each surface's success records cover it.
- **Test scenarios:**
  - Covers AE9. A sources-gate refusal on each refusing surface (three primary + five caption-gated) writes exactly one row with the right `surface` and `gate`.
  - A claim-check refusal on the agent path writes a row with `gate = claim_check`.
  - A successful publish writes nothing.
  - Log insert throws → publish response unchanged, no crash.
  - Structural isolation: no gate-path module imports from the refusal-log module beyond the writer.
- **Verification:** migration applied and probed on prod (table existence plus grants checked both ways — service role inserts, `authenticated` cannot select); one deliberate refusal on a test workspace produces a row.

### U5. Watchdog cron with ops alert and Linear filing

- **Goal:** A daily check that alarms per R4 and delivers per R5.
- **Requirements:** R4 (AE4, AE5, AE10), R5 (AE6).
- **Dependencies:** none (Linear filing is layered on the alert transition).
- **Files:** new `src/app/api/cron/editorial-source-watchdog/route.ts` + `vercel.json` cron entry (daily, e.g. `0 7 * * *`), `src/lib/ops/report-ops-alert.ts` (add outcome to the return), new `src/lib/ops/linear-issues.ts` (file/reopen via GraphQL, `LINEAR_API_KEY`), `src/app/api/cron/editorial-source-watchdog/route.test.ts`.
- **Approach:**
  1. Bearer `CRON_SECRET` guard and `maxDuration` export, per the `agent-reconcile` cron pattern.
  2. Fetch trailing-24h and trailing-7-day editorial arrivals by `created_at` (id + sources only); count sourced with the KTD1 test in app code.
  3. Alarm rules exactly per R4 (both daily arms plus the 7-day slow-burn arm); a failed query files the could-not-measure alert (KTD3) and exits.
  4. `reportOpsAlert` returns inserted / bumped / reopened and merges context on bump/reopen instead of replacing it (test: a bump preserves the stored issue id); each firing run then reconciles the Linear link per KTD4 — file if never filed, reopen if closed while firing, retry recorded failures — under a static per-kind dedupe key.
  5. `LINEAR_API_KEY` is provisioned production-environment-only with the minimum Linear permissions (create/update issues on the Engineering team) and is never logged or echoed.
- **Patterns to follow:** `agent-reconcile` route shape; `reportOpsAlert` call in `src/lib/agent/durable/reconciler.ts:431`.
- **Technical design (directional):** exact Linear GraphQL operations (auth header, issueCreate, state change) come from linear.app/developers at implementation time.
- **Test scenarios:**
  - Covers AE4. 10 arrivals, 3 sourced → sourcing-drop alert raised, Linear filed on first insert.
  - Covers AE10. 2 arrivals, 0 sourced → no alarm of either kind.
  - Covers AE5. 0 arrivals → zero-ingest alert.
  - Healthy day (≥5 arrivals, ≥80% sourced) → no alarm.
  - Covers AE6. Same condition next day on an unresolved alert → occurrence bump, stored issue id preserved, no second Linear ticket; ticket manually closed while the alarm persists → reopened on the next run; day-1 filing failure → retried and filed on day 2.
  - Covers AE11. Four low-volume days with mostly unsourced arrivals → the 7-day slow-burn arm fires.
  - Query failure → could-not-measure alert, not a sourcing alarm.
  - Linear API failure → ops alert still present, failure recorded in `context`, cron exits 200.
  - Missing/wrong bearer token → 401.
- **Verification:** deployed cron triggered once by hand with the secret; observe the correct arm fire against live data (during ENG-351 the zero-ingest arm firing IS the pass).

---

## Verification Contract

| Gate | Command / check | Proves |
|---|---|---|
| Unit + integration tests | `npm run test:run` (full run — covers `src/**` and the top-level `__tests__/` tree) | U1–U5 test scenarios, both test trees |
| Build | `npm run build` | dead-component deletion is clean; route exports valid |
| Migration | hand-apply the refusal-log migration, then probe table existence and grants both ways on prod | U4 schema and access posture live |
| Live search smoke | prod: keyword matching only legacy unsourced rows → 0 results + excluded count | R1 end-to-end |
| Watchdog smoke | manual cron trigger with `CRON_SECRET`; verify the correct arm against live data | R4/R5 end-to-end, including Linear round-trip once |
| Post-ship query | count content_outputs created after deploy whose backing editorial article is unsourced | Success criterion 1 |

Caveats: exclude any `.claude/worktrees/*` copies from grep-based checks (stale-worktree poisoning); a red `main` is a stop-the-line condition — compare failing test names against `main` before proceeding.

---

## Definition of Done

- All five units landed with their test scenarios green in the full `npm run test:run`.
- Refusal-log migration applied and verified on prod.
- Watchdog live on its schedule with one observed correct run (a healthy no-alarm day, or the correct arm firing during ENG-351).
- The ops-alert → Linear round-trip proven once end-to-end (ticket visible on the Engineering board with issue id stored in the alert).
- Success-criterion-1 query returns zero post-ship violations.
- No abandoned experimental code left in the diff.
- ENG-298 carries the written decision (drift, not policy), a link to this plan, and a closing verification comment.
- The R6 two-week report — a committed post-ship follow-up of this plan — is scheduled with its date; the report itself is not a ship-blocking item.
