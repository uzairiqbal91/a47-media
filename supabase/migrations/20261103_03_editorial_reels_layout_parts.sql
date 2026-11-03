-- ENG-1858 — parts of a finished reel drawn in another of its reel template's layouts (the clip full
-- screen, framed, boxed, under a headline card), asked for in the Today edit panel or in chat. Kept on
-- the reel so a later change (a new headline, a trim) draws them again. Null or empty: the template's
-- own layout throughout. Additive: no existing row or reader changes.
alter table public.editorial_reels
  add column if not exists layout_parts jsonb;

comment on column public.editorial_reels.layout_parts is
  'ENG-1858: [{from, to, layout}] seconds of the finished reel drawn in another layout (full | framed | boxed | headline_card). Null = none.';
