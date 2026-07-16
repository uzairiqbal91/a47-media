-- O1 · Client onboarding lifecycle state + grandfather backfill.
--
-- APPLIED TO PROD 2026-07-16 (verified: 0 active clients left non-onboarded; berita ks onboarded +
-- stamped; all 4 columns present). This file is the record.
--
-- ─── RUN-ORDER CONTRACT (the single hardest rule in this release) ───
--
-- This migration MUST be applied to prod BEFORE the O6 hard-gate code deploys. The gate
-- blocks every workspace whose `onboarding_status <> 'onboarded'` from its chat / content /
-- automations surface. The grandfather UPDATE at the bottom of this file is what flips every
-- EXISTING client (including the live **berita ks**) to 'onboarded' so the gate never locks a
-- workspace that is already in flight. Apply this first, verify the backfill (query at the
-- bottom), and only then let the O6 code merge/deploy.
--
-- ─── What this adds ───
--
--  * onboarding_status — 'onboarding' (locked to the onboarding flow) | 'onboarded' (unlocked).
--    DEFAULT 'onboarding' so any insert that forgets to set it lands LOCKED, never silently
--    live. Add Client (POST /api/workspaces, O4) sets it explicitly; that default is the
--    belt-and-suspenders behind the gate.
--  * onboarded_at / onboarded_by — stamped by the CAS approve path when the guideline is
--    approved. onboarded_by is the signed-in staff actor, resolved server-side (never
--    client-supplied — approve attribution must not be forgeable).
--  * content_language — nullable ISO code ('ms', 'en', …) captured in the onboarding basics
--    step and injected into the agent prompt (O7). Grandfathered rows stay NULL (agent
--    behaviour unchanged); berita ks may optionally be backfilled 'ms' by hand later.
--
-- Additive + nullable (except onboarding_status, which carries a default), so applying it ahead
-- of the code is safe: nothing reads these columns until O1's types + O6's gate ship. Adding
-- columns to an EXISTING table inherits that table's grants — no grant footer, and the
-- ALTER DEFAULT PRIVILEGES / TRUNCATE footgun (new-table-only) does not apply here.

BEGIN;

ALTER TABLE public.client_workspaces
  ADD COLUMN IF NOT EXISTS onboarding_status text NOT NULL DEFAULT 'onboarding'
    CHECK (onboarding_status IN ('onboarding', 'onboarded'));

ALTER TABLE public.client_workspaces
  ADD COLUMN IF NOT EXISTS onboarded_at timestamptz;

ALTER TABLE public.client_workspaces
  ADD COLUMN IF NOT EXISTS onboarded_by uuid;

ALTER TABLE public.client_workspaces
  ADD COLUMN IF NOT EXISTS content_language text;

-- ─── Grandfather (R-S8) ───
--
-- Every pre-existing client is already operating — a live lens, brand kit, guideline draft,
-- content in flight. Mark them all 'onboarded' so the O6 gate treats them as complete. The
-- gate applies only to NEW clients created after this release. This UPDATE runs in the SAME
-- transaction as the ADD COLUMN, so existing rows are never observably 'onboarding'.
UPDATE public.client_workspaces
  SET onboarding_status = 'onboarded',
      onboarded_at = COALESCE(onboarded_at, created_at, now())
  WHERE onboarding_status <> 'onboarded';

COMMIT;

-- ─── Verify (run after applying; BEFORE letting O6 deploy) ───
--
-- 1. Columns exist:
--    SELECT column_name, data_type, is_nullable, column_default
--    FROM information_schema.columns
--    WHERE table_schema='public' AND table_name='client_workspaces'
--      AND column_name IN ('onboarding_status','onboarded_at','onboarded_by','content_language');
--
-- 2. EVERY existing client is grandfathered — this MUST return 0 before O6 ships:
--    SELECT count(*) FROM public.client_workspaces
--    WHERE archived_at IS NULL AND onboarding_status <> 'onboarded';
--
-- 3. berita ks specifically is onboarded:
--    SELECT id, name, onboarding_status, onboarded_at
--    FROM public.client_workspaces
--    WHERE id = 'e8a45826-9d91-4d3d-94c7-674cbe9f5e62';
