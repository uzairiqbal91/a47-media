---
title: "Reel Flashes 'ready' Mid-Generation — Empty-Array DB Default Defeats the Null-Check Guard"
category: logic-errors
tags: [ugc-reels, status-resolution, postgres-default, null-check, race-condition, faceless, guard-never-fires, producer-contract, silent-failure, retired-subsystem]
module: UGC Reel Generator
symptom: "Faceless reel briefly shows 'ready' (with no b-roll) while b-roll is still generating"
root_cause: "broll_generation_ids DEFAULTs to '{}' (empty array, non-null), so the `col !== null` guard was always true and never fired"
date: 2026-07-07
status: resolved
severity: medium
---

# Reel Flashes 'ready' Mid-Generation — Empty-Array DB Default Defeats the Null-Check Guard

> **The code cited below is no longer in the tree.** UGC Reels was retired (`AGENTS.md`) and
> `src/lib/reel/**` and `src/app/api/reels/**` have since been removed; only the `ugc_reels` table
> and one legacy read in `src/app/api/media-library/route.ts` remain. Read every path here as
> history — recover it from `ccd2c816`, the fix commit. Do not confuse it with
> `src/lib/clip-reel/**`, which is a different, live feature. The lesson in **Prevention** is what
> survives the subsystem, and it has since recurred outside the database.

## Problem

A `faceless` UGC reel could transiently resolve to `ready` **while its b-roll was still generating** — the UI would briefly show a "finished" reel (Review button, copy-prompt) with no b-roll, then snap back to `generating`.

## Symptoms

- A status poll (`GET /api/reels/[id]`) returns `status: 'ready'` while `broll_generation_ids` is still empty and the b-roll clips do not exist yet.
- The row is then overwritten back to `generating_assets` a moment later → a visible **flicker to "ready"**.
- Observed live as a reel showing `ready` with `broll_generation_ids` null (`array_length` returns NULL for `'{}'`) and zero clips.

## What Didn't Work

An earlier fix (R8.1) added a guard intended to prevent exactly this: `resolveReelStatus` would stay `generating_assets` while b-roll was "still submitting", using a `brollIdsWritten` flag the route computed as:

```ts
// src/app/api/reels/[id]/route.ts — the DEFEATED guard
brollIdsWritten: reel.broll_generation_ids !== null
```

It looked correct but **never fired**. The Postgres column defaults to an empty array, not null:

```sql
broll_generation_ids  uuid[]  NOT NULL  DEFAULT '{}'::uuid[]
```

Supabase returns `'{}'` as `[]` in JS, and `[] !== null` is **always `true`** — so `brollIdsWritten` was always true, `brollStillSubmitting` was always false, and the guard was a silent no-op. For a `faceless` reel, `presenterReady = !!voice_audio_path` becomes true right after VO synthesis (mid-build), so the resolver returned `ready` with an empty b-roll list, and the CAS (which claimed terminal from `['deriving','generating_assets']`) persisted it.

## Solution

Gate `ready` on the **authoritative lifecycle signal** — the status itself — and tighten the CAS as a second layer.

```ts
// src/lib/reel/submit-reel.ts — resolveReelStatus
// BEFORE: const brollStillSubmitting = expectedBrollCount > 0 && !input.brollIdsWritten
const brollStillSubmitting = expectedBrollCount > 0 && reel.status === 'deriving'
```

```ts
// src/app/api/reels/[id]/route.ts — CAS: claim terminal ONLY from generating_assets
// BEFORE: .in('status', ['deriving', 'generating_assets'])
.eq('status', 'generating_assets')
```

The `brollIdsWritten` input was removed entirely (it was misleading dead weight).

This holds because `processReelGeneration` keeps the reel at `deriving` through the **entire** build (derive → VO → b-roll) and only sets `generating_assets` **atomically with writing `broll_generation_ids`** at the very end:

```ts
// step 4 (end of processReelGeneration): the two happen together
await serviceClient.from('ugc_reels').update({
  broll_generation_ids: brollGenerationIds,
  status: 'generating_assets',
}).eq('id', reelId)
```

## Why This Works

`deriving` **definitionally** means "assets not fully submitted yet" — so a poll must never resolve a `deriving` reel to a terminal state (its own `catch` handles `deriving → failed`). Once the status is `generating_assets`, `broll_generation_ids` is guaranteed populated, so the resolver's per-clip checks are meaningful. All three `ready` criteria are now evaluated at the right time:

1. **All assets submitted** — `status !== 'deriving'` (+ CAS from `generating_assets`).
2. **Presenter/VO done** — avatar completed+reuploaded / `voice_audio_path` set.
3. **Every b-roll clip terminal** — none pending.

## Prevention

- **A guard against "nothing" must be written against how the PRODUCER spells nothing.** Here the producer is Postgres and the spelling is fixed by the column's DB `DEFAULT`: a `DEFAULT '{}'` / `DEFAULT '[]'` makes `col !== null` useless — an empty array is not null. Use `col.length > 0`, a **lifecycle/status signal**, or a genuinely nullable column with no default. The general shape is that the contract naming the spelling of absence lives in a *different artifact from the guard* — a DDL default, a schema or ORM default, or a prompt instructing a model to write a phrase — so the guard reads correctly and still never fires. Open that artifact before trusting an emptiness check.
- **Prefer lifecycle STATE over asset-list presence to decide "done."** The `deriving → generating_assets` transition is set atomically with the work completing, so it's a trustworthy "submitted" signal; an array's emptiness is not.
- **Test with the real mid-generation state, not the happy path.** The fix's regression test models `status: 'deriving'` + VO done + empty b-roll list and asserts `generating_assets` (not `ready`):

```ts
// src/lib/reel/__tests__/submit-reel.test.ts
it('does NOT flash ready while still deriving (VO done, b-roll not yet submitted)', () => {
  const resolved = resolveReelStatus({
    reel: reelRow({ status: 'deriving', reel_format: 'faceless',
      voice_audio_path: 'u1/reel-vo/reel-1.wav', reel_spec: specWith(2, 'faceless') }),
    avatarRow: null, brollRows: [], brollGenerationIds: [],
  })
  expect(resolved.status).toBe('generating_assets')
})
```

## Related

- The paper-explainer format (which reuses `ugc_reels`) deliberately resolves its status in a **separate** `paperStatusResponse` (returns early before `resolveReelStatus`) — its cutsheet has `cuts`, not `segments`, so the UGC resolver would both flash it ready and crash `applyBrollFallback`. Same lesson: don't reuse a resolver whose invariants your format doesn't hold.
- [`an-empty-string-guard-never-fires-when-the-prompt-tells-the-model-to-say-it-in-words.md`](an-empty-string-guard-never-fires-when-the-prompt-tells-the-model-to-say-it-in-words.md) — the same mechanism with a model as the producer (ENG-568, PR #828): a prompt told the model to write `(no spoken words)`, so `if (!transcript)` could never fire and a silent clip became a cited source. Fixed with a predicate matching the producer's spelling, the same move as `col.length > 0` here.
- The `CLAUDE.md` › "UGC Reels + Paper-Explainer" ready-gate rule this doc used to cite no longer exists; `AGENTS.md` now records the retirement instead.
