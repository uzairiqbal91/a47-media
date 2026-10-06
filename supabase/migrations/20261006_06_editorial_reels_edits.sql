-- ENG-1039 — a reviewer changes a finished morning video before approving it (Andre, 5 Oct):
-- edit the headline, move the trim, swap the clip. The downloaded source is kept so an edit
-- re-renders without paying for a second download; the edit waits on the row until a slot makes it.
alter table public.editorial_reels
  add column if not exists source_storage_path text,
  add column if not exists source_storage_provider text,
  add column if not exists source_video_url text,
  -- The pending edit: {kind: 'headline'|'trim'|'swap', headline?, start?, end?, url?, requested_by, requested_at}.
  add column if not exists edit jsonb,
  -- Why the last edit could not be made; the previous video stays.
  add column if not exists edit_error text,
  add column if not exists version integer not null default 1;

comment on column public.editorial_reels.edit is
  'ENG-1039 — a reviewer''s pending change. Set with status queued; the making slot applies it and clears it. The previous video stays until the new one is ready.';
