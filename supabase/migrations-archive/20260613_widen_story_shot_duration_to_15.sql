-- Widen story_shots.duration_sec ceiling from 12s to 15s.
-- Empirically verified 2026-06-13: both providers honor up to 15s.
--   HappyHorse 1.0 R2V — rendered clips measured exactly: req 12s → 12.12s,
--     req 15s → 15.16s (the wan2.7 "R2V max 10" note is Wan-specific, not
--     HappyHorse). Submit-acceptance is NOT a reliable signal (DashScope
--     accepted 1–20s at submit); only the rendered output_video_duration is.
--   Seedance 2.0 — 4–15s per BytePlus docs.
-- Floor stays 4 (Seedance's minimum; safe for both regardless of routing).
-- Enables single-shot fast-cut montages up to 15s (cuts directed inside the
-- videoPrompt; never trimmed — see story-studio no-trim policy).

ALTER TABLE story_shots DROP CONSTRAINT IF EXISTS story_shots_duration_sec_check;
ALTER TABLE story_shots ADD CONSTRAINT story_shots_duration_sec_check
  CHECK (duration_sec >= 4 AND duration_sec <= 15);
