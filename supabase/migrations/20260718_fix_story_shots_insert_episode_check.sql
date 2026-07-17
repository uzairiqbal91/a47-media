-- #365 — story_shots_insert RLS had an always-true self-comparison.
--
-- The INSERT WITH CHECK contained `sc.episode_id = sc.episode_id` (a column
-- compared to itself → always true), so the intended episode/scene consistency
-- cross-check did NOTHING. The predicate was meant to assert that the shot's
-- declared episode_id matches the episode_id of the scene it links to, i.e.
-- `sc.episode_id = story_shots.episode_id`. Own-row confinement still held via
-- `auth.uid() = publisher_id` + `sc.publisher_id = auth.uid()` + `sc.id = scene_id`,
-- so this is an integrity bug (a user could insert a shot claiming episode Y while
-- linking a scene from episode X), not a cross-user leak.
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
