-- ENG-997 — Brand Setup › "End every carousel with a follow slide", plus the handle it names.
--
-- Amna (1 Oct call): "ideally we should have an end slide that has some kind of CTA and that should
-- be automatically produced". Until now the brand end card (ENG-609 / ENG-995: "Follow <brand> for
-- more", in the deck's own look) came only from a chat request for one, so a client that always
-- wants it had to teach it through rejections. With `always_end_card` on, every new carousel of two
-- or more slides ends on that card — chat and scheduled runs alike, decided in one place
-- (`brandEndCardAsked`, src/lib/content/carousel-end-card.ts). An exact-copy deck (ENG-975) still
-- gets none: those slides are the operator's words only, and the review screen says so.
--
-- `end_card_handle` — the account the card names ("Follow @a47news for more"). No handle was stored
-- anywhere before (ENG-995 found `social_connections.platform_username` always null). Letters,
-- digits, dots and underscores, at most 30, stored without the leading @ (the route normalises it).
--
-- Columns of their own, never keys on `visual_identity` (written wholesale by several paths). Every
-- other writer of brand_kits updates named columns only, so none can drop these.
-- Defaults: switch off, no handle — no workspace changes behaviour until someone switches it on.

alter table public.brand_kits
  add column if not exists always_end_card boolean not null default false;

alter table public.brand_kits
  add column if not exists end_card_handle text;

alter table public.brand_kits
  drop constraint if exists brand_kits_end_card_handle_shape_check;
alter table public.brand_kits
  add constraint brand_kits_end_card_handle_shape_check
  check (end_card_handle is null or end_card_handle ~ '^[A-Za-z0-9._]{1,30}$');

comment on column public.brand_kits.always_end_card is
  'ENG-997: every new carousel (2+ slides) ends on the brand follow slide, in the deck''s style. Exact-copy decks excepted. Default false.';
comment on column public.brand_kits.end_card_handle is
  'ENG-997: the account the follow slide names ("Follow @<handle> for more"), without the @. NULL = the brand''s name.';

-- ─── Verify (run against BOTH databases) ───
--
--   SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns
--    WHERE table_schema = 'public' AND table_name = 'brand_kits'
--      AND column_name IN ('always_end_card', 'end_card_handle') ORDER BY column_name;
--   -- expected: always_end_card | boolean | NO | false
--   --           end_card_handle | text    | YES | (null)
--   SELECT conname FROM pg_constraint WHERE conname = 'brand_kits_end_card_handle_shape_check';
--   -- expected: 1 row
--   SELECT count(*) FILTER (WHERE always_end_card) AS on_count, count(end_card_handle) AS handles FROM public.brand_kits;
--   -- expected: 0 | 0 on the day it is applied
