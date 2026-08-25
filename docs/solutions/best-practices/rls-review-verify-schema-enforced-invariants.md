---
title: "Check the constraint layer before flagging (or fixing) an RLS consistency arm"
date: 2026-07-18
category: best-practices
module: story_studio_rls
problem_type: best_practice
component: database
severity: medium
applies_when:
  - "reviewing or authoring an RLS policy whose WITH CHECK is meant to enforce parent-child consistency (e.g. episode/scene pairing)"
  - "a review finding claims a policy 'only covers INSERT, not UPDATE' or similarly describes a missing enforcement arm"
  - "multiple independent reviewers corroborate the same missing-invariant finding on a table with composite foreign keys"
related_components:
  - story_studio
  - row_level_security
  - code_review
tags: [rls, composite-foreign-keys, code-review, postgres, story-studio, false-positive]
---

# Check the constraint layer before flagging (or fixing) an RLS consistency arm

## Context

PR #376 fixed issue #365: the `story_shots_insert` RLS policy carried an always-true self-comparison — `sc.episode_id = sc.episode_id` — where it meant to assert `sc.episode_id = story_shots.episode_id`, so the policy's episode/scene consistency arm enforced nothing.

During the multi-agent review of that PR (internal review-agent passes — no GitHub-recorded reviews exist on #376), two **independent** reviewers (security + correctness lenses) corroborated a P2 at confidence 75 each: "consistency is enforced on INSERT only — `story_shots_update`'s WITH CHECK is publisher-only, so a crafted PostgREST PATCH can re-point a shot at a mismatched episode/scene pair." Under cross-reviewer-agreement rules that promoted to an anchor-100 finding. The PR's own body and migration header made the same overstated claim about the pre-fix state: "a user could insert a shot claiming episode Y while linking a scene from episode X."

An adversarial reviewer refuted both, and an independent validator confirmed the refutation: **a composite foreign key has enforced the invariant at the schema level since the table was created**, on every verb. The corroborated P2 was dropped, the migration header was rewritten to defense-in-depth framing, and PR #376 merged (2026-07-18).

The miss ran deeper than the review (session history): neither the session that *discovered* #365 nor the session that *authored* the fix ever inventoried `pg_constraint`. The discovery session derived the correct predicate by analogy to the sibling `story_scenes_insert` policy; the fix session even ran a 163/163 data-consistency probe across all existing shots — and read the result only as "the tightened predicate rejects no legitimate rows," never asking *why* the data was already perfectly consistent. A zero-mismatch probe on a supposedly unenforced invariant is itself a symptom that some layer is enforcing it. The "integrity hole" severity framing was carried unchallenged from first mention to merge.

## Guidance

**Before flagging — or writing — an RLS arm that asserts parent-child consistency, check whether a composite FK already enforces it.** FKs are re-validated whenever an UPDATE changes the referencing columns (standard Postgres semantics), so a composite FK covers INSERT *and* UPDATE with no policy text at all.

The constraint layer that made the "hole" impossible, from `supabase/migrations/20260612_create_story_studio_tables.sql:113-116`:

```sql
FOREIGN KEY (scene_id, episode_id)
  REFERENCES story_scenes (id, episode_id) ON DELETE CASCADE,
FOREIGN KEY (episode_id, publisher_id)
  REFERENCES story_episodes (id, publisher_id) ON DELETE CASCADE
```

backed by `UNIQUE (id, episode_id)` on `story_scenes` (same file, line 59 — the referenced key that makes the composite FK legal), with `scene_id`/`episode_id`/`publisher_id` all `NOT NULL` (lines 85-87 — which also kills any `MATCH SIMPLE` NULL bypass, the one classic composite-FK escape hatch). The FK exists identically in the prod schema dump (`supabase/baseline/0001_public_schema.sql:6753`). A shot claiming episode Y while linking a scene of episode X has therefore **always** been rejected — with `23503`, on INSERT and on a PATCH that re-points either column. That is why `story_shots_update`'s publisher-only WITH CHECK needs no consistency arm and was left untouched.

The RLS arm was still fixed and **kept as defense-in-depth** (`supabase/migrations/20260718_fix_story_shots_insert_episode_check.sql` — its "Blast radius" header carries the corrected framing). When you keep an arm that overlaps an FK, the regression test **must assert the exact error code**, because both layers reject the same forged row: a test accepting "any failure" stays green via the FK's `23503` even if the policy regresses. From `__tests__/integration/rls-smoke.test.ts` ("story_shots_insert episode consistency — the self-comparison is gone (#365)"):

```ts
// ...the policy now fails a forged insert at
// RLS (42501), and asserting that exact code (not the FK's 23503) is what pins the
// corrected predicate: if the self-comparison ever comes back, the FK still fires
// and this test goes red on the error code.
...
expect(err).not.toBeNull()
expect(pgErrorCode(err)).toBe('42501')
```

Pair it with the positive case (the suite's second test inserts a *consistent* shot and expects success) — the storyboard route inserts shots via the user's RLS client, so a tightened predicate that rejects legitimate rows would break every generation.

## Why This Matters

- **Corroboration is not correctness.** Two reviewers at 75 each promoted to anchor-100 — but both had pattern-matched the same surface shape ("EXISTS consistency check on INSERT, missing on UPDATE") without looking one layer down. Independent reviewers who share a blind spot corroborate the blind spot.
- **The FK layer is invisible in the policy text.** Reading `pg_policies` (or the baseline's `CREATE POLICY` block) alone, the UPDATE policy genuinely *looks* under-constrained. Nothing in a policy references the constraints that already hold; you must go read `pg_constraint`/the table DDL. This is why this class of false finding will recur — the evidence that refutes it lives in a different file/section than the evidence that suggests it.
- **The miss nearly cost a prod migration.** Acting on the anchor finding would have meant authoring, reviewing, hand-applying, and both-ways-proving an unnecessary `story_*` policy change against production (this repo's story_* DDL is manual-run — every migration is operator time), plus the review cycles already burned refuting it.
- **The flip side bit the PR itself**: the fix's own body/migration header claimed a live integrity hole that never existed. Overstated blast radius in a security fix is its own defect — it miscalibrates future readers about what the FK layer does and doesn't cover.
- **A clean data probe is evidence about enforcement, not just safety** (session history): "all 163 rows already consistent" was treated purely as ship-safety validation. On an invariant believed to be unenforced, perfect consistency should have triggered the question "what has been keeping this consistent?" — whose answer was the FK.

## When to Apply

- **Reviewing an RLS finding of the form "consistency enforced on verb X but not verb Y"** — first check whether a composite FK (plus the required UNIQUE on the parent and NOT NULLs on the referencing columns) already enforces the invariant on all verbs.
- **Authoring an RLS policy with an EXISTS parent-consistency check** — decide explicitly whether it's the *only* enforcement (no FK → the arm is load-bearing, needs UPDATE coverage too) or defense-in-depth over an FK (arm may stay INSERT-only; say so in the migration header).
- **Deciding whether a consistency arm is redundant** — redundant-but-kept is a legitimate choice (RLS fails earlier, with 42501, before the row is even attempted), but frame it as such; don't claim it closes a hole.
- **Writing RLS regression tests where FK and RLS overlap** — assert the specific error code (`42501` for RLS, never a bare rejects/throws), and include the positive-path insert that mirrors the real route's shape.

## Examples

**Wrong claim (the corroborated P2, and PR #376's original framing):**

> "story_shots_update's WITH CHECK is publisher-only, so a crafted PostgREST PATCH can re-point a shot at a mismatched episode/scene pair." / "a user could insert a shot claiming episode Y while linking a scene from episode X."

**Corrected framing (the merged migration header, `20260718_fix_story_shots_insert_episode_check.sql`):**

> "There was NO live integrity hole. The composite FK `story_shots_scene_id_episode_id_fkey` — `(scene_id, episode_id) REFERENCES story_scenes (id, episode_id)`, both columns NOT NULL — has enforced episode/scene consistency at the schema level since 20260612, on INSERT and UPDATE alike (which is also why `story_shots_update` needs no matching arm). This fix aligns the POLICY with its stated intent — defense-in-depth, and a forged insert now fails at RLS (42501) before the FK."

**The check to run before believing either claim** (policy text alone is not enough — query both layers):

```sql
-- What the policies actually say
SELECT policyname, cmd, qual, with_check
FROM pg_policies WHERE tablename = 'story_shots';

-- What the constraint layer already enforces (the part invisible in policies)
SELECT conname, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conrelid = 'public.story_shots'::regclass AND contype = 'f';
-- -> story_shots_scene_id_episode_id_fkey FOREIGN KEY (scene_id, episode_id)
--    REFERENCES story_scenes(id, episode_id)  => consistency holds on every verb
```

If the composite FK is there (and the referencing columns are NOT NULL), a "missing WITH CHECK consistency arm" is a defense-in-depth nice-to-have at most — not a P-anything integrity hole.

## Related

- [story-studio-camera-move-guard-stale-migration-claim-and-verb-copy-trap](../security-issues/story-studio-camera-move-guard-stale-migration-claim-and-verb-copy-trap.md) — sibling lesson from the same module: probe the actual Postgres state before trusting a claim, even one several parties agree on.
- [supabase-schema-baseline-postgres-integration-test-harness](../database-issues/supabase-schema-baseline-postgres-integration-test-harness.md) — the real-Postgres harness the 42501-pinning regression test runs on.
- [server-managed-column-guard-must-cover-every-write-verb](../security-issues/server-managed-column-guard-must-cover-every-write-verb.md) — the verb-coverage discipline this finding pattern-matched against; load-bearing there because *no* FK backstops those columns, which is exactly the distinction this doc is about.
- GitHub issue #365 (closed — the self-comparison bug), PR #376 (the fix + corrected framing). Adjacent open work on the same table, different mechanism: issue #364 (`motion_board_status` trigger coverage).
