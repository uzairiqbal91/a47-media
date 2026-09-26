-- ENG-829 (2b): a picture Studio took from a link the person pasted.
--
-- `source = 'link'` marks it; `provider_url` holds the link it came from (the same column holds a
-- generated output's Higgsfield URL). `link_meta` keeps what the page said about the item — title,
-- site and details such as brand, colour and material — so Enhance can name the product without
-- reading the page again, and the composer can label the picture "From <site>".

BEGIN;

ALTER TABLE public.studio_assets DROP CONSTRAINT IF EXISTS studio_assets_source_check;
ALTER TABLE public.studio_assets
  ADD CONSTRAINT studio_assets_source_check CHECK (source IN ('generated', 'upload', 'link'));

ALTER TABLE public.studio_assets
  ADD COLUMN IF NOT EXISTS link_meta jsonb;

COMMIT;
