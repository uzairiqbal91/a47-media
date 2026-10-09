-- ENG-1176 (A4) — a montage: 2 to 5 watched clips of ONE story cut into one reel.
-- Additive only: new nullable / defaulted columns, no data rewritten.
BEGIN;

-- The final choice records which other watched clips join each chosen lead, in the SAME write as the
-- choice itself, so a slot that takes over a lease rebuilds the same montages: { "<lead id>": ["<id>", ...] }.
ALTER TABLE public.editorial_video_hunts ADD COLUMN IF NOT EXISTS montage jsonb;

-- The other clips this reel cuts in after its lead (`candidate_id`), in order.
ALTER TABLE public.editorial_reels ADD COLUMN IF NOT EXISTS montage_candidate_ids uuid[] NOT NULL DEFAULT '{}';
-- What the finished montage really used, per clip: account, platform, post_url, start, end (seconds
-- in that clip). Null for a one-clip reel. Every creator here is credited in the caption.
ALTER TABLE public.editorial_reels ADD COLUMN IF NOT EXISTS montage_clips jsonb;

COMMIT;
