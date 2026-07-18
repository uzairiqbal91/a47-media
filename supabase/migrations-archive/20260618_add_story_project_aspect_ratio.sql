-- Story Studio: project-level aspect ratio (orientation) — chosen at creation,
-- applied to EVERY render in the project: reference images, keyframes, and video
-- shots all generate in this ratio (was hard-locked to 9:16). GPT Image 2 +
-- Seedance/Wan all support 9:16 / 16:9 / 1:1. Default 9:16 (existing rows too).
ALTER TABLE story_projects
  ADD COLUMN IF NOT EXISTS aspect_ratio text NOT NULL DEFAULT '9:16'
    CHECK (aspect_ratio IN ('9:16', '16:9', '1:1'));
