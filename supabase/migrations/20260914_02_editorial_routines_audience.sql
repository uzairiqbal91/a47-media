-- ENG-641 (U2) — the brand says where it lives and who it writes for.
--
-- Two nullable columns on the routine: the client's own answer to "who is this for, and where",
-- shown on setup step 1 and editable there. NULL means "not set" — the setup screen and the
-- morning then read the inference (`inferBrandAudience`, from the lens and the brand book), so a
-- routine saved before this migration behaves exactly as it did. Nothing downstream reads these
-- yet; U4 (ENG-642) does.
--
-- The region is a CHECK-constrained vocabulary rather than an enum so a value can be added by a
-- migration that touches one line. The label is capped at 80 characters — one clause a client
-- would recognise, not a paragraph.

alter table public.editorial_routines
  add column if not exists audience_label text,
  add column if not exists audience_region text;

alter table public.editorial_routines
  drop constraint if exists editorial_routines_audience_region_check;
alter table public.editorial_routines
  add constraint editorial_routines_audience_region_check
  check (
    audience_region is null
    or audience_region in ('UAE', 'GCC', 'MENA', 'UK', 'US', 'AU', 'MY', 'SG', 'IN', 'PK', 'SOUTH_ASIA', 'HK', 'GLOBAL')
  );

alter table public.editorial_routines
  drop constraint if exists editorial_routines_audience_label_length;
alter table public.editorial_routines
  add constraint editorial_routines_audience_label_length
  check (audience_label is null or char_length(audience_label) between 1 and 80);

comment on column public.editorial_routines.audience_label is
  'ENG-641: who the newsroom writes for, in the client''s words ("Mid-career product and strategy professionals at banks and fintechs"). NULL = read the inference from the lens.';
comment on column public.editorial_routines.audience_region is
  'ENG-641: where the audience is (UAE, UK, US, …, GLOBAL). NULL = read the inference from the lens and the brand book.';
