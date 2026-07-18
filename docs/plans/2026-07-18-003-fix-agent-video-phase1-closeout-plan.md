---
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
execution: code
product_contract_source: ce-plan-bootstrap
title: "fix: Close the agent-video free-render window (#383) + Phase 1 close-out"
type: fix
date: 2026-07-18
origin: docs/plans/2026-07-18-001-priority-backlog-v2.md
tracks: [383, 380, 382, 381, 369, 350, 361]
---

# fix: Close the agent-video free-render window (#383) + Phase 1 close-out

## Summary

Transformation Phase 1 (agent-native video) shipped and is live in prod (PR #378 + #379). The PR #379 review deferred a tail of hardening work that sits on a path **already generating paid content**. This plan closes that tail, ship-ordered:

1. **#383 (drop-everything hotfix, own PR, first)** — a billing free-render window. All three video-render sites insert the `ai_video_generations` row as `status='pending'` (which the shared drain cron will submit to the provider) **before** `deduct_credits` runs. A crash — or the 60s drain cron landing in that window — produces an uncharged provider render. Fix: **deduct-first** (operator-chosen, migration-free) at all three sites.
2. **#380 / #381 / #382 (follow-up PR)** — a `stitching` staleness watchdog, a failed-scene retry path, and the route-level tests the new agent-video routes never got.
3. **#369 (verify & close)** — free-form format intent is already implemented (PR #373); prove it end-to-end and close the issue.
4. **#350 / #361 (filler)** — delete a dead publish fallback and fold the onboarding gate into the workspace actor resolver.

**Product Contract preservation:** N/A — bootstrap plan sourced from the priority backlog, no upstream `ce-brainstorm` contract.

---

## Problem Frame

**#383 — the money bug (confirmed in code this session).** In all three sites the ordering is: insert `ai_video_generations {status:'pending'}` → link the row to the section/shot → `deduct_credits`. The shared `drainPendingJobs` (`src/lib/ai/drain-pending-jobs.ts:107`) selects **any** row with `status='pending'` and CAS-claims it to `processing` before the paid provider call, with **no charged-state check**. It runs on its own 60s cron *and* is called inline by concurrent requests. So the window between the `pending` insert and the `deduct_credits` return is a real free-render window: the row can be submitted to the provider before (or instead of) being charged.

Three affected sites (verified):
- `src/lib/agent/video/render-scenes.ts` → `submitScene` (multi-scene agent video). Inserts pending (line 326), links via `onGenerationLinked` (line 346), then deducts (line 348). **Does not pass `p_dedupe_id`.**
- `src/lib/agent/video/submit-single-scene.ts` (single-scene agent video). Inserts pending (line 115), then deducts with `p_dedupe_id=genRow.id` (line 134).
- `src/lib/story-studio/submit-shot-render.ts` → `submitShotRender` (Story Studio, used by the per-shot route AND the `story-shot-queue` cron). Inserts pending (line 208), links (line 231), then deducts (line 236). **Does not pass `p_dedupe_id`.**

**Fix — deduct-first (operator decision, migration-free).** `deduct_credits(…, p_dedupe_id uuid)` writes the dedupe key to a dedicated `credit_transactions.dedupe_id` column (verified via `pg_get_functiondef`) — **no FK**, so a pre-generated UUID is a valid dedupe key before any row exists. `refundVideoCredits` is idempotency-keyed on `p_video_gen_id` (a dedicated column), so it reverses a charge even when the gen row was never inserted. New ordering per site: pre-generate `genId` → `deduct_credits(p_dedupe_id=genId)` → insert row with `id=genId, status='pending'` → refund(genId) if the insert fails. The `pending` row is now never visible to the drain until after the charge has committed. Residual (operator-accepted): a sub-millisecond crash window between deduct and insert errs toward **overcharge** (house-safe), strictly better than today's free render.

**#380 — `stitching` can strand forever.** `triggerStitch` (`src/lib/agent/video/stitch.ts:61`) marks the item `video_status='stitching'` then POSTs the Railway worker, which PATCHes `completed` when done. If the worker restarts between accept and PATCH, the item is stuck at `stitching` — the drain cron only reconciles `['storyboarding','rendering']` (`src/app/api/cron/agent-video-drain/route.ts:59`). No timestamp exists to detect staleness.

**#381 — no failed-scene retry.** `needsSubmit` (`render-scenes.ts:93`) never re-submits a `failed` scene, and `approve-render` 409s once the item is `rendered`. The review fixed the *stall* (a charge-failed scene now terminalizes) but there is no way to retry just the failed scene(s).

**#382 — zero route tests.** `approve-render`, `agent-video-drain`, `scene`, and `reorder` have no tests; their auth/gate/actor behaviour is unprotected against regression.

**#369 — done, not closed.** `generate_full_pipeline` now takes a `modality` selector + a free-form `format` string (`src/lib/agent/tool-definitions.ts:67-83`), so "long form post" reaches `Blog Post Long`. Needs an end-to-end confirmation + issue close.

**#350 / #361 — small correctness.** The publish route's legacy `else` branch queries `runs.eq('id', co.id)` (should be `co.run_id`) → always null → always 403 (`src/app/api/content-feed/[id]/publish/route.ts:73`); self-serve was retired in #354, so the branch is dead. And `requireOnboarded` is an opt-in second call a future route can forget — fold it into `resolveWorkspaceActor`.

---

## Key Technical Decisions

- **KTD1 — #383 fix is deduct-first, not charging-status.** Operator-chosen. Ships today with no hand-run migration and no change to the shared drain's blast radius (Story Studio + AI Videos). The alternative (a non-drainable `charging` status + a stale-claim sweeper) is fully symmetric but needs a status-CHECK migration and a shared-drain change — rejected for the hotfix; not scheduled as a follow-up unless the residual window proves to matter.
- **KTD2 — the multi-scene site (`render-scenes.ts`) needs a pre-link claim, not a bare deduct-first.** Its cross-tick reclaim (`needsSubmit` re-submits a `submitted` section with no `generation_id`) is coupled to insert-first ordering. Naive deduct-first there would let a crash between deduct and insert leave a `submitted`, id-less section that the next tick re-submits → **double charge**. Fix: set `sections[i].generation_id = genId` (persisted, under the lock) *before* the deduct, so a reclaim sees the claim and never creates a second charge; compensate (`refund(genId)` + null the id + mark failed) on any failure. See U3.
- **KTD3 — pass `p_dedupe_id=genId` at all three sites.** Two sites omit it today; deduct-first makes the pre-generated id the natural dedupe key, closing same-attempt double-charge defensively.
- **KTD4 — #380 uses `runs.metadata.agent_video.stitchStartedAt`.** `content_outputs` has no `updated_at`; `runs.metadata.agent_video` already exists (holds `aspectRatio`/`visualStyle`). Stamp the stitch-start there; the watchdog reverts `stitching → rendering` after a bounded window so `reconcileAgentVideoScenes` re-triggers. No schema change.
- **KTD5 — PR grouping.** PR A = U1–U4 (#383 hotfix, ship first). PR B = U5–U7 (#380/#381/#382). PR C (or folded into B) = U9–U10 (#350/#361). U8 (#369) is a verification + issue-close, rides with any PR.

---

## High-Level Technical Design

Deduct-first ordering (all three sites), and where the free-render window closes:

```mermaid
sequenceDiagram
    participant R as Render site
    participant C as deduct_credits
    participant G as ai_video_generations
    participant D as drainPendingJobs (shared cron)
    Note over R: genId = randomUUID()
    R->>C: deduct_credits(p_dedupe_id=genId)
    alt insufficient credits
        C-->>R: raise → 402 (no row, nothing to clean up)
    else charged
        R->>G: insert { id: genId, status:'pending' }
        alt insert fails
            R->>C: refundVideoCredits(genId)  %% idempotent, no row needed
            R-->>R: return failed
        else inserted
            R->>D: drainPendingJobs (row now safe to submit)
            D->>G: CAS pending→processing → provider
        end
    end
    Note over R,D: 'pending' is never visible to D until AFTER the charge commits
```

Multi-scene claim ordering (U3 only — the extra pre-link vs the two simple sites):

```mermaid
flowchart TD
    A[pre-claim section: render_status=submitted] --> B[genId = randomUUID]
    B --> C[section.generation_id = genId; writeSections under lock]
    C --> D[deduct_credits p_dedupe_id=genId]
    D -->|fail| E[refund genId · null generation_id · mark failed]
    D -->|ok| F[insert ai_video_generations id=genId status=pending]
    F -->|fail| E
    F -->|ok| G[narration · drain]
    C -.crash before F.-> H[reconcile: generation_id set, gen row missing → after grace: refund idempotent + requeue]
```

---

## Implementation Units

### U1. #383 deduct-first — single-scene agent video (reference implementation)

- **Goal:** Close the free-render window in `submitSingleScene`; establish the deduct-first shape the other two sites mirror.
- **Tracks:** #383
- **Dependencies:** none (do first — simplest, no cross-tick reclaim).
- **Files:** `src/lib/agent/video/submit-single-scene.ts`, `src/lib/agent/video/__tests__/submit-single-scene.test.ts`
- **Approach:** Pre-generate `genId = crypto.randomUUID()`. Call `deduct_credits(p_publisher_id, p_amount, p_description, p_related_id:null, p_dedupe_id:genId)` **before** the insert; on the insufficient-credits raise return 402 (no row created — no cleanup). Then insert the row with explicit `id: genId, status:'pending'`. If the insert fails, `refundVideoCredits(serviceClient, genId, actorUserId, creditCost, 'render job insert failed')` and return 500. Keep the per-user advisory lock, the hourly cap count, and the inline `drainPendingJobs` exactly as-is (drain still runs after the row exists). Remove the now-redundant post-insert deduct + its cancel-on-failure branch.
- **Patterns to follow:** existing lock/cap structure in this file; `refundVideoCredits` usage in `submit-shot-render.ts`.
- **Test scenarios:**
  - Happy path: deduct is called before the insert; the inserted row carries `status='pending'` and the pre-generated id; `drainPendingJobs` called once.
  - Insufficient credits: `deduct_credits` raises → returns 402, **no** `ai_video_generations` insert happens.
  - Insert failure after successful deduct: `refundVideoCredits` called with `genId`; returns 500; no orphaned charge.
  - Regression (the bug): assert no code path inserts a `pending` row before `deduct_credits` resolves (order assertion on the mocked client call sequence).
  - Hourly cap still enforced inside the lock (unchanged behaviour).

### U2. #383 deduct-first — Story Studio `submitShotRender`

- **Goal:** Same fix in the Story Studio per-shot render (used by the interactive route AND the `story-shot-queue` cron).
- **Tracks:** #383
- **Dependencies:** U1 (mirror its shape).
- **Files:** `src/lib/story-studio/submit-shot-render.ts`, new `src/lib/story-studio/__tests__/submit-shot-render.test.ts` (create if absent)
- **Approach:** Keep the CAS shot-claim (`video_status → rendering`), the bucket-bridge/route/optimize steps, and the `try/catch` compensation. Move the charge ahead of the gen-row insert: pre-generate `genId`; `deduct_credits(p_dedupe_id:genId)` after routing but before the insert; insert with `id:genId, status:'pending'`; keep linking `story_shots.video_generation_id = genId`. On insert failure after deduct, refund + the existing shot compensation (`video_status:'none'`). Pass `p_dedupe_id:genId` (the file's stale comment about `related_run_id` conflates params — `p_dedupe_id` is FK-free; correct the comment). Preserve the outer `catch` refund (idempotent) for post-charge throws.
- **Patterns to follow:** U1; the existing charge-fail and outer-catch compensation already in this file.
- **Test scenarios:**
  - Happy path: charge precedes insert; shot linked to the pre-generated gen id; drain called.
  - CAS claim lost (already rendering) → 409, no charge, no insert.
  - Insufficient credits → 402, shot reset to `none`, no gen row.
  - Insert failure after deduct → refund(genId) + shot `none`; 500.
  - Post-charge throw (e.g. drain throws) → outer catch refunds (idempotent) + shot `failed`.
  - Regression: no `pending` insert before `deduct_credits`.

### U3. #383 deduct-first — multi-scene `render-scenes.ts` (with pre-link claim)

- **Goal:** Close the window in `submitScene` **without** introducing a double-charge via the cross-tick reclaim (KTD2).
- **Tracks:** #383
- **Dependencies:** U1.
- **Files:** `src/lib/agent/video/render-scenes.ts`, `src/lib/agent/video/__tests__/render-scenes.test.ts`
- **Approach:** In `submitScene`, pre-generate `genId`. **Before** the deduct, set the section's `generation_id = genId` via the existing `onGenerationLinked(genId)` callback (persists `sections[i].generation_id` under the held lock) so `needsSubmit` returns false immediately and no later tick re-submits. Then `deduct_credits(p_dedupe_id:genId)`; then insert the row with `id:genId, status:'pending'`. On deduct or insert failure: `refundVideoCredits(genId)` (idempotent — safe even if the deduct never landed; verify `refund_credits` no-ops when there is no matching prior deduction, see Deferred), null the section `generation_id`, patch `render_status:'failed'`, and (for insufficient credits) keep the existing `stopForCredits` break. Add a reconcile heal in `reconcileAgentVideoScenes`: a section with `generation_id` set but **no** gen row (`!gen`) — currently only marks `allSettled=false` (line 533) — should, after a grace window, `refundVideoCredits(genId)` + reset (`generation_id=null`, `render_status='queued'`) so the scene re-renders instead of wedging `rendering` forever. Keep `SCENES_PER_RENDER_CALL`, the advisory lock, and the CDN re-sync untouched.
- **Execution note:** Get the reclaim/double-charge invariant right first — add a failing test that simulates "deduct succeeded, insert crashed, next tick runs" and prove it does **not** double-charge before refactoring the ordering.
- **Patterns to follow:** the existing `onGenerationLinked` pre-link; U1/U2 deduct-first shape; the existing charge-fail patch at line 354.
- **Test scenarios:**
  - Happy path: per scene, `generation_id` set → deduct → insert(pending); order asserted.
  - Reclaim safety (the KTD2 trap): a section pre-linked with `genId` is never re-submitted by a second `renderApprovedScenes` pass → exactly one charge.
  - Deduct fails (insufficient) mid-batch → that scene `failed`, `generation_id` nulled, batch breaks on credits, prior scenes unaffected.
  - Insert fails after deduct → refund(genId), scene `failed` + requeued, no free render.
  - Reconcile heal: section has `generation_id` but the gen row is missing past the grace window → refund idempotent + scene reset to `queued`; item does not wedge in `rendering`.
  - Regression: no `pending` insert before `deduct_credits` in `submitScene`.

### U4. #383 — cross-site charge-once regression suite

- **Goal:** A shared assertion that the free-render window is closed everywhere and stays closed.
- **Tracks:** #383
- **Dependencies:** U1–U3.
- **Files:** the three `__tests__` files above (extend), optional shared helper `src/lib/ai/__tests__/_charge-order.ts`
- **Approach:** A reusable mock-Supabase order-recorder that fails the test if an `ai_video_generations` insert with `status:'pending'` is recorded before the `deduct_credits` RPC call, applied to all three sites. Documents the invariant so a future refactor can't silently reopen the window.
- **Test scenarios:** covered by U1–U3; this unit is the shared harness + one explicit "ordering invariant" test per site.
- **Verification:** `npx vitest run src/lib/agent/video src/lib/story-studio/__tests__/submit-shot-render.test.ts` green; manual read confirms no site inserts pending pre-charge.

### U5. #380 — `stitching` staleness watchdog

- **Goal:** Recover an item stranded at `stitching` by a worker restart.
- **Tracks:** #380
- **Dependencies:** none (independent of #383).
- **Files:** `src/lib/agent/video/stitch.ts`, `src/app/api/cron/agent-video-drain/route.ts`, `src/lib/agent/video/__tests__/stitch.test.ts`
- **Approach:** In `triggerStitch`, when marking `video_status='stitching'`, also stamp `runs.metadata.agent_video.stitchStartedAt = now()` (merge into existing `agent_video` metadata; do not clobber `aspectRatio`/`visualStyle`). Add a recovery leg to the drain cron: a separate query for `content_outputs` where `video_status='stitching'`, `content->>kind = AGENT_VIDEO_STORYBOARD_KIND`, joined to `runs`, whose `stitchStartedAt` is older than a bounded window (e.g. `STITCH_STALE_MS`, ~10 min > the worker's max job time); revert those to `video_status='rendering'` so the existing reconcile leg re-triggers `triggerStitch` next tick. Clear/refresh `stitchStartedAt` on revert to avoid immediate re-flap.
- **Patterns to follow:** the cron's existing scoped-query + per-item isolation; `markAwaitingStitch` in `stitch.ts`.
- **Test scenarios:**
  - `triggerStitch` stamps `stitchStartedAt` and preserves sibling `agent_video` metadata.
  - Watchdog reverts a `stitching` item older than the window → `rendering`; a fresh `stitching` item is left alone.
  - Reverted item is picked up by the reconcile leg and re-triggers stitch (integration-style with a stubbed worker).
  - Non-agent `stitching` rows (other kinds) are not touched.

### U6. #381 — failed-scene retry path

- **Goal:** Let a user retry only the failed scenes of a `rendered` item.
- **Tracks:** #381
- **Dependencies:** U3 (shares `render-scenes.ts` reclaim semantics — land after the hotfix).
- **Files:** `src/lib/agent/video/render-scenes.ts`, `src/app/api/w/[workspaceId]/video/[id]/approve-render/route.ts`, the workspace video review UI component (Step-6-equivalent — locate the "failed render" copy the review added), `src/lib/agent/video/__tests__/render-scenes.test.ts`
- **Approach:** Add a retry entry (a param to `renderApprovedScenes`, e.g. `retryFailed:true`, or a small sibling) that, under the render lock, requeues failed scenes: `render_status:'failed' → 'queued'`, clear `generation_id` and `error`, then run the normal submit loop. Allow `approve-render` to accept a re-approval of a `rendered` item **only** when ≥1 scene is `failed` (still 409 for a clean `rendered`/`stitching`/`completed` item). Surface a "Retry failed scenes" affordance in the review UI next to the existing "re-render failed — showing your previous render" copy. Keep the server-side approval re-check.
- **Patterns to follow:** `needsSubmit`/pre-claim in `render-scenes.ts`; the approve route's existing gate.
- **Test scenarios:**
  - Re-approve a `rendered` item with 1 failed + 2 completed scenes → only the failed scene requeues and re-renders; completed scenes untouched (no re-charge).
  - Re-approve a clean `rendered` item (no failed scenes) → 409.
  - Re-approve a `stitching`/`completed` item → 409.
  - Requeue clears `generation_id`/`error` and does not double-charge the previously-completed scenes.
  - Actor on retry is `run.publisher_id` (not the approver).

### U7. #382 — route-level tests (approve-render, cron, scene, reorder)

- **Goal:** Lock in the auth/gate/actor behaviour of the agent-video routes.
- **Tracks:** #382
- **Dependencies:** U6 (approve-render behaviour changes there — write these tests against the post-U6 gate).
- **Files:** new `__tests__` beside each route: `src/app/api/w/[workspaceId]/video/[id]/approve-render/`, `.../scene/`, `.../reorder/`, and `src/app/api/cron/agent-video-drain/`
- **Approach:** Follow the repo's existing route-test conventions (mock Supabase + `resolveWorkspaceActor`). Cover the matrix the issue enumerates.
- **Test scenarios:**
  - **approve-render:** unauthorized actor → 401/403; already `rendering`/`stitching`/`rendered` (clean) → 409; non-storyboard kind → 400; happy path calls `renderApprovedScenes` with `actorUserId = run.publisher_id` (not the approver).
  - **agent-video-drain:** missing/wrong `CRON_SECRET` bearer → 401 with no render/reconcile calls; valid token drives the scoped query (`storyboarding`/`rendering` + the new `stitching` watchdog leg from U5).
  - **scene:** `review_status` approved/published → 409; draft/pending_review → 200 mutation; out-of-range index / empty prompt → 400.
  - **reorder:** review-gate 409; non-permutation payload → 400.

### U8. #369 — verify free-form format intent end-to-end, then close

- **Goal:** Prove "long form post" reaches `Blog Post Long` and close the issue.
- **Tracks:** #369
- **Dependencies:** none.
- **Files:** `src/lib/agent/__tests__/agent-tools.test.ts` (or the nearest existing agent-tools test), no product change expected.
- **Approach:** Add a test asserting the tool schema exposes a free-form `format` (not the old 5-enum for generation) and that the server resolution path can reach `Blog Post Long` for a long-form request. If the test passes, close #369 with a pointer to PR #373; if it exposes a residual gap, file the gap and keep #369 open.
- **Test scenarios:**
  - `generate_full_pipeline` accepts a free-form `format` string alongside `modality` (schema assertion).
  - A "long form post" intent resolves to `Blog Post Long` (or the intended long spec), not the 40–220-word `Text Post`.

### U9. #350 — delete the dead publish fallback (filler)

- **Goal:** Remove the always-403 legacy self-serve branch.
- **Tracks:** #350
- **Dependencies:** none.
- **Files:** `src/app/api/content-feed/[id]/publish/route.ts`
- **Approach:** Self-serve was retired in #354; every `content_output` now has a workspace. Remove the dead `else` branch (the `runs.eq('id', co.id)` lookup) and keep the workspace-actor + `requireOnboarded` gate as the only path. **Guard:** before deleting, confirm no live `content_outputs` row lacks a `client_workspace_id` on the publish path (quick prod count); if any exist, gate the removal or backfill first.
- **Test scenarios:** publish for a workspace content output still gated by actor + onboarding; the removed branch has no remaining callers (grep). `Test expectation: light` — mostly deletion.

### U10. #361 — fold `requireOnboarded` into `resolveWorkspaceActor` (filler)

- **Goal:** Make the onboarding gate un-forgettable by a side-effecting route.
- **Tracks:** #361
- **Dependencies:** none.
- **Files:** `src/lib/workspace/resolve-workspace-actor.ts`, callers of `requireOnboarded`
- **Approach:** Add an opt-in `requireOnboarded` mode to `resolveWorkspaceActor` (e.g. a param that returns the gate result inline) so a route gets the actor and the onboarding check in one call, defense-in-depth. Keep the standalone `requireOnboarded` export for existing callers; migrate the side-effecting routes to the folded call. Do not change the gate's semantics.
- **Test scenarios:**
  - Actor resolution with the onboarding option returns the gate for a not-onboarded workspace and passes for an onboarded one.
  - Existing standalone `requireOnboarded` callers unaffected.

---

## Scope Boundaries

**In scope:** #383 (all three sites, deduct-first), #380, #381, #382, #369 (verify+close), #350, #361.

### Deferred to Follow-Up Work
- **charging-status + sweeper** (the symmetric #383 alternative) — only if the deduct-first residual overcharge window proves to matter in practice; needs a status-CHECK migration + shared-drain change.
- **`rendering`-staleness watchdog** (sibling to #380's `stitching` watchdog) — the U3 reconcile heal covers the specific "generation_id set, gen row missing" wedge; a general rendering-staleness sweep is not in this sprint.
- Everything else in the priority backlog (#346 graphics, #343/#344 brand model, #316 runtime, #370 wizard retirement) — separate phases/plans.

---

## Risks & Dependencies

- **R1 — U3 double-charge trap (KTD2).** The highest-risk change. Mitigation: the pre-link claim + the explicit reclaim-safety test written first (U3 execution note).
- **R2 — `refund_credits` when no prior deduction landed** (U3 heal path). Must confirm `refund_credits` no-ops (does not over-credit) when there is no matching deduction for the `p_video_gen_id`/publisher. Verify against the RPC body before relying on the heal; if it over-credits, gate the heal on "a deduction transaction for genId exists."
- **R3 — shared surfaces.** `submit-shot-render.ts` is used by the interactive route AND the `story-shot-queue` cron; `drainPendingJobs` is shared by Story Studio + AI Videos. The deduct-first change is confined to the three submit sites and does not alter the drain, so blast radius stays contained — but run the full `vitest` suite, not just the touched files.
- **R4 — no schema changes** in this plan (operator decision). If any unit is tempted toward a migration, stop and re-confirm — the hotfix's value is shipping without operator-apply coupling.

---

## Verification Contract

- **#383 (PR A):** `npx vitest run src/lib/agent/video src/lib/story-studio` green, including the U4 ordering-invariant tests. Manual: read all three sites and confirm the `pending` insert is strictly after `deduct_credits`. Optional live smoke in berita ks: submit a single agent scene and confirm exactly one `credit_transactions` deduction per `ai_video_generations` row (no `pending` row without a matching charge).
- **#380:** unit tests green; live: force a `stitching` row's `stitchStartedAt` into the past and confirm the next drain tick reverts it to `rendering` and re-stitches.
- **#381:** unit tests green; live: fail one scene (e.g. insufficient credits on one), then use the retry affordance and confirm only that scene re-renders and re-charges once.
- **#382:** the four route test files green.
- **#369:** the format-intent test green; issue closed with the PR #373 pointer (or the gap filed).
- **#350/#361:** suite green; publish still gated; grep confirms no dead-branch callers.

## Definition of Done

- All three #383 sites are deduct-first with `p_dedupe_id=genId`; the free-render window is closed and covered by a regression test per site (PR A merged first, independently).
- The `stitching` watchdog, failed-scene retry, and the four route tests are landed (PR B).
- #369 verified and closed; #350/#361 landed (PR B or C).
- Full `vitest` suite green; no schema migration introduced.
