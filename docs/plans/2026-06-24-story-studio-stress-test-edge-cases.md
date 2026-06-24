---
title: Story Studio — Edge-Case & Stress-Test Plan
date: 2026-06-24
status: ready-to-execute
tags: [story-studio, stress-test, edge-cases, bugs, qa]
---

# Story Studio Stress-Test Plan

Derived from a 5-agent code audit (render pipeline / credits / state-sync / motion
boards / content-scale). Findings are triaged by **confidence**:
- **CONFIRMED** — verified against code, real bug.
- **HIGH** — strong code evidence, very likely real; verify while testing.
- **MEDIUM** — plausible; needs a repro to confirm.
Each item: user scenario · code anchor · suspected bug · test steps.

> **FIXED 2026-06-24:** A1, A2, A3 (motion-board staleness cascade — board now reset
> on prompt edit, keyframe regen, and reference change), B1 (status poll now carries
> `motion_board_status`/`url`), and F1 (bulk-board button skips shots with no
> `video_prompt`). The remaining items below are still open / repro-to-confirm.

---

## A. Edit-after-generate (cascade staleness) — the biggest cluster

**A1. CONFIRMED — Editing a shot's motion prompt orphans its board status.**
`shots/[id]/route.ts:97` clears `motion_board_url`/`path` on `videoPrompt` edit but
NOT `motion_board_status`. Status stays `'ready'` with a null URL → `refreshKey`
(Step6Shots) never changes → board card shows stale; bulk "Generate boards" filter
(`status in none/failed`) won't offer it. **Fix:** also set `motion_board_status:'none'`.
Test: generate board → edit video_prompt → board image gone but no re-gen offered.

**A2. HIGH — Regenerating a keyframe does NOT invalidate the motion board.**
`shots/[id]/keyframe/route.ts` writes a new keyframe but never touches
`motion_board_*`. The board was conditioned on the OLD keyframe image
(`generate-shot-motion-board.ts:75`), so render uses a misaligned pose guide.
Test: gen keyframe A → gen board → regen keyframe → render; board still reflects A.

**A3. HIGH — Changing a shot's references does NOT invalidate the motion board.**
`shots/[id]/references/route.ts` calls `staleKeyframeIfMaterialized()` but there's no
`staleMotionBoard*`. Board keeps old character/environment guidance.
Test: attach Hero ref → gen board → swap to Villain → board still Hero-biased.

> A1–A3 share one root cause: **motion boards have no staleness cascade.** A clean
> fix is a `staleMotionBoardIfMaterialized()` (reset `motion_board_status→'none'`,
> null the url/path) called from the same sites that stale the keyframe
> (prompt edit, keyframe regen, reference change, visual-style change).

**A4. MEDIUM — Editing a beat/scene while downstream shots are mid-render.**
Stale cascade marks shots stale, but an already-submitted render keeps going
(submit blocks stale at claim time, but in-flight jobs don't cancel). Confusing:
"outdated" badge on a shot that's actively rendering.
Test: render a shot → edit its beat → observe badge vs in-flight render.

---

## B. Concurrency / multi-tab / double-submit

**B1. CONFIRMED (root) — Board completion never reaches the live poll.**
`episodes/[id]/status/route.ts:27` omits `motion_board_status`. The status poll is the
only cross-tab/closed-tab sync; without the field, a board that completes out-of-band
(other tab, or after the POST response is lost) shows an infinite spinner — the same
class as the keyframe stale-spinner we already hit. **Fix:** add `motion_board_status`
(and `motion_board_url`) to the status SELECT + the `useEpisodeStatus` merge.
Test: two tabs → bulk-gen boards in tab A → tab B never updates the board cards.

**B2. HIGH — No CAS on the motion-board POST → concurrent bulk + per-shot double-charge.**
`shots/[id]/motion-board/route.ts` POST has no compare-and-swap claim (the keyframe
route does). Bulk pool + a manual "Regen" on the same shot both call
`generateShotMotionBoard` → two charges, last-write-wins.
Test: click bulk "Generate boards" → immediately "Regen" one of the in-flight shots →
check `credit_transactions` for 2 deducts on that shot.

**B3. HIGH — Two tabs each submit a render reading `rendering:1` → 3 concurrent.**
The per-tab poll loop decides "can I submit the next queued shot?" from its own
snapshot; the render submit has a per-USER slot check but two tabs can both pass it in
the same window. Brief race, real credit spend.
Test: 10 queued shots, two tabs, watch active count exceed 2.

**B4. MEDIUM — Scene-edit 409 conflict can soft-lock autosave.**
On a 409 the surface adopts the server scene copy but may not clear the queued dirty
delta / refresh `expectedUpdatedAt`, so the next autosave 409s again.
Test: two tabs edit the same scene description; watch one tab 409-loop.

**B5. MEDIUM — Canvas mount fetch clobbers recent Wizard writes.**
`fetchEpisodeState` on mount guards against in-flight edits (`busyIds`) but not writes
that just landed; a slow fetch can overwrite newer shot state.
Test: queue renders in Wizard, immediately switch to Canvas on a throttled network.

---

## C. Credit deduct/refund on failure

**C1. HIGH — Motion-board hard timeout leaves `generating` + a charge.**
`generate-shot-motion-board.ts` sets `'generating'`, then `generateMotionBoard`
deducts. A Vercel hard-timeout (not a throwable) skips both my `catch` (→failed) and
the inner self-refund → stuck `generating`, credit gone. Retry may double-charge.
Test: force a >300s hang mid-board; check status + ledger; retry and re-check.

**C2. HIGH — End-keyframe "credit refunded" message when it didn't refund.**
`shots/[id]/end-keyframe/route.ts:~97-105` throws on a post-gen DB-save failure and
returns a 502 that says "credit refunded", but only `generateStoryImage` self-refunds
its own failures — a save-failure path isn't refunded.
Test: succeed the image, fail the shot UPDATE; verify ledger has no refund.

**C3. MEDIUM — Partial-batch re-render double-charges completed shots.**
Batch render pre-checks total balance once; if it 402s mid-batch and the user refills
+ re-renders, already-charged shots may be charged again (no per-shot "already paid"
guard at the batch level).
Test: 5 shots, enough credits for 3; render-all; refill; render-all again; sum charges.

**C4. MEDIUM — Bulk keyframe/board 402 mid-pool leaves partial state + "failed" with no detail.**
A 402 in the pool-of-3 marks shots `failed` indistinguishably from real failures; no
"insufficient credits, refill and retry" affordance.
Test: low balance, click "Generate all keyframes" with N > affordable.

---

## D. Render queue at scale / orphaning

**D1. HIGH — Orphan-heal 5-min cutoff vs legit board wait (now mitigated, re-verify).**
With board gen removed from the render path (today's fix) the claim→gen-row window is
~seconds, so this should no longer fire — but re-verify the heal doesn't fail a
legitimately-slow submit. Test: batch-render 20 shots; confirm zero "interrupted".

**D2. HIGH — drainPendingJobs throws mid-batch (no per-row try/catch).**
`drain-pending-jobs.ts` loops without an inner try/catch; one unexpected provider error
aborts the whole drain run (recovered next 60s tick, but a visible backlog).
Test: make one queued job's provider call throw a non-429 5xx; watch the rest stall a tick.

**D3. MEDIUM — Re-render of an in-flight shot detaches its gen row.**
Batch render nulls `video_generation_id` to force re-render; an old still-processing gen
becomes orphaned (completes with no shot to notify).
Test: re-render a shot that's mid-`processing`; track the old gen row's fate.

---

## E. Long-content / generation limits (the 18–22 min screenplay case)

**E1. HIGH — Sequential storyboard generation times out for many scenes.**
Storyboard generates scenes sequentially (continuity-aware); at ~maxDuration=300s and
~slow LLM calls, 8+ scenes can be killed mid-loop and return partial as success → user
renders scenes that were never storyboarded.
Test: 8-scene episode → POST storyboard → inspect for missing scenes after ~300s.

**E2. MEDIUM — Beat duration scaling floors to the 4s minimum / wastes budget.**
Over-budget beat sheets are scaled by 240/total then `Math.floor`'d; multiple beats can
collapse toward the 4s floor or sum a few seconds under 240. Content shorter than shown.
Test: paste a ~48k-char idea; sum returned beat durations vs 240.

**E3. MEDIUM — Beat-schema (max 60s) vs shot clamp (4–15s) silent truncation.**
A manually-edited 60s beat yields a 15s shot — 45s dropped with no warning.
Test: PATCH a beat to 60s → storyboard → shot is 15s.

**E4. MEDIUM — Degenerate input (<3 beats) → opaque 502.**
A 5-word idea may yield 1–2 beats; zod `min:3` rejects with an unhelpful error.
Test: idea = "A man wakes up" → POST beats.

**E5. MEDIUM — Per-instance in-memory rate limit is bypassable on serverless.**
LLM-call rate limit is an in-memory Map per Vercel instance; concurrent requests spread
across instances bypass it.
Test: 50 concurrent POST /beats from one user; count how many pass.

---

## F. Motion-board pre-gen specific (today's feature)

**F1. HIGH — Bulk "Generate boards" targets shots with no `video_prompt`.**
`Step6Shots.tsx:61` `boardPending` and `StoryWizard` `generateAllMotionBoards` filter on
approved + status, NOT `!!video_prompt`. Those shots 409 ("no motion prompt") and get
marked `failed`. **Fix:** add `&& s.video_prompt` to both filters.
Test: a scene whose shot has an empty video_prompt → count shows it → bulk → it "fails".

**F2. MEDIUM — `'ready'` status doesn't guarantee the file still exists.**
The asset-GC cron deletes orphaned `ai-generated-images` (>24h, unreferenced); a board's
file can vanish while `status='ready'`. Render bridge fails silently → board-less render.
Test: gen board → delete its storage object → render → confirm silent board-less render.

**F3. LOW — Closed-tab cron render now renders board-less if no board was pre-gen'd.**
Intended (decision: render proceeds without a board), but worth confirming it's silent,
not erroring. Test: queue a shot with no board, close tab, let cron drain.

---

## Suggested execution order
1. **Fix the two CONFIRMED bugs first** (A1, B1) — they're from today's work and cheap.
2. Then the A-cluster cascade (A2/A3 via a shared `staleMotionBoard` helper) and F1.
3. Concurrency (B2/B3) and credit (C1/C2) need instrumented repro — highest user-trust impact.
4. Content-scale (E) matters specifically for the long-screenplay use case.

## Notes on confidence
Agent findings were code-grounded hypotheses; A1 and B1 are verified. One agent claim
("stale shots still render") was checked and is FALSE (submit-shot-render:63 blocks
stale). Treat HIGH/MEDIUM items as "repro to confirm", not yet-confirmed defects.
