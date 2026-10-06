-- ENG-1036 — a brand's reel style (Andre, 5 Oct): one of three layout templates, filled with the
-- brand's own logo, colours and font. Separate from the carousel style sets. NULL = never chosen,
-- which means template 1 ('headline_top').
alter table public.brand_kits
  add column if not exists reel_template text
    check (reel_template is null or reel_template in ('headline_top', 'headline_strip', 'brand_frame'));

comment on column public.brand_kits.reel_template is
  'ENG-1036 — the reel layout template this brand picked in Brand Setup. NULL = template 1 (headline_top).';
