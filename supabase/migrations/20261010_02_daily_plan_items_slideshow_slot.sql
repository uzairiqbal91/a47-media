-- ENG-1224 — an approved morning slideshow posts by itself in the next free video slot.
--
-- Once a person approves a morning slideshow (ENG-1197), it becomes a plan item of its own, made and
-- approved like a morning video, and the ordinary publish sweep posts it at its slot
-- (`src/lib/editorial/morning-slideshow-slot.ts`). The item names the slideshow in
-- `material.slideshow_piece.content_output_id`.
--
-- One item per slideshow: a second approval, the per-minute catch-up and a race between them must
-- all land on ONE row, or the slideshow would post twice. Enforced here, not by a read-then-write.
--
-- Additive only: a partial unique index over rows no existing row matches (nothing wrote
-- `slideshow_piece` before this change).

BEGIN;

CREATE UNIQUE INDEX IF NOT EXISTS daily_plan_items_slideshow_piece_uniq
  ON public.daily_plan_items ((material -> 'slideshow_piece' ->> 'content_output_id'))
  WHERE material ? 'slideshow_piece';

COMMENT ON INDEX public.daily_plan_items_slideshow_piece_uniq IS
  'ENG-1224: one plan item (one post) per approved morning slideshow.';

COMMIT;
