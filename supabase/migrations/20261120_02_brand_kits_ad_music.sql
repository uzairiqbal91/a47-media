-- ENG-2227 — the brand's own ad music line (follows ENG-2210).
--
-- Until ENG-2210 every plan_ad prompt asked for the same "soft instrumental background music", so on
-- 19 Nov five Reels for five different brands all came back with the same soft music. ENG-2210 lets the
-- brief name its music and gives each style its own. This column lets a brand save its music once:
-- plan_ad and make_ad use it when the brief names none (brief → this line → a line that fits the brand
-- voice's tone → the style's own).
--
-- Plain text: instruments, feel and a rough tempo ("warm fingerpicked acoustic guitar, soft brushed
-- drum, about 90 bpm"). Never a song or an artist. The brand-kit route trims it, removes quotes and
-- refuses more than 200 characters; the check below holds the same limit for any other writer.
-- A column of its own, never a key on `visual_identity` (written wholesale by several paths).
-- Default NULL: no brand changes behaviour until someone saves a line. Not billing.

alter table public.brand_kits
  add column if not exists ad_music text;

alter table public.brand_kits
  drop constraint if exists brand_kits_ad_music_length_check;
alter table public.brand_kits
  add constraint brand_kits_ad_music_length_check
  check (ad_music is null or char_length(ad_music) <= 200);

comment on column public.brand_kits.ad_music is
  'ENG-2227: the brand''s ad background music (instruments, feel, tempo; never a song or artist). NULL = a line from the brand voice, else the ad style''s own.';

-- ─── Verify (run against BOTH databases) ───
--
--   SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
--    WHERE table_schema = 'public' AND table_name = 'brand_kits' AND column_name = 'ad_music';
--   -- expected: ad_music | text | YES | (null)
--   SELECT conname FROM pg_constraint WHERE conname = 'brand_kits_ad_music_length_check';
--   -- expected: 1 row
--   SELECT count(ad_music) FROM public.brand_kits;
--   -- expected: 0 on the day it is applied
