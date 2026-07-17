-- #365 — story_shots_insert RLS had an always-true self-comparison.
--
-- The INSERT WITH CHECK contained `sc.episode_id = sc.episode_id` (a column
-- compared to itself → always true), so the intended episode/scene consistency
-- cross-check did NOTHING. The predicate was meant to assert that the shot's
-- declared episode_id matches the episode_id of the scene it links to, i.e.
-- `sc.episode_id = story_shots.episode_id`. Own-row confinement still held via
-- `auth.uid() = publisher_id` + `sc.publisher_id = auth.uid()` + `sc.id = scene_id`.
--
-- Blast radius (corrected during PR #376 review): there was NO live integrity hole.
-- The composite FK story_shots_scene_id_episode_id_fkey — (scene_id, episode_id)
-- REFERENCES story_scenes (id, episode_id), both columns NOT NULL — has enforced
-- episode/scene consistency at the schema level since 20260612, on INSERT and UPDATE
-- alike (which is also why story_shots_update needs no matching arm). A mismatched
-- shot was always rejected with 23503. This fix aligns the POLICY with its stated
-- intent — defense-in-depth, and a forged insert now fails at RLS (42501) before the
-- FK — rather than closing an exploitable gap.
--
-- The storyboard route inserts shots via the USER's RLS client, so this policy is
-- exercised by real generation — the fix must not reject legitimate inserts.
-- Verified 2026-07-18 against prod BEFORE this change: all 163 story_shots rows have
-- shot.episode_id = scene.episode_id (0 mismatched, 0 orphan scenes), so the
-- corrected predicate rejects zero legitimate rows and cannot break generation.
--
-- APPLIED to prod 2026-07-18 via MCP with explicit operator authorization
-- (overriding the usual story_* hand-run convention for this one-line RLS fix).
-- Proven both ways under forged JWT claims in rolled-back transactions:
--   forged INSERT (shot.episode_id != its scene's episode_id) → 42501 (blocked),
--   consistent INSERT (shot.episode_id = its scene's episode_id) → passes RLS.

alter policy story_shots_insert on public.story_shots
  with check (
    (auth.uid() = publisher_id)
    and exists (
      select 1
      from public.story_scenes sc
      where sc.id = story_shots.scene_id
        and sc.episode_id = story_shots.episode_id
        and sc.publisher_id = auth.uid()
    )
  );
