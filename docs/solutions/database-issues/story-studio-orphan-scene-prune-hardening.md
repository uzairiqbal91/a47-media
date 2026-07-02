---
title: Story Studio orphan-scene prune — hardening a destructive delete against data loss
date: 2026-07-03
category: docs/solutions/database-issues/
module: Story Studio
problem_type: database_issue
component: database
symptoms:
  - "Good scenes (script text, shots) could be hard-deleted on a beat re-shape from ordinary LLM output"
  - "A 500 on the beat_sheet save left the episode with the old sheet but scenes already deleted"
  - "Concurrent re-shapes could prune + save against different beat sets, diverging sheet vs scenes"
root_cause: logic_error
resolution_type: code_fix
severity: high
related_components:
  - "src/app/api/story-studio/episodes/[id]/beats/route.ts"
  - "src/lib/story-studio/restale-episode.ts"
  - "src/lib/api/advisory-lock.ts"
tags:
  - story-studio
  - orphan-scene-prune
  - destructive-delete
  - advisory-lock
  - atomicity
  - data-loss
  - code-review
---

# Story Studio orphan-scene prune — hardening a destructive delete against data loss

## Problem
Story Studio's `pruneOrphanScenes` — a **hard `DELETE` on `story_scenes`** added in PR #292 to trim scenes that no longer map to a beat after a beat-sheet re-shape — was wired into `POST /api/story-studio/episodes/[id]/beats` in a way that could **permanently destroy a user's scene rows (script text, shot prompts, approvals, and cascade-deleted shots)** rather than just leaving a recoverable orphan. It is the only sanctioned `story_scenes` delete, so getting it wrong had no other safety net. Caught in code review before merge, not in production.

## Symptoms
- On a beat re-shape, good scenes (with their edited scripts / rendered shots) could vanish — the exact "missing scene" gap the PR set out to fix, now caused by the fix itself.
- A `500` from the `beat_sheet` save could leave the episode with the OLD beat sheet but scenes already deleted (sheet references scenes that no longer exist).
- Two concurrent re-shapes (double-click, or a 502 retry fired while the first 280s LLM call was still in flight) could prune + save against two different beat sets, leaving the persisted sheet referencing scenes the other request deleted.

## What Didn't Work
The PR's first (audited, well-reasoned) implementation still had three latent data-loss paths:

1. **Prune ran BEFORE the save, non-atomically.** Order was `restaleEpisode → resetEpisodeNarration → pruneOrphanScenes (DELETE) → save beat_sheet`, four separate PostgREST calls, no transaction. If the save failed, scenes were already gone under a sheet that was never updated. The code comment claimed "the steps are idempotent, so a retry re-converges" — **false for the prune**: a one-way DELETE is not idempotent, and a retry issues a fresh, nondeterministic LLM beat set, never restoring the deleted rows.
2. **The delete keep-set trusted raw model output.** `keepSceneNumbers = beats.map(b => b.beatNumber)`, where `beatNumber` is only zod-validated `z.number().int().positive()` — nothing forced a contiguous `1..N`. `pruneOrphanScenes` deletes every scene whose `scene_number` is not in the keep-set, so an ordinary LLM renumber/gap/duplicate (`[2,3,4,5,6]`, `[1,2,3,5,6,7]`) would delete good, fully-rendered scenes. This triggers on normal model nondeterminism, not a crash. Before this PR a renumber only created a recoverable orphan; the PR elevated it to hard data loss.
3. **No concurrency guard on a now-destructive route.** The sibling destructive routes (`narration`, `reference-regen`) are deliberately `withAdvisoryLock`-wrapped; `POST /beats` was not, so interleaved re-shapes could diverge sheet vs scenes.

## Solution
Three surgical fixes in `beats/route.ts` (+ helper), verified with `npx tsc --noEmit` clean:

**1 — Canonicalize model beat numbers to a contiguous 1..N by position** (right after validation, before mapping/prune):
```ts
const { digest, beats } = validated.data
// scene_number = beatNumber is a positional 1:1 mirror; the model only guarantees
// `positive int`. Force 1..N so the prune keep-set is always [1..N] and can only trim
// the true tail — a renumber/gap/dupe can no longer delete good scenes.
beats.forEach((b, i) => { b.beatNumber = i + 1 })
```
This also fixes duplicate-`beatNumber` upsert collapse (two beats sharing a number would map to one scene).

**2 — Run the destructive prune only AFTER the beat_sheet save succeeds**, and **3 — wrap the whole cascade+save in an advisory lock** (`withAdvisoryLock`, `story-beats:${id}`, 409 on contention):
```ts
const serviceClient = await createServiceClient()
const lock = await withAdvisoryLock(serviceClient, hashLockKey(`story-beats:${id}`), async () => {
  // Non-destructive cascade BEFORE the save (drain-worker safety: dequeue queued renders
  // so a still-`queued` shot can't fire against not-yet-staled downstream).
  let cascade: RestaleCounts
  try {
    cascade = await restaleEpisode(serviceClient, id)
    await resetEpisodeNarration(serviceClient, id)
  } catch (cascadeError) { return { ok: false as const, status: 500, error: '…' } }

  const { error: saveError } = await supabase.from('story_episodes')
    .update({ beat_sheet: beatSheet, current_step: /* … */ }).eq('id', id).eq('publisher_id', user.id)
  if (saveError) return { ok: false as const, status: 500, error: '…' }

  // Prune ONLY AFTER the sheet is persisted — the DELETE is one-way (not idempotent),
  // so keying it to the now-authoritative saved sheet means a save failure can never
  // strand scenes under a stale sheet. Worst case on prune failure is a lingering orphan
  // (recoverable, self-heals next re-shape), never a deleted scene the sheet references.
  try {
    await pruneOrphanScenes(serviceClient, id, beats.map(b => b.beatNumber))
  } catch (pruneError) { return { ok: false as const, status: 500, error: '…' } }

  return { ok: true as const, cascade }
})
if (!lock.acquired) return NextResponse.json({ error: 'Beats are already regenerating…' }, { status: 409 })
if (!lock.result.ok) return NextResponse.json({ error: lock.result.error }, { status: lock.result.status })
return NextResponse.json({ beatSheet, cascade: lock.result.cascade })
```
Note the deliberate split: the **non-destructive** restale/dequeue stays *before* the save (drain-worker safety — a queued render must not fire against the new sheet before downstream is staled); only the **destructive** prune moves *after*.

Minor supporting fixes: exported `VIDEO_BUCKET` from `archive-storage.ts` and reused it in `restale-episode.ts` (was a re-declared `'ai_videos'` magic string that had to stay in sync); logged the previously-swallowed `story_shots` select error in `pruneOrphanScenes` (a lookup failure silently un-archived shot media); dropped the now-redundant `expectedSceneCount` prop in `Step3Script` (derive from `expectedSceneNumbers.length`).

## Why This Works
Each fix closes a distinct data-loss path:
- **Canonicalization** removes trust in model output: the keep-set is now a pure function of beat *count* (`[1..N]`), so the prune is mathematically incapable of deleting anything but the tail beyond the new count.
- **Delete-after-save** makes the destructive step depend on the durable success of the non-destructive one. The DELETE is keyed to a sheet that is already persisted, so the two can never disagree; the only remaining failure mode (prune throws after save) degrades to a recoverable orphan — the pre-PR behavior — not data loss.
- **Advisory lock** (a PostgREST-pool-safe row-lease, not `pg_advisory_lock`) serializes the destructive cascade+save per episode, so last-writer-wins produces a consistent sheet-vs-scenes state instead of an interleaved one.

Verified at the DB level: `story_shots.scene_id` is `ON DELETE CASCADE` (composite FK `(scene_id, episode_id)`, migration `20260612`), and `story_shot_references.shot_id` cascades too, so deleting a scene cleanly removes its shots and references with no FK violation.

## Prevention
When adding a destructive `DELETE` to any Story Studio (or similar generate) route, apply these three load-bearing rules — also captured in `CLAUDE.md` under "Orphan-scene prune on beat re-shape":

1. **Never trust model-assigned identifiers as a delete keep-set.** If `scene_number = beatNumber` is a positional 1:1 mirror, force it (`beats.forEach((b, i) => b.beatNumber = i + 1)`) before it drives a delete. The model only promises the zod shape (`positive int`), not contiguity or uniqueness.
2. **Order destructive operations AFTER the authoritative save, never before.** A one-way DELETE keyed to un-persisted state can strand rows if the save fails. Non-destructive/idempotent steps (CAS restale, dequeue) may run before the save when there's a reason (drain-worker safety); a hard delete may not. Don't claim "idempotent, retry re-converges" for a path that contains a DELETE. (Same spine as the archive-move reorder — see Related.)
3. **Advisory-lock any route that mutates destructively**, matching the sibling routes (`narration`, `reference-regen`) — `withAdvisoryLock(client, hashLockKey('story-<op>:' + id), work)`, 409 on contention. Use the row-lease helper (`src/lib/api/advisory-lock.ts`), never session-scoped `pg_advisory_lock` (leaks under PgBouncer — see Related).

Code-review guardrail: any diff that introduces a `.delete()` / `DELETE` on a `story_*` table should be checked for all three. There are no automated tests over these routes, so `npx tsc --noEmit` + a review pass focused on the destructive path is the gate.

## Related Issues
- [`story-studio-archive-delete-best-effort-guarding.md`](../runtime-errors/story-studio-archive-delete-best-effort-guarding.md) — the destructive-op-ordering precedent on the same feature: archive-moves reordered to run *after* the committed row delete and guarded. Same spine as rule #2.
- [`supabase-advisory-lock-leak-postgrest-pgbouncer-row-lease-2026-05-12.md`](../integration-issues/supabase-advisory-lock-leak-postgrest-pgbouncer-row-lease-2026-05-12.md) — the canonical explanation of the `withAdvisoryLock` row-lease primitive (why it is not `pg_advisory_lock`). Rule #3's lock relies on it.
- [`supabase-lease-migration-not-deployed-clients-generate-409-2026-05-12.md`](../integration-issues/supabase-lease-migration-not-deployed-clients-generate-409-2026-05-12.md) — deployment caveat: the lease RPC must be applied in prod or every locked route 409s. This route now depends on it.
- [`story-studio-seam-routing-seedance-face-aware-motion-board.md`](../integration-issues/story-studio-seam-routing-seedance-face-aware-motion-board.md) and [`story-studio-node-canvas-settings-inspector.md`](../integration-issues/story-studio-node-canvas-settings-inspector.md) — prior art for the `restaleEpisode` cascade and the sibling advisory-locked mutation routes.
- GitHub: no tracking issue — this was a pre-merge code-review hardening on PR #292, not a reported production incident.
