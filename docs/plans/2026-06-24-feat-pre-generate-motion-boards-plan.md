---
title: Pre-generate Motion Boards (decouple board gen from render submit)
date: 2026-06-24
status: built (2026-06-24) — button-only pre-gen + render-proceeds-without-board

## Implementation status (2026-06-24)
BUILT with the approved decisions (button-only pre-gen; render proceeds if a board
isn't ready):
- `motion_board_status` column (`none/generating/ready/failed`) + backfill migration
  (Ken runs `20260624_add_story_motion_board_status.sql`).
- `generateShotMotionBoard` stamps generating→ready/failed; state route + SSR page
  SELECT the status; DELETE resets it.
- **"Generate motion boards (N)" button** in Step 6 (client pool of 3, mirrors
  Generate-all-keyframes), per-shot `MotionBoard` re-fetches via `refreshKey`.
- **`submitShotRender` no longer generates the board inline** — it consumes an
  existing board or renders without one. This removes the slow GPT Image 2 call from
  the render critical path / orphan window. Render cost UI dropped the +1.

DEFERRED (not needed given the two decisions): auto-gen on keyframe approval, and a
server-side board-drain cron pass (render proceeds without a board, so there's no
hard dependency that needs a closed-tab safety net for boards).
tags: [story-studio, motion-board, render, performance, reliability]
components:
  - src/lib/story-studio/submit-shot-render.ts
  - src/lib/story-studio/generate-shot-motion-board.ts
  - src/lib/story-studio/drain-queued-shots.ts
  - src/components/story-studio/Step5Storyboard.tsx
  - supabase/migrations
related_features: [story-studio]
---

# Pre-generate Motion Boards

## Problem (root cause of the "Render was interrupted before it started" failures)

Today `submitShotRender()` **auto-generates the motion board inline**, AFTER the
CAS claim (`queued`→`rendering`) but BEFORE the generation row is inserted
(`submit-shot-render.ts` lines 101–119). The board is a GPT Image 2 call (~2–3 min).
That puts a 3-minute image gen inside the **unrecoverable orphan window** (shot is
`rendering` with no gen row yet). If the function is killed there — `maxDuration`
timeout, deploy, crash — the orphan-heal finds no gen row and marks the shot
*"Render was interrupted before it started."* It also serializes a user's submits
behind each 3-min board (the board runs inside the per-user advisory lock), and
stalls the drain cron (it submits shots sequentially, each paying the board cost).

Immediate mitigation already shipped: bumped render route + drain cron `maxDuration`
120→300. That stops the *timeout* case but leaves the architecture fragile (the slow
board is still in the critical path + orphan window).

## Goal

Make **render-submit fast and crash-safe** by generating motion boards as a
**separate, proactive step** so the board already exists by render time. Render then
only *consumes* an existing board — no GPT Image 2 in the submit path, orphan window
shrinks to milliseconds, the per-user lock is held for ~1s not ~3min, and the cron
drains cleanly.

Board-first is preserved: every shot still renders WITH its board — we just generate
it earlier instead of lazily mid-render.

## Design

### 1. Status column (enables progress + concurrency guard)
Add `motion_board_status` to `story_shots`: `none | queued | generating | ready | failed`
(default `none`; legacy rows with a `motion_board_path` backfill to `ready`). Today
only `motion_board_url`/`path` exist (null = none) — no in-progress/failed state, so
the UI can't show "generating", can't retry cleanly, and two surfaces can double-gen.

### 2. Proactive generation triggers (two, complementary)
- **On keyframe approval** — when a shot's keyframe flips to `approved`
  (`PATCH /shots/[id]` approveKeyframe path), set `motion_board_status='queued'` if
  the shot has a motion prompt + no board. A drain (below) generates it in the
  background. By render time the board is usually `ready`.
- **"Generate all motion boards" button** in Step 5 (mirrors the new "Generate all
  keyframes" button) — explicit pre-gen for shots whose board is `none`/`failed`,
  client-side concurrency pool of 3 (GPT Image 2 is slow + the route has no server
  concurrency guard). Gives the user control + a visible cost (N credits).

### 3. Board drain (closed-tab safety net)
Extend the existing `drainStoryShots` (or a sibling pass) to pick up
`motion_board_status='queued'` shots and generate them with the per-user budget,
mirroring the shot-render drain. Reuses the `story-shot-queue` cron (already 300s).
A board gen that times out leaves status `queued` (not `generating`) so the next tick
retries — never orphans.

### 4. Render-submit consumes, never generates
In `submitShotRender()`:
- **Remove** the inline `generateShotMotionBoard` block (lines 101–119).
- If `motion_board_status='ready'` → bridge + use it (current behavior, fast).
- If not ready → **proceed without a board** (best-effort, matches today's failure
  semantics) OR **block with 409 "motion board still generating"**. Recommend:
  proceed without — the board is an enhancement, not a hard requirement, and gating
  render on it reintroduces a dependency. Pre-gen makes "not ready at render" rare.

### 5. UI gating (Step 5 + Step 6)
- Per-shot: show board state (queued/generating/ready/failed) on the existing
  motion-board card; the manual Generate/Regen button stays.
- Render button copy: surface "N motion boards still generating" as a soft note (not
  a hard block), so the user knows boards are warming up.

## Phases

| Phase | Scope | Independently shippable |
|---|---|---|
| 1 | `motion_board_status` column + backfill migration (Ken runs); status set/read in `generateShotMotionBoard` + motion-board route | yes |
| 2 | Board drain pass in `drainStoryShots` + enqueue on keyframe approval | yes (boards pre-gen in background) |
| 3 | "Generate all motion boards" button in Step 5 (+ per-shot status display) | yes |
| 4 | Remove inline board gen from `submitShotRender`; render consumes `ready` board only | yes — the actual fix; do LAST so boards are reliably pre-gen'd first |

## Migration (Ken runs manually)
```sql
-- 20260624_add_story_motion_board_status.sql
ALTER TABLE story_shots
  ADD COLUMN IF NOT EXISTS motion_board_status text NOT NULL DEFAULT 'none';
-- backfill existing boards to ready
UPDATE story_shots SET motion_board_status = 'ready'
  WHERE motion_board_path IS NOT NULL AND motion_board_status = 'none';
-- (no CHECK constraint — keep it free-text like render_model, per project pattern)
```

## Cost / tradeoffs
- Boards are **1 credit + ~2–3 min each** (GPT Image 2). Pre-generating a 20-shot
  episode = 20 credits + ~20–30 min wall at concurrency 3. Same total cost as today
  (render already pays it) — just moved earlier and made visible.
- Pre-gen on approval spends the credit before the user commits to rendering that
  shot. Mitigation: only enqueue on approval if the project setting opts in, or rely
  on the explicit "Generate all boards" button instead of auto-on-approval. **Open
  question — see below.**
- Net win: render-submit drops from ~3 min to ~seconds; no more orphaning; cron
  drains the queue; per-user lock no longer held for minutes.

## Open questions
1. **Auto-gen on approval vs button-only?** Auto-on-approval = boards always ready,
   but spends credits on shots the user might not render. Button-only = explicit
   control, but render can still hit "board not ready." Recommend **button-only +
   background drain for what's queued**, no silent auto-spend. Confirm with Ken.
2. **Render with no board: proceed or block?** Recommend proceed (best-effort), keep
   board an enhancement. Confirm.
3. Keep the small "move board before CAS claim" hardening as an interim (Phase 0)
   until Phase 4 lands? It de-risks the orphan window cheaply in the meantime.

## Relationship to the shipped maxDuration fix
The 120→300 bumps (render route + cron) are the stop-gap. This plan is the durable
fix: once Phase 4 lands, the render path no longer does slow image gen, so the 300s
budget is comfortable and a board-gen crash can never orphan a render.
