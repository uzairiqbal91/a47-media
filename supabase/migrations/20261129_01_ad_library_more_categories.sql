-- ENG-2139 — five more ad library categories: cold brew, bakery, drinkware, pimple patches, cat treats.
--
-- Prior check (20261104_01_ad_library_items.sql):
--   CHECK (category IN ('coffee', 'sneakers', 'skincare'))
-- Storing a cold brew ad failed with:
--   new row for relation "ad_library_items" violates check constraint "ad_library_items_category_check"
--
-- The categories match `category` in scripts/ad-research/brands.json (a test keeps them in step).
-- ad_test_videos.brand_category is a different list (the three test brands) and is not changed.
--
-- Idempotent: safe to re-run. Keeps every previously allowed value.

BEGIN;

ALTER TABLE public.ad_library_items DROP CONSTRAINT IF EXISTS ad_library_items_category_check;
ALTER TABLE public.ad_library_items
  ADD CONSTRAINT ad_library_items_category_check
  CHECK (category = ANY (ARRAY[
    'coffee'::text, 'sneakers'::text, 'skincare'::text,
    'cold-brew'::text, 'bakery'::text, 'drinkware'::text, 'pimple-patches'::text, 'cat-treats'::text
  ]));

COMMIT;
