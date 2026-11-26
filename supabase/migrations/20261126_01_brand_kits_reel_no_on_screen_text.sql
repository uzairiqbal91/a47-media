-- ENG-2364 — the brand's "Reels: no on-screen text" setting.
--
-- Fish's video rules card (signed 25 Nov) has her brands' Reels run with no burned-in captions. Until now a
-- Reel had none only when its brief said "No on-screen text.", so a new brief got captions. With this on,
-- every Reel for the brand (Reel automations through make_ad, and plan_ad in Reel mode) runs as if its
-- brief said it: nothing is burned in, spoken lines stay, and on-screen lines quoted in a brief still win.
-- Ads (ad_mode: ad) are not affected.
--
-- A column of its own, never a key on `visual_identity` (written wholesale by several paths).
-- Default false: no brand changes behaviour until it is switched on. Not billing.

alter table public.brand_kits
  add column if not exists reel_no_on_screen_text boolean not null default false;

comment on column public.brand_kits.reel_no_on_screen_text is
  'ENG-2364: true = every Reel for this brand burns no on-screen text (as if its brief said "No on-screen text."). Ads are not affected.';

-- ─── Verify (run against BOTH databases) ───
--
--   SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
--    WHERE table_schema = 'public' AND table_name = 'brand_kits' AND column_name = 'reel_no_on_screen_text';
--   -- expected: reel_no_on_screen_text | boolean | NO | false
--   SELECT count(*) FILTER (WHERE reel_no_on_screen_text) FROM public.brand_kits;
--   -- expected: 0 on the day it is applied (Fish's five brands are switched on separately)
