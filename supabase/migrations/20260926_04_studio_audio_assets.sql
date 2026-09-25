-- ENG-831 — Studio keeps uploaded sound clips as assets, for Seedance 2.5 reference-to-video.
--
-- A job's own kind stays image or video (studio_generations.kind is unchanged): only an asset — a
-- reference someone uploaded — can be a sound clip. The bucket's matching MIME list lives in
-- supabase/infrastructure/20260918_ensure_studio_bucket.sql, which is applied by hand.

alter table public.studio_assets drop constraint if exists studio_assets_kind_check;
alter table public.studio_assets
  add constraint studio_assets_kind_check check (kind in ('image', 'video', 'audio'));
