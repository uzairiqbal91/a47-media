---
title: "Supabase BEFORE UPDATE guard verification: SET ROLE probe gives a false negative when RLS filters the target row"
date: 2026-07-18
category: database-issues
module: supabase-rls-guard-verification
problem_type: database_issue
component: database
severity: high
symptoms:
  - "A two-sided verify DO block reported forged_blocked=f even though the BEFORE UPDATE guard trigger was correctly installed and prod-applied"
  - "The forged UPDATE matched zero rows under the impersonated role, so the trigger never fired, and the absence of a 42501 error was misread as the trigger permitting the write"
  - "Under SET ROLE authenticated, auth.uid() was NULL (no sub claim set), so runs_update_own RLS (auth.uid() = publisher_id) silently filtered the target row out before the trigger could run"
root_cause: scope_issue
resolution_type: test_fix
tags:
  - supabase
  - rls
  - trigger
  - before-update
  - verification
  - set-role
  - auth-role
  - "42501"
related_components:
  - runs_storyboard_protect
  - agent_video_block_client_writes
  - story_studio_block_client_writes
---

# Supabase BEFORE UPDATE guard verification: SET ROLE probe gives a false negative when RLS filters the target row

## Problem

When verifying a Supabase `BEFORE UPDATE` client-write-guard trigger — the `story_studio_block_client_writes` shape (`supabase/migrations/20260612_create_story_studio_tables.sql`), extended to `public.runs` as `agent_video_block_client_writes` / `runs_storyboard_protect` (`supabase/migrations/20260718_agent_video_block_client_writes.sql`, PR #379) — a "prove it both ways" `DO` block reported the guard as **not working** (`forged_blocked=f`), even though the trigger was correctly installed (confirmed via `pg_trigger`) and applied to prod. The probe silently exercised RLS row-visibility instead of the trigger.

## Symptoms

- The two-sided verify `DO` block printed `forged_blocked=f service_role_write_ok=t` — the forged `authenticated` UPDATE of the protected column appeared to succeed (no `42501`), suggesting the guard was broken or missing.
- A `SELECT` on `pg_trigger` confirmed the guard trigger existed on the table, contradicting the probe's "not blocked" result.
- The migration file's own embedded "Verify BOTH ways" comment reproduces the buggy probe (`set_config('request.jwt.claims', …)` **plus** `set_config('role', 'authenticated', true)`), so anyone following it against a correctly-guarded prod would hit `RAISE EXCEPTION 'guard did NOT fire'` and wrongly conclude the guard is broken.

## What Didn't Work

The false-negative probe set **both** the JWT-claims GUC and the PG session role, but no `sub` claim:

```sql
DO $$
DECLARE v_id uuid; v_blocked boolean := false;
BEGIN
  SELECT id INTO v_id FROM public.runs WHERE storyboard IS NOT NULL LIMIT 1;
  PERFORM set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  PERFORM set_config('role', 'authenticated', true);            -- re-enables RLS on the session
  BEGIN
    UPDATE public.runs SET storyboard = '{"sections":[]}'::jsonb WHERE id = v_id;
  EXCEPTION WHEN insufficient_privilege THEN v_blocked := true; -- never reached
  END;
  RESET ROLE;
  RAISE EXCEPTION 'probe: forged_blocked=%', v_blocked;         -- forged_blocked=f (FALSE NEGATIVE)
END $$;
```

Why it failed: under PG role `authenticated`, RLS on `runs` (`runs_update_own` — `CREATE POLICY runs_update_own ON public.runs FOR UPDATE USING ((auth.uid() = publisher_id))`, `supabase/baseline/0001_public_schema.sql`) is enforced. The probe set no `sub` claim, so `auth.uid()` was NULL, the `USING` predicate was NULL/false, and the `UPDATE` matched **zero rows**. A `BEFORE UPDATE` trigger only fires on rows that are actually updated — zero rows means the trigger never ran, so "no `42501`" was RLS silently filtering the target row out, not the guard allowing the write. The probe tested RLS row-visibility, not the trigger.

## Solution

The forged UPDATE must actually **match a row** for the `BEFORE UPDATE` trigger to fire. There are two correct ways to guarantee that; both keep `auth.role()` reporting the client role so the guard's condition still evaluates:

**Option A — set only the JWT-claims GUC, no `SET ROLE`** (used here). The owner/superuser connection bypasses RLS entirely, so the row is matched regardless of `auth.uid()`, while `auth.role()` still reads `authenticated` from the claim:

```sql
DO $$
DECLARE v_id uuid; v_role text; v_blocked boolean := false; v_service_ok boolean := false;
BEGIN
  SELECT id INTO v_id FROM public.runs WHERE storyboard IS NOT NULL LIMIT 1;

  -- auth.role()='authenticated' via the JWT-claims GUC ONLY. No SET ROLE, so the owner connection
  -- BYPASSES RLS and the target row is matched -> the BEFORE UPDATE trigger fires.
  PERFORM set_config('request.jwt.claims', '{"role":"authenticated"}', true);
  v_role := auth.role();                                    -- 'authenticated'
  BEGIN
    UPDATE public.runs SET storyboard = '{"sections":[{"title":"forged"}]}'::jsonb WHERE id = v_id;
  EXCEPTION WHEN insufficient_privilege THEN v_blocked := true;   -- fires: 42501
  END;

  -- Service-role-equivalent context (no claims -> auth.role() NULL -> guard passes).
  PERFORM set_config('request.jwt.claims', '', true);
  BEGIN
    UPDATE public.runs SET storyboard = '{"sections":[{"title":"service"}]}'::jsonb WHERE id = v_id;
    v_service_ok := true;
  EXCEPTION WHEN insufficient_privilege THEN v_service_ok := false;
  END;

  RAISE EXCEPTION 'PROBE(rolled back) auth_role=% forged_blocked=% service_write_ok=%', v_role, v_blocked, v_service_ok;
END $$;
```

Result: `auth_role=authenticated forged_blocked=t service_write_ok=t` — the guard blocks the forged client write (`42501`) and still allows the service-role write, all rolled back by the final `RAISE EXCEPTION` (no data changed).

**Option B — keep `SET ROLE`, but set a `sub` claim that owns the target row** so RLS admits it. This is what the repo's existing story-studio guard probes and the `__tests__/integration/db.ts` `asRole()` helper do safely — they operate on a row whose `publisher_id` matches the impersonated `auth.uid()`, so `auth.uid() = publisher_id` holds and the row is matched. The trap is `SET ROLE` **without** a matching `sub`.

## Why This Works

The trigger's guard condition (`agent_video_block_client_writes()`, mirroring `story_studio_block_client_writes`) is:

```sql
IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
  IF NEW.storyboard IS DISTINCT FROM OLD.storyboard THEN
    RAISE EXCEPTION 'runs.storyboard is server-managed' USING ERRCODE = '42501';
  END IF;
END IF;
```

`auth.role()` reads the **JWT-claims GUC** — its definition in this project is `coalesce(nullif(current_setting('request.jwt.claim.role', true),''), (nullif(current_setting('request.jwt.claims', true),'')::jsonb ->> 'role'))` — not the PG session role. So setting only that GUC makes the trigger see `authenticated`.

RLS enforcement, by contrast, keys off the **PG session role**: `runs_update_own` is checked only when the connection runs as a non-bypass-RLS role. The owner/superuser connection in the SQL Editor bypasses RLS regardless of the claims GUC, so without `SET ROLE` the target row is matched and the trigger runs. `SET ROLE authenticated` re-enables RLS, at which point the forged UPDATE only matches a row the impersonated `auth.uid()` owns — so RLS, not the trigger, decides whether the statement touches any row at all. Decoupling the two (drive the trigger with the claim; keep RLS bypassed by not switching role, or satisfy RLS with a matching `sub`) is what makes the probe exercise the trigger. Wrapping it in a `DO` block ending with an unconditional `RAISE EXCEPTION` guarantees rollback, so it is safe against prod data.

## Prevention

- To verify a Supabase RLS-table `BEFORE UPDATE` guard trigger both ways, either (A) impersonate the client role by setting ONLY `request.jwt.claims` (e.g. `set_config('request.jwt.claims', '{"role":"authenticated"}', true)`) and do NOT `SET ROLE` — the owner connection bypasses RLS so the row is matched; or (B) if you do `SET ROLE`, also set a `sub` claim whose `auth.uid()` owns the target row so RLS admits it.
- A forged `UPDATE` must actually MATCH a row for a `BEFORE UPDATE` trigger to fire. `SET ROLE` to an RLS-subject role without a matching identity filters the row to zero and yields a silent false negative — the guard reads as "not firing" when it simply never ran.
- Confirm the trigger function's role check with `pg_get_functiondef` and how `auth.role()` resolves (`request.jwt.claims->>'role'`) before writing the probe, so it sets the GUC the function actually reads.
- Assert BOTH halves in one result: `forged_blocked=t` (guard fires for the client role) AND `service_write_ok=t` (the legitimate service-role writer is unaffected) — a probe that only checks the block passing gives false confidence if it never confirms the service path stays open.
- When you embed a "verify both ways" snippet in a migration comment or a test helper (`__tests__/integration/db.ts` `asRole()`), make sure the forged UPDATE targets a row the impersonated identity can see, or the committed guidance ships the same false-negative trap. The `20260718_agent_video_block_client_writes.sql` verify comment currently reproduces the buggy `SET ROLE`-without-`sub` form and should be corrected.

## Related Issues

- `docs/solutions/security-issues/story-studio-camera-move-guard-stale-migration-claim-and-verb-copy-trap.md` — same trigger family (`story_studio_block_client_writes`); published the always-rolled-back `DO`-block probe skeleton this doc refines. Its skeleton is safe only because it pre-selects a row the impersonated publisher owns (so RLS matches); this doc generalizes the failure mode for probes that don't guarantee that match.
- `docs/solutions/security-issues/server-managed-column-guard-must-cover-every-write-verb.md` — sibling guard doc (`client_workspaces_block_client_writes`) that established "prove a guard in both directions before believing it" and documents the `__tests__/integration/db.ts` `asRole()` helper (the `set_config('request.jwt.claims', …)` + `SET LOCAL ROLE` idiom this pitfall applies to).
- `docs/solutions/database-issues/supabase-schema-baseline-postgres-integration-test-harness.md` — origin of the `asRole`/`asAdmin` integration-test helpers (a prior bug there was stale `request.jwt.claims` surviving a ROLLBACK).
- `CLAUDE.md` "Prove a new guard both ways before believing it" — the house method this doc adds the missing RLS caveat to.
- Issue #364 (`story_shots.motion_board_status` uncovered by the guard) — same trigger family, different gap (missing column coverage, not a probe pitfall).
