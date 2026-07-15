-- Run #1 · Make `brand_kits` hold ONE kit per client, not one per publisher.
--
-- APPLIED TO PROD 2026-07-15 (R-S1: DDL lands before the code merges). This file is the record.
--
-- `brand_kits` was built as a per-USER singleton: `publisher_id` is both UNIQUE and NOT NULL, and
-- 15+ routes (the /dashboard/brand-kit page, social posting, carousels, figma) still read the one
-- kit via `.eq('publisher_id', user.id).single()`. The Clients product needs one kit per CLIENT
-- workspace. Stamping the operator's id on a client kit collided with their personal kit the instant
-- they onboarded a first client (a duplicate-key 500 — the actual failure this fixes), and even had
-- the collision not existed, those legacy `.single()` reads would then have matched two rows and
-- broken social posting / carousels / figma.
--
-- Fix: a client kit is workspace-scoped and publisher-LESS. The code now inserts it with a NULL
-- `publisher_id`, so:
--   * UNIQUE(publisher_id) still holds — NULLs are distinct in Postgres — and still enforces at most
--     one LEGACY kit per publisher; the client kits simply don't participate.
--   * the legacy `.eq('publisher_id', user.id)` readers never see client kits (NULL != a user id),
--     so nothing about the old per-user path changes.
-- A partial unique on `client_workspace_id` enforces the new invariant (one kit per client) and makes
-- the workspace-scoped `.maybeSingle()` reads (e.g. build-brand-research) safe against a double-submit.
--
-- Loosening a NOT NULL and adding a partial unique index over a column that currently has zero
-- non-null values are both safe to apply ahead of the code. No new table, so no grant footer /
-- ALTER DEFAULT PRIVILEGES / TRUNCATE footgun.

ALTER TABLE public.brand_kits ALTER COLUMN publisher_id DROP NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS brand_kits_client_workspace_unique
  ON public.brand_kits (client_workspace_id)
  WHERE client_workspace_id IS NOT NULL;

-- Verify:
--   -- publisher_id nullable (expect is_nullable = YES):
--   SELECT is_nullable FROM information_schema.columns
--   WHERE table_schema='public' AND table_name='brand_kits' AND column_name='publisher_id';
--   -- the partial unique exists:
--   SELECT indexdef FROM pg_indexes
--   WHERE schemaname='public' AND indexname='brand_kits_client_workspace_unique';
