-- ENG-1369 (Andre, 20 Oct) — the morning trend scan searches Instagram and TikTok too (Monid's
-- TikHub search: real posts with their dates and numbers), for every client. Inside the morning
-- run's own price: a "Refresh today's card" still scans X and Reddit only, and is charged as before
-- (`chargedScanPlatforms`). Not a billing change: no charge, price or usage bucket moves.
--
-- The column default, and every routine that does not already scan them (order kept; LinkedIn stays
-- out). Idempotent.

ALTER TABLE public.editorial_routines
  ALTER COLUMN scan_platforms SET DEFAULT '{x,reddit,instagram,tiktok}';

UPDATE public.editorial_routines
SET scan_platforms = scan_platforms
  || CASE WHEN 'instagram' = ANY (scan_platforms) THEN '{}'::text[] ELSE '{instagram}'::text[] END
  || CASE WHEN 'tiktok' = ANY (scan_platforms) THEN '{}'::text[] ELSE '{tiktok}'::text[] END
WHERE NOT (scan_platforms @> '{instagram,tiktok}');
