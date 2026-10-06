-- ENG-691 — Studio media stays private, and leftover public writes are closed.
--
-- Apply through the Supabase SQL editor on staging (tizwxetsanhgrwuzldim) first.
-- Production (cfsktcwxalknmohpuocg) is Haris's job when promoting staging to main.
-- A git merge does not run this file. Do not run it against production from an agent.
--
-- Do not move this into supabase/migrations/: the replay harness has no storage schema.
--
-- Before applying, dump storage.buckets.public and pg_policies for these buckets.
-- Staging before-shot (6 Oct 2026): ai_videos and ai-generated-images were already
-- public=false with no SELECT policy. Still open: hero-images authenticated INSERT
-- on any path, podcasts INSERT/UPDATE granted to public, anon r2v_refs on
-- video_gen_A47, and leftover infographics policies.
--
-- Stays public on purpose (ENG-588): hero-images SELECT, podcasts SELECT, A47.
-- Voice and chat buckets are already private and are not touched.

-- Studio buckets. Re-running the old image script must not undo this.
UPDATE storage.buckets
SET public = false
WHERE id IN ('ai_videos', 'ai-generated-images');

DROP POLICY IF EXISTS "Public read access for ai_videos" ON storage.objects;
DROP POLICY IF EXISTS "Public read for ai-generated-images" ON storage.objects;

-- Phase 0. Hero and body images are uploaded with the service role, which
-- bypasses storage RLS. Keep public SELECT so Mission Control stills stay shareable.
DROP POLICY IF EXISTS "Authenticated users can upload hero images" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can upload infographics" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can update infographics" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users can delete infographics" ON storage.objects;
DROP POLICY IF EXISTS "Public read access for infographics" ON storage.objects;

-- Podcasts stay world-readable. Writes were named service-role but granted to
-- public with only a bucket check. No app path uploads here as a user.
DROP POLICY IF EXISTS "Service role upload to podcasts" ON storage.objects;
DROP POLICY IF EXISTS "Service role update podcasts" ON storage.objects;

CREATE POLICY "Service role upload to podcasts"
  ON storage.objects FOR INSERT
  TO public
  WITH CHECK (
    bucket_id = 'podcasts'
    AND auth.role() = 'service_role'
  );

CREATE POLICY "Service role update podcasts"
  ON storage.objects FOR UPDATE
  TO public
  USING (
    bucket_id = 'podcasts'
    AND auth.role() = 'service_role'
  )
  WITH CHECK (
    bucket_id = 'podcasts'
    AND auth.role() = 'service_role'
  );

-- No remaining R2V client writes under r2v_refs/.
DROP POLICY IF EXISTS "anon r2v refs insert" ON storage.objects;
DROP POLICY IF EXISTS "anon r2v refs select" ON storage.objects;
DROP POLICY IF EXISTS "anon r2v refs update" ON storage.objects;
