-- ENG-588 step 4 — neutralise the legacy `on_graphic_image_upload` storage trigger.
--
-- NOT APPLIED BY THIS PR. Apply by hand at ENG-588 step 5 (the private-bucket flip), after
-- Andre's OK, through the Supabase SQL editor on production (cfsktcwxalknmohpuocg) at Haris's
-- promotion. A git merge does not run this file. Do not run it against production from an agent.
-- Staging (tizwxetsanhgrwuzldim) never had the trigger, only the function, so a staging run
-- proves the SQL parses and nothing more.
--
-- It lives here, not in supabase/migrations/, because the trigger is on `storage.objects` and the
-- replay harness has no storage schema (same as 20261006_eng691_studio_media_lock.sql).
--
-- FOLLOW-UP after step 5: the baseline (supabase/baseline/0001_public_schema.sql) still creates
-- `public.handle_graphic_image_upload()`. Once the trigger is gone on production, a
-- supabase/migrations file should `DROP FUNCTION IF EXISTS public.handle_graphic_image_upload();`
-- so the replayed schema matches.
--
-- What it neutralises. Production (checked 25 Oct 2026) has
--   CREATE TRIGGER on_graphic_image_upload AFTER INSERT ON storage.objects
--     FOR EACH ROW EXECUTE FUNCTION handle_graphic_image_upload()
-- On every new object under `A47/Graphic/{run_id}…` the function overwrote
-- `content_outputs.generated_image_urls` of the run's current output with EVERY object in that
-- folder (old renders and the text-free `-bg-` background layers included), as hard-coded
-- production `/object/public/A47/…` links.
--
-- Why nothing needs it. It was written for the retired n8n bulk graphic upload. Today the only
-- writer of `A47/Graphic/{run_id}/…` is the HTML carousel renderer
-- (src/lib/content/render-html-carousel.ts), which saves the slide list itself (`saveSlideUrls`)
-- right after each upload; the AI reference renderer writes under `CarouselVariants/` precisely to
-- stay clear of this trigger. So the trigger only ever wrote a wrong list for a moment, which the
-- renderer then replaced. Production check (25 Oct 2026): 862 outputs carry `A47/Graphic/` links,
-- none carries a `-bg-` layer, so the renderer's own write always won. Staging, without the
-- trigger, renders graphics correctly.
--
-- Before applying, record the before-shot:
--   SELECT tgname, pg_get_triggerdef(oid) FROM pg_trigger WHERE tgname = 'on_graphic_image_upload';
--   SELECT pg_get_functiondef('public.handle_graphic_image_upload()'::regprocedure);

-- ── Step 1 (required): make the function a no-op ───────────────────────────────────────────────
-- A function swap in `public` (owned by postgres): no ownership of `storage.objects` needed and no
-- lock on it. The trigger still fires on every insert but does nothing.
CREATE OR REPLACE FUNCTION public.handle_graphic_image_upload() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path = ''
    AS $$
BEGIN
  RETURN NEW;
END
$$;

-- As 20260624_001_revoke_legacy_definer_grants.sql. REVOKE is idempotent.
REVOKE EXECUTE ON FUNCTION public.handle_graphic_image_upload() FROM PUBLIC, anon, authenticated;

-- After-check: the body is the no-op.
--   SELECT pg_get_functiondef('public.handle_graphic_image_upload()'::regprocedure);

-- ── Step 2 (optional): drop the trigger itself ─────────────────────────────────────────────────
-- DROP TRIGGER needs ownership of `storage.objects` (normally `supabase_storage_admin`) and takes
-- an ACCESS EXCLUSIVE lock on the busiest storage table. Run it only if both pre-checks allow it,
-- in a quiet moment; Step 1 alone is enough. Pre-checks:
--   SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = 'storage.objects'::regclass;
--   SELECT pg_has_role(current_user, 'supabase_storage_admin', 'MEMBER');
-- Then, as one statement batch:
--   SET lock_timeout = '5s';
--   DROP TRIGGER IF EXISTS on_graphic_image_upload ON storage.objects;
--   RESET lock_timeout;
-- After-check: SELECT 1 FROM pg_trigger WHERE tgname = 'on_graphic_image_upload';  -- no rows

-- ── Rollback (restores the original function exactly; the trigger was never touched by Step 1) ──
-- CREATE OR REPLACE FUNCTION public.handle_graphic_image_upload() RETURNS trigger
--     LANGUAGE plpgsql SECURITY DEFINER
--     AS $fn$
-- DECLARE
--   extracted_run_id text;
--   image_urls jsonb;
-- BEGIN
--   -- Only process Graphic/ files in A47 bucket
--   IF NEW.bucket_id != 'A47' OR NEW.name NOT LIKE 'Graphic/%'
--      OR NEW.name = 'Graphic/.emptyFolderPlaceholder' THEN
--     RETURN NEW;
--   END IF;
--
--   -- Extract run_id UUID from filename
--   extracted_run_id := (regexp_match(
--     NEW.name,
--     'Graphic/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})'
--   ))[1];
--
--   IF extracted_run_id IS NULL THEN
--     RETURN NEW;
--   END IF;
--
--   -- Aggregate all image URLs for this run, ordered by upload time
--   SELECT jsonb_agg(
--     'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/A47/' || name
--     ORDER BY created_at ASC
--   )
--   INTO image_urls
--   FROM storage.objects
--   WHERE bucket_id = 'A47'
--     AND name LIKE 'Graphic/' || extracted_run_id || '%'
--     AND name != 'Graphic/.emptyFolderPlaceholder';
--
--   -- Update content_outputs for the matching run
--   UPDATE public.content_outputs
--   SET generated_image_urls = image_urls
--   WHERE run_id = extracted_run_id::uuid
--     AND is_current = true;
--
--   RETURN NEW;
-- END;
-- $fn$;
-- ALTER FUNCTION public.handle_graphic_image_upload() RESET search_path;
-- REVOKE EXECUTE ON FUNCTION public.handle_graphic_image_upload() FROM PUBLIC, anon, authenticated;
-- If Step 2 was run, also:
--   CREATE TRIGGER on_graphic_image_upload AFTER INSERT ON storage.objects
--     FOR EACH ROW EXECUTE FUNCTION public.handle_graphic_image_upload();
