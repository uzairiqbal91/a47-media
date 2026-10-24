-- ENG-1503 — a still of each watched clip, for the "use a different video" picker on the daily card.
-- Taken from the clip's own download when it is watched (an Instagram or TikTok cover link expires),
-- stored in the private ai_videos bucket and signed when read. Null for clips never watched.
alter table public.editorial_video_candidates
  add column if not exists thumbnail_url text;
