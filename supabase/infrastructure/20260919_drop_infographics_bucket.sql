-- ENG-708 (PR A′): remove the retired `infographics` storage bucket and its objects.
--
-- APPLIED 2026-09-18 to production cfsktcwxalknmohpuocg AND staging tizwxetsanhgrwuzldim, after
-- supabase/migrations/20260919_01_eng708_drop_infographic_image_column.sql — nothing reads the
-- bucket once that column is gone (the only readers were infographic-image.ts and
-- output-image-download.ts, both removed by PR #1001). A safety copy of every object was taken
-- first: ~/a47-exports/eng708-infographics/objects/ (59 files, 146 MB). Irreversible by design.
--
-- ⚠ NOT plain SQL. `DELETE FROM storage.objects` is refused by Supabase's own
-- `storage.protect_delete()` trigger ("prevents accidental data loss from orphaned objects"),
-- verified on both databases. The bucket is removed through the Storage API with the service-role
-- key; both calls are idempotent. Run the two curls, then the verify query below.
--
--   curl -X POST   "$SUPABASE_URL/storage/v1/bucket/infographics/empty" \
--        -H "Authorization: Bearer $SERVICE_ROLE_KEY" -H "apikey: $SERVICE_ROLE_KEY"
--   # "Empty bucket has been queued" — usually done within seconds; the delete 409s
--   # (ResourceNotEmpty) until it is, so re-run the delete if that happens.
--   curl -X DELETE "$SUPABASE_URL/storage/v1/bucket/infographics" \
--        -H "Authorization: Bearer $SERVICE_ROLE_KEY" -H "apikey: $SERVICE_ROLE_KEY"
--
-- Verify (run against BOTH databases; expected: 0 | 0):
SELECT
  (SELECT count(*) FROM storage.objects WHERE bucket_id = 'infographics') AS objects_left,
  (SELECT count(*) FROM storage.buckets WHERE id = 'infographics') AS buckets_left;
