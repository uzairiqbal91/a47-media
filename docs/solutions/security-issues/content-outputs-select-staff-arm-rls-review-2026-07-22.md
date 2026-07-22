---
title: RLS security review — content_outputs SELECT staff/workspace arm (ENG-40)
category: security-issues
date: 2026-07-22
status: verified
severity: high
tags: [rls, realtime, content-outputs, is-staff, workspace-authorization, security-review, ENG-40]
affected_modules: [supabase/migrations/20260722_content_outputs_select_workspace_staff_arm.sql, src/app/api/content-feed/route.ts, src/components/workspace/WorkspaceProvider.tsx]
symptoms: [colleague/cron content invisible to staff co-viewers, no live delivery (ENG-68/ENG-40)]
root_cause: content_outputs_select_own evaluated per realtime event was publisher-scoped only; the feed route queried through the RLS user client despite holding an authorized service client
---

# RLS Security Review — content_outputs SELECT staff/workspace arm (ENG-40)

**Gate 1 of plan `2026-07-22-001-fix-workspace-content-visibility-plan.md` — mandatory, blocking.**
Reviewed change: `supabase/migrations/20260722_content_outputs_select_workspace_staff_arm.sql`
(plus the companion fetch-path fix in `src/app/api/content-feed/route.ts`).

## The change under review

`ALTER POLICY content_outputs_select_own` adds two OR arms to the SELECT policy:

1. `public.is_staff((SELECT auth.uid()))` — staff see all rows (this is what lets realtime
   deliver a colleague's / cron's INSERT to a staff co-viewer).
2. `client_workspace_id IN (SELECT id FROM client_workspaces WHERE created_by =
   (SELECT auth.uid()))` — the workspace-owner arm, mirroring `resolveWorkspaceActor`.

The owner arm (`runs.publisher_id = auth.uid()`) is preserved verbatim. INSERT/UPDATE
policies, grants, and roles are untouched. `ALTER POLICY` is atomic (no drop/recreate
window). Rationale: make DB-level authorization identical to the route-level predicate
(`created_by = actor OR is_staff(actor)`) — one boundary definition, so the app and the
database can never disagree about who may see what (KTD3).

## Review checklist (each item verified, not assumed)

| # | Question | Verdict | Evidence |
|---|----------|---------|----------|
| 1 | anon/authenticated broadening? | **None for anon. Broadening for authenticated is staff-only and by design.** | Policy stays `TO authenticated`; anon has no policy → default deny. Harness: `denies anon exactly as before`, `denies a non-staff non-member`. |
| 2 | Membership-scoped (never `USING (true)`)? | **Yes.** | `pg_get_expr` audit asserts the qual is the three-arm OR, not `true` (`policy audit` test). |
| 3 | INSERT/UPDATE and TRUNCATE/other grants untouched? | **Yes.** | Migration contains only `ALTER POLICY` (SELECT) + `COMMENT`. Harness audit asserts the write policies carry no `is_staff`; `still denies a staff co-viewer UPDATE`. No new objects → the default-privileges footgun is not in play. |
| 4 | Mirrors the `resolveWorkspaceActor` predicate? | **Yes.** | Resolver: `created_by = actor OR is_staff(actor)` (`src/lib/workspace/resolve-workspace-actor.ts:132-148`). Policy arms (1)+(2) are exactly that; arm (0) preserves the legacy own-content path. |
| 5 | Cross-workspace isolation (R5)? | **Passes.** | Non-staff non-member SELECTs 0 rows (harness). The workspace arm subqueries `client_workspaces` UNDER the caller's RLS — `owner_all` requires `created_by AND is_staff`, so the arm resolves rows only for staff creators; for non-staff it is inert (`non-staff workspace creator … own runs only`). |
| 6 | is_staff forge-ability via this change? | **Not changed.** `is_staff` flips are guarded by `trg_protect_is_staff` (BEFORE UPDATE, service_role-only). See "Pre-existing finding" below for an adjacent INSERT-side gap this review surfaced — NOT introduced by this change. |
| 7 | Realtime payload scope | **Acceptable — with a corrected premise.** INSERT ships the FULL row to any staff browser subscribed to that workspace. That is a SUPERSET of what the feed route serves: the route's select list omits `regeneration_feedback`, `video_stage`, `video_progress`, and `language`, and `infographic_image`/`hero_image` carry generation prompts + model info (baseline column comments). These are staff-visible operational fields, so the acceptance stands — but it is now informed: the "no sensitive columns" warning in the refreshed table `COMMENT` is load-bearing for every future column, and if a realtime-only field is ever judged sensitive the fix is a column-allowlist view/publication (the client-side filter cannot restrict columns). |
| 8 | NULL `client_workspace_id` rows | **Safe.** `NULL IN (…)` is not true → falls through to the owner arm, i.e. legacy workspace-less rows behave exactly as before. |
| 9 | Planner/perf | **Fine.** All three arms are InitPlan-cached `(SELECT auth.uid())` / STABLE-function calls; the `runs` subquery is unchanged. Per-event realtime evaluation adds one STABLE function call over the old qual. |
| 10 | Harness/CI replay fidelity | **Verified.** `ALTER POLICY` replays onto the baseline (policy exists there); filename sorts last; the global-setup policy-count floor is unaffected (net 0 policies). `npm run test:integration`: 70/70 green. |

## Blast radius beyond realtime

Every authenticated read of `content_outputs` by a **staff** account now sees all rows the
predicate authorizes — including the browser-client readers (`PublishModal`,
`FinalContentVersionedDisplay`). This is intentional: it is exactly the visibility the
service-role routes already grant staff, so the DB now agrees with the app instead of
contradicting it. Writes through those components remain publisher-scoped (RLS UPDATE
unchanged), so a staff member cannot e.g. hijack `is_current` on a colleague's content.

For **non-staff** accounts, DB-layer visibility is bit-for-bit identical to before
(harness-proven: owner arm only; the workspace arm is inert under `client_workspaces` RLS).
One layer up, the U1 feed route now serves a non-staff workspace **owner** every item in
their own workspace — including staff-produced drafts — through the service-role
`actor.client`. That is the resolver's `created_by = actor` arm applied exactly as
active-runs/conversations already apply it, over content the owner owns by definition — not
a cross-workspace leak. Note the deliberate divergence it leaves: owners get the broadened
fetch but no live delivery, since the realtime arm stays staff-only for them. Closing that
gap (a SECURITY DEFINER membership lookup so the workspace arm resolves for owners too) is
deferred follow-up, not part of this arm.

## Adversarial second pass — verdict: APPROVE

An independent adversarial review (spawned agent, clean context) attacked the migration on
ten axes. Verdicts: **(a)** no anon/non-staff broadening — SAFE; **(b)** `created_by` arm
unforgeable — SAFE, but the `is_staff` arm rests on a **pre-existing CRITICAL** INSERT-side
forge (below); **(c)** nothing touched beyond the SELECT qual — SAFE; **(d)** NULL
`client_workspace_id` semantics — SAFE; **(e)** staff arm vs the app predicate — SAFE, with
two LOW, staff-only divergences (archived workspaces and NULL-workspace rows are
staff-visible at the DB level where the resolver is silent; both match what service-role
routes already expose); **(f)** realtime payload — SAFE (no credentials/PII beyond what staff
surfaces serve; note a staff browser can now live-tail the platform-wide INSERT stream —
authorized by design); **(g)** planner — SAFE (InitPlan + STABLE, index-backed subqueries);
**(h)** ALTER POLICY atomicity + replay fidelity — SAFE.

**Overall: APPROVE**, with the (b) finding made a mandatory same-window P0 — shipped as
`20260722_publishers_privileged_columns_block_insert.sql` (below).

## Pre-existing finding — FIXED in this branch

> **publishers INSERT allowed an is_staff self-grant.** `publishers_insert_own` is
> `WITH CHECK (auth.uid() = id)` with no column restriction, and both privileged-column
> guards were `BEFORE UPDATE` only. Any non-staff user could `DELETE` their own row and
> re-`INSERT` it with `is_staff = true` (red-proven in the harness: the exact chain
> succeeded pre-fix). ~15 policies already trusted that invariant; the fix —
> `20260722_publishers_privileged_columns_block_insert.sql` — extends both guards to
> `BEFORE INSERT OR UPDATE` on the `client_workspaces_block_client_writes` predicate
> (block JWT callers; permit service_role and claim-less ops sessions). Green: the chain
> now dies at the INSERT with 42501; `full_platform_access` likewise; legit births
> (handle_new_user shape, service role, harness seeding) all pass.

## Sign-off

- Migration: **APPROVED** — no anon broadening, membership-scoped, writes/grants/roles
  untouched, predicate-identical to the route layer, isolation proven on real Postgres.
  The review's mandatory P0 (publishers INSERT guard) is **shipped alongside**, so the
  staff arm's trust anchor is enforceable for the first time.
- Evidence: `__tests__/integration/rls-smoke.test.ts` describe blocks "content_outputs
  SELECT staff/workspace arm" (7 scenarios) and "publishers privileged-column guards
  cover INSERT" (6 scenarios, red/green proven), full integration suite 76/76 green,
  unit suite 2218 green, `lint:rpc-guard` clean.
