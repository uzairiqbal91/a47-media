-- Video moderation auto-fallback (Seedance real-person block → HappyHorse → Gemini Omni).
--
-- Seedance 2.0 moderates photoreal real-person keyframes (InputImageSensitiveContentDetected). When
-- that happens the shared drainer used to mark the scene `failed` + refund, stranding the parent
-- video/reel/episode (it can't stitch with a missing scene). Instead we now re-route the SAME
-- ai_video_generations row to the next model in the chain and let the drainer resubmit it. HappyHorse
-- (DashScope) does not moderate faces, so it is the reliable fix; Gemini Omni is a stage-2 backstop.
--
-- `fallback_stage` bounds the chain and marks a row as an in-progress moderation fallback so a
-- later HappyHorse failure can escalate to Omni (rather than fail):
--   0 = original render (default)   1 = re-routed to HappyHorse   2 = re-routed to Gemini Omni
--
-- Credit note: `calculateVideoCreditCost` is resolution-only (model-agnostic), so a re-route at the
-- same duration/resolution costs the SAME — the row keeps its existing charge, no refund/recharge and
-- no double-charge. That is what lets this be automatic (Story Studio's manual-only fallback existed
-- to avoid exactly the refund complexity this sidesteps).
--
-- Additive + defaulted, so it is safe to apply ahead of the code. No CHECK migration is needed: the
-- model CHECK already lists happyhorse-1.1-r2v + gemini-omni-flash and the provider CHECK lists
-- dashscope + google.

ALTER TABLE public.ai_video_generations
  ADD COLUMN IF NOT EXISTS fallback_stage smallint NOT NULL DEFAULT 0;

-- Verify: SELECT column_name, data_type, column_default FROM information_schema.columns
--   WHERE table_schema='public' AND table_name='ai_video_generations' AND column_name='fallback_stage';
