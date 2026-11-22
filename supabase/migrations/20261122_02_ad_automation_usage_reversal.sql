-- ENG-2217: an A47-paid ad automation records one positive workspace_usage_events row
-- and does not move a client balance. When that video fails, mark the row reversed
-- once. cents stays >= 0, which is the table's existing rule. A second failure
-- handler updates no row because reversed_at is already set.
-- The failure bell for one generation is unique per automation.

ALTER TABLE public.workspace_usage_events
  ADD COLUMN IF NOT EXISTS reversed_at timestamptz;

COMMENT ON COLUMN public.workspace_usage_events.reversed_at IS
  'ENG-2217: set once when an A47-paid ad automation video fails. The recorded cents stay. A spend total should skip rows where reversed_at is set.';

CREATE UNIQUE INDEX IF NOT EXISTS notifications_ad_video_failed_once
  ON public.notifications (related_automation_id, (preview_data->>'generationId'))
  WHERE type = 'automation_failed'
    AND preview_data ? 'generationId';
