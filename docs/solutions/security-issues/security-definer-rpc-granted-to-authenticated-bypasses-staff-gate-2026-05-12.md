---
title: SECURITY DEFINER RPC granted to authenticated bypasses staff gate and forges audit
date: 2026-05-12
last_updated: 2026-07-14
category: security-issues
module: lens-promotion
problem_type: security_issue
component: database
symptoms:
  - "Any authenticated user can call `supabase.rpc('promote_master_to_definitive', { p_lens_id, p_version_id, p_user_id })` from the browser and succeed"
  - "Route-layer staff gate (`createStaffWorkspaceSession`) is bypassed entirely by hitting PostgREST directly"
  - "Caller-supplied `p_user_id` is written verbatim to `client_workspace_audit_log.changed_by`, allowing audit attribution forgery"
  - "`is_definitive` flags and `client_workspaces.lens_id` can be flipped for any Master Lens across all workspaces, not just the caller's"
  - "ce-code-review flagged P0 sec-new-01 post-merge of PR #222"
root_cause: missing_permission
resolution_type: migration
severity: critical
related_components:
  - authentication
  - service_object
tags:
  - security-definer
  - postgres-grants
  - supabase-rpc
  - privilege-escalation
  - audit-forgery
  - rls-bypass
  - staff-gate
  - lens-promotion
---

# SECURITY DEFINER RPC granted to authenticated bypasses staff gate and forges audit

## Problem

PR #222 shipped `promote_master_to_definitive(p_lens_id, p_version_id, p_user_id)` as a `SECURITY DEFINER` Postgres function with `GRANT EXECUTE ... TO authenticated`. The route layer verifies staff before calling the RPC via the service-role client — but because `authenticated` was also granted, any signed-in Supabase user could invoke the function directly via `.rpc(...)` from the browser, bypassing the route, forging `changed_by` audit attribution to any UUID, and mutating Master Lens Definitive state across multiple workspaces under `SECURITY DEFINER` (RLS-bypassed) privileges. If you find a `SECURITY DEFINER` function that accepts caller identity as a parameter and is granted to `authenticated`, treat it as a privilege-escalation + audit-forgery primitive until proven otherwise.

## Symptoms

1. **Trivial exploit from any signed-in browser session.** A non-staff user — even a non-A47 user with a Supabase auth token — runs `supabase.rpc('promote_master_to_definitive', { p_lens_id: '<any-uuid>', p_version_id: '<any-uuid>', p_user_id: '<any-uuid>' })` from devtools. No HTTP request to `/api/clients/.../definitive` is made. The function executes.
2. **Forged audit attribution.** `client_workspace_audit_log.changed_by` is written from the `p_user_id` parameter, not `auth.uid()`. The attacker passes any UUID — a staff user's, a peer's, `'00000000-...'` — and the audit row attributes the mutation to that identity.
3. **Cross-workspace state corruption from a single call.** The function targets `lens_id`, not `workspace_id`. Step 2 (`UPDATE lens_versions SET is_definitive = false WHERE lens_id = p_lens_id`) clears prior Definitive across every workspace using that lens; step 4 re-points one workspace's `client_workspaces.lens_id`. One unauthorized RPC can flip Definitive state in multiple tenants.
4. **Route-layer staff gate bypassed.** `createStaffWorkspaceSession` is enforced in `/api/clients/[workspaceId]/master-lens/[lensId]/definitive` — but `.rpc(...)` over PostgREST never touches that route. The gate exists; the attack path doesn't go through it.

   > **2026-08-26 (ENG-421 U10):** that route no longer exists. `promote_master_to_definitive` is
   > now reached from exactly two places — the onboarding receipt
   > (`/api/clients/[workspaceId]/onboarding/receipt`, staff-gated) and the lens-saved workflow
   > (service-role). The finding is unchanged and so is the fix: the REVOKE is what holds, because
   > a route gate never was the thing standing between `authenticated` and this function.
5. **RLS on `lens_versions`, `client_workspaces`, and `client_workspace_audit_log` does not fire.** `SECURITY DEFINER` runs the body as the function owner (migration owner / postgres), which has all-table privileges. Per-row policies — including B5's `changed_by = auth.uid()` policy on the audit table — are not consulted inside the function body.

## What Didn't Work

- **"Staff gate at the route is enough."** True only when the route is the only caller. A `GRANT EXECUTE ... TO authenticated` opens a second caller — any signed-in PostgREST client — that never touches the route. The route gate is necessary but not sufficient.
- **"RLS will catch unauthorized mutations."** RLS doesn't run inside `SECURITY DEFINER`. The function body's `UPDATE`s and `INSERT` execute with the definer's privileges, which bypass RLS by definition. Hardening RLS on `lens_versions` or `client_workspaces` would not have helped.
- **B5's `client_workspace_audit_log` insert policy (`changed_by = auth.uid()`).** Correctly authored, but irrelevant in this code path — the INSERT runs inside a `SECURITY DEFINER` function as the definer, not the JWT caller, so the policy is skipped. The invariant "audit attribution = `auth.uid()`" only holds if every writer either runs with the caller's JWT or has had its GRANT locked down.
- **The original autofix review.** Read the function body for atomicity, the `SET search_path = public` hardening, and the "staff gate at the route" comment — then skipped the GRANT block as an implementation detail. The CVE was four lines below the body it inspected.
- **The function's own header comment.** "RLS would not help here since the service-role client bypasses it anyway" is technically true but describes only the *legitimate* caller. It anchored the reviewer on the route-+-service-role path and never prompted "who else can reach this function?"

## Solution

Migration `supabase/migrations/20260513_revoke_promote_master_definitive_from_authenticated.sql`:

```sql
REVOKE EXECUTE ON FUNCTION public.promote_master_to_definitive(uuid, uuid, uuid) FROM authenticated;
REVOKE EXECUTE ON FUNCTION public.promote_master_to_definitive(uuid, uuid, uuid) FROM PUBLIC;
-- service_role grant from the original migration is preserved.
```

That's the entire fix. The legitimate path — route verifies staff via `createStaffWorkspaceSession`, then calls `.rpc(...)` on the service-role client — keeps EXECUTE through the existing `service_role` grant. The illegitimate path — `.rpc(...)` from a browser-side authenticated Supabase client — gets `permission denied for function promote_master_to_definitive` at the Postgres layer before a single row is touched.

The `p_user_id` parameter stays in the signature. It's still needed: when the route calls the function via the service-role client, `auth.uid()` returns NULL inside the function (service_role contexts have no JWT subject), so the route must pass the end-user's identity explicitly for audit attribution. The fix is at the GRANT layer, not the signature.

> ⚠️ **Update (2026-06-19):** the durable rule revokes `anon` too — `REVOKE EXECUTE ... FROM PUBLIC, anon, authenticated`. On Supabase, `ALTER DEFAULT PRIVILEGES` auto-grants `anon`+`authenticated` on every `CREATE FUNCTION`, so `REVOKE FROM PUBLIC` (or even `FROM PUBLIC, authenticated`) is insufficient. See [`./supabase-default-privileges-revoke-public-insufficient.md`](./supabase-default-privileges-revoke-public-insufficient.md).
>
> A 2026-06-19 blanket probe found `promote_master_to_definitive` had become `authenticated`+`anon`-executable **again** on prod. See the mechanism correction below for what did and did not cause that.
>
> ✅ **Resolved (2026-06-23, issue #270).** Re-verified 2026-07-14: `promote_master_to_definitive` is `service_role`-only, and **all 19 `SECURITY DEFINER` functions in `public` are clean** — zero executable by `anon` or `authenticated`.
>
> 🔬 **Mechanism corrected (2026-07-25, PR #442).** This entry previously blamed the 2026-06-19 regression on `CREATE OR REPLACE` re-applying the default grants, and warned that "any `CREATE OR REPLACE` of this function silently re-opens it." **That attribution was wrong**, and it pointed at the wrong hazard. Measured on PG17 and confirmed against prod `proacl`:
>
> | redefinition | `anon` afterwards |
> |---|---|
> | `CREATE FUNCTION` (new object) | **true** — default privileges attach |
> | `CREATE OR REPLACE` of an EXISTING function | **false** — the existing ACL is preserved |
> | `DROP` + `CREATE` (i.e. a signature change) | **true** — a new object, so they attach again |
>
> `ALTER DEFAULT PRIVILEGES` fires on object *creation*, and a replace does not create an object (same OID). So a footerless `CREATE OR REPLACE` does not re-open anything by itself, and the mechanism this entry used to blame could not have produced the 2026-06-19 regression.
>
> What the migrations *do* carry is a much more ordinary hazard: both [`20260511_create_promote_master_to_definitive_fn.sql:156`](../../../supabase/migrations-archive/20260511_create_promote_master_to_definitive_fn.sql) and [`20260512_promote_master_to_definitive_require_am.sql:164`](../../../supabase/migrations-archive/20260512_promote_master_to_definitive_require_am.sql) end with an **explicit** `GRANT EXECUTE ON FUNCTION promote_master_to_definitive(uuid, uuid, uuid) TO authenticated;` — `20260512` copied `20260511`'s body forward, grant included. Re-running either file after `20260513`'s revoke re-grants it directly.
>
> **Be careful how much that explains.** It is a live re-open hazard whenever either file runs again; it is *not* a demonstrated account of 2026-06-19, because normal ordered once-only migration application would not have re-run them, and no record of the actual trigger survives. A `proacl` snapshot proves today's ACL, not the history. Treat the trigger as unrecovered.
>
> **The rule does not change — but the thing to look for does.** Keep writing the revoke footer (it is idempotent, it covers the signature-change row above, and it makes a file safe against a database where the function does not yet exist). When auditing, grep the migration body for a literal `GRANT ... TO authenticated` carried forward in a copy, rather than treating the `CREATE OR REPLACE` above it as the hazard — and probe `proacl` instead of assuming. `20260725_fix_promote_master_definitive_already_branch.sql` is the first in this chain to drop the explicit grant entirely in favour of the revoke footer.

## Why This Works

The trust model post-fix is: *the only Postgres role that can invoke this function is `service_role`, and the only code path that holds a service-role client is server-side code that has already gone through `createStaffWorkspaceSession`*. The route-layer staff check becomes load-bearing — it's now the **only** way to reach the function, not one of two.

The trap is the three-way combination, named explicitly:

1. **`SECURITY DEFINER`** — bypasses RLS in the function body (legitimate: atomic multi-table writes, deterministic locking).
2. **Caller identity as a parameter (`p_user_id`)** — function trusts whatever the caller passes for audit attribution (legitimate when the caller is `service_role` and has already authenticated the user out-of-band).
3. **`GRANT EXECUTE ... TO authenticated`** — opens the function to any signed-in PostgREST client.

(1) + (2) alone are fine for service-role-only functions. (1) + (3) without (2) leaks RLS bypass but at least can't forge attribution. (1) + (2) + (3) is the full primitive: RLS-bypassed writes with attacker-chosen audit attribution, callable from any browser. REVOKE turns off (3), which is the only one that's never legitimate for this shape.

`service_role` retention is correct because `service_role` is itself a privileged role — it's only available server-side, never in client bundles, and PostgREST won't honor it from a JWT-authenticated client. The grant is functionally "trusted server-side code only."

## Prevention

**Rule 1 — Default REVOKE for `SECURITY DEFINER` functions that take caller identity as a parameter.** If the signature contains `p_user_id uuid` (or similar) and the body writes it into audit columns or state changes, the function is only safe behind trusted server code:

```sql
REVOKE ALL ON FUNCTION public.your_fn(...) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.your_fn(...) TO service_role;
```

**Rule 2 — Prefer `auth.uid()` over a parameter when the caller IS the user.** If a function is meant to be called directly by the authenticated user (not via service-role multiplexing), drop the `p_user_id` parameter and use `auth.uid()` in the body. Postgres binds it to the JWT claims; the caller can't forge it. This shrinks the trust surface — no `authenticated` grant required for the function to be safe.

**Rule 3 — Defense-in-depth role assertion.** When a function MUST accept a user_id parameter AND (rarely) be callable from `authenticated`, guard the top of the body:

```sql
IF current_setting('role', true) NOT IN ('service_role', 'postgres') THEN
  RAISE EXCEPTION 'forged caller: this function can only be invoked by service-role contexts';
END IF;
```

Belt-and-suspenders behind the REVOKE — catches a later migration that accidentally re-grants.

**Rule 4 — Read the GRANT block during review.** `SECURITY DEFINER` review focuses on body concerns (atomicity, `SET search_path`, idempotency, locking). Add the GRANT block to the checklist: *which roles can call this, and is each one trusted to pass honest parameters?* Two-thirds of the security model lives in those four lines at the bottom of the migration.

**Rule 5 — Comments name illegitimate callers too.** A `SECURITY DEFINER` function comment should not just describe the intended caller. Rewrite:

> ~~"RLS bypass is OK because only service_role calls this."~~

as:

> "RLS bypass is OK because only `service_role` *can* call this — `authenticated` and `PUBLIC` are REVOKEd in the GRANT block below. The `p_user_id` parameter is trusted because `service_role` callers are server-side staff-gated code."

The reviewer who reads the comment is then primed to verify the GRANT block matches.

**Legitimate counter-example.** `GRANT EXECUTE ... TO authenticated` is NOT inherently wrong — it's wrong specifically when (1) and (2) above are also present. A read-only function with no caller-identity parameter (e.g., `search_news(query text)` in `supabase-postgres-full-text-search-with-ranking.md`) is safe to grant to authenticated because there's no attribution to forge and no state to mutate.

**Related correct patterns in this same PR:** `try_acquire_api_lease` / `release_api_lease` (B9) and `replace_current_editorial_guideline_version` (B2) all REVOKE from `PUBLIC` + `authenticated` and GRANT to `service_role` only — shipped correctly from day one. The fix for `promote_master_to_definitive` brings it in line with the rest of the surface.

**CLAUDE.md gotcha (added in B9):** *"Clients section RPCs: `SECURITY DEFINER` functions that mutate Master Lens / editorial-guideline state must REVOKE EXECUTE FROM authenticated, PUBLIC and GRANT TO service_role only. The function bodies take `p_user_id` / `p_scope` as parameters, so an open `authenticated` grant lets any signed-in user forge audit attribution (sec-new-01)."* Treat this as the canonical reminder when adding the next such RPC.

## Related Issues

- [`docs/solutions/integration-issues/supabase-advisory-lock-leak-postgrest-pgbouncer-row-lease-2026-05-12.md`](../integration-issues/supabase-advisory-lock-leak-postgrest-pgbouncer-row-lease-2026-05-12.md) — Sister doc from the same PR #222 multi-agent review session. New `try_acquire_api_lease` / `release_api_lease` functions ship with the correct `REVOKE FROM PUBLIC, authenticated; GRANT TO service_role` pattern this doc retroactively applies to `promote_master_to_definitive`.
- [`docs/solutions/architecture-issues/credit-based-billing-ai-video-generation.md`](../architecture-issues/credit-based-billing-ai-video-generation.md) — Documents the safe baseline pattern (`REVOKE FROM PUBLIC + GRANT TO service_role` on SECURITY DEFINER credit RPCs) as positive guidance. The new doc here is the negative counterpart that shows what happens when the rule is missed.
- [`docs/solutions/architecture-decisions/atomic-credit-system-with-postgres-functions.md`](../architecture-decisions/atomic-credit-system-with-postgres-functions.md) — Foundational doc establishing the SECURITY DEFINER convention. Uses the correct grant pattern from day one — the convention this fix restores.
- [`docs/solutions/security-issues/pr167-carousel-rls-bypass-template-batching.md`](./pr167-carousel-rls-bypass-template-batching.md) — Sibling vulnerability in the "RLS-bypass family." That vector was a server-side `serviceClient` used without ownership verification; this one is an `authenticated`-role RPC reaching a SECURITY DEFINER function. Same root family ("permissive plumbing decision bypasses scoped DB access"), different attack surface.
- [`docs/solutions/security-issues/postgrest-filter-injection-unsanitized-interests-2026-04-06.md`](./postgrest-filter-injection-unsanitized-interests-2026-04-06.md) — Sibling vulnerability. Both are "authenticated user can directly drive a sensitive PostgREST operation"; that one was filter injection on a query, this one is a privilege-escalation function call.
- [`docs/solutions/security-issues/social-media-posting-idor-cross-platform-hardening.md`](./social-media-posting-idor-cross-platform-hardening.md) — Sibling pattern. Both accept trusted-looking client input (`video_url` there, `p_user_id` here) without server-side ownership/identity verification. IDOR / attribution-forgery family.
- [`docs/solutions/code-review/ce-code-review-batched-residual-resolution-workflow-2026-05-12.md`](../code-review/ce-code-review-batched-residual-resolution-workflow-2026-05-12.md) — Originating context. PR #222's B5 batch added the `client_workspace_audit_log.changed_by = auth.uid()` policy that the SECURITY DEFINER bypass invalidates. The post-merge ce-code-review that caught sec-new-01 is the same review chain as this batched-residual-resolution workflow.
- [`docs/solutions/integration-issues/supabase-postgres-full-text-search-with-ranking.md`](../integration-issues/supabase-postgres-full-text-search-with-ranking.md) — Counter-example. `search_news` is granted EXECUTE to `authenticated` and that's correct — the function is read-only with no caller-identity parameter, so there's no attribution to forge and no state to mutate. Keeps the prevention rule precise: "REVOKE from authenticated" applies specifically to SECURITY DEFINER functions that take user identity as a parameter, not to all SECURITY DEFINER functions.
- PR #222 (merged commit `27dc5d8a`): original migrations `20260511_create_promote_master_to_definitive_fn.sql` + `20260512_promote_master_to_definitive_require_am.sql` introduced the vulnerable grant. B9 commit `b114556d` shipped the REVOKE fix.
