---
title: 'Staff-gate pages use the is_staff RPC — and why it is not "RLS-safe"'
date: 2026-07-24
category: docs/solutions/conventions
module: Client workspaces / Mission Control staff gate (authorization)
problem_type: convention
component: authentication
severity: medium
applies_when:
  - gating a Next.js server page or route on staff status
  - swapping a direct publishers.select('is_staff') read for the is_staff RPC
  - reasoning about whether a Supabase SECURITY INVOKER RPC bypasses RLS on the underlying table
  - reviewing a code comment that justifies the is_staff RPC as 'RLS-safe'
tags:
  - is-staff
  - staff-gate
  - rls
  - security-invoker
  - authorization
  - supabase-rpc
  - fail-closed
related_components:
  - database
---

# Staff-gate pages use the is_staff RPC — and why it is not "RLS-safe"

## Context

Staff-only server surfaces are a recurring, security-sensitive shape in this codebase: a Next.js page or API route that a normal publisher must never see, and that a staff member must always reach. Getting the gate wrong in either direction is a real failure — a leak if a non-staff user slips through, an outage for the team if a genuine staff member is bounced off their own tools.

ENG-125 (PR #436, merged 2026-07-24, merge commit `4192e47c`) moved the archived-clients page to `/mission-control/archived` and, while doing so, swapped its staff gate. The old gate read the flag directly:

```ts
const { data } = await supabase
  .from('publishers')
  .select('is_staff')
  .eq('id', user.id)
  .single();
if (data?.is_staff !== true) redirect('/dashboard');
```

The new gate calls the shared RPC instead:

```ts
const { data: isStaff } = await supabase.rpc('is_staff', { uid: user.id });
if (isStaff !== true) redirect('/dashboard');
```

The change itself is good — it aligns the page with the 15+ existing call sites. But the PR's own code comment justified it by calling the RPC "RLS-safe" and claiming the direct select "is easy to bounce a real staff member off their own archived list." A code review flagged that rationale as **imprecise** and corrected the comment (review commit `38a93674`). This doc records the accurate model so future agents reach for the RPC for the right reasons — and don't carry the misconception into new gates.

## Guidance

### The canonical staff-gate shape

Every staff-only server page or route follows the same ordered steps. The order matters:

1. Resolve the authenticated user.
2. Call `supabase.rpc('is_staff', { uid: user.id })` on the **user-scoped** client.
3. Fail closed: `if (isStaff !== true) redirect('/dashboard')` (or the route's 403 equivalent).
4. **Only after** the gate passes, fetch the protected data — for the archived list, via `createServiceClient()` (service-role, RLS-bypassing).

Step 4 is why step 3 cannot be skipped or reordered. The list data is read with a service-role client that deliberately bypasses RLS, so RLS on the data query protects nothing here. The `is_staff` gate is the *entire* protection. Move the service-role fetch above the gate and the page leaks regardless of how the check is written.

### The accurate security model

`is_staff(uid uuid)` is `LANGUAGE sql STABLE` and **SECURITY INVOKER** — there is no `SECURITY DEFINER` clause (`supabase/baseline/0001_public_schema.sql:574`; also `supabase/migrations-archive/20260511_add_is_staff_to_publishers.sql:42`). Its body is:

```sql
SELECT COALESCE((SELECT is_staff FROM publishers WHERE id = uid), false)
```

It is granted to `anon`, `authenticated`, and `service_role` (`supabase/baseline/0001_public_schema.sql:8859-8861`), so a user-scoped client can execute it.

Because it is SECURITY INVOKER and the planner inlines STABLE SQL, the inner `SELECT ... FROM publishers WHERE id = uid` runs **as the caller's role** and is **still subject to RLS on `publishers`**. The RPC does **not** bypass RLS. For a staff member checking their own row, the RPC and the direct `.select()` read the *same self-row* under the *same* publishers RLS policy. So the RPC is not fundamentally "more RLS-safe" than the direct select — that was the imprecise part of the original comment.

### The true reasons to prefer the RPC

The RPC is still the right call — just for different, precise reasons:

1. **COALESCE robustness.** `COALESCE(..., false)` returns a clean `false` when the row is missing or blocked, rather than the `.single()` PGRST116 error that a direct select raises on zero rows. CLAUDE.md explicitly notes that publishers reads can hit PGRST116 and must be handled; the RPC handles it by construction.
2. **Consistency.** It matches the 15+ existing call sites (see below), so reviewers and future agents read one pattern everywhere.
3. **Fail-closed by default.** On any RPC error, `data` is `null`, so `isStaff !== true` is `true` and the user is redirected. The gate closes on failure instead of opening.

Optionally, capture the error and log it so a *systemic* RPC outage — the failure mode that would bounce real staff — leaves a signal instead of silently redirecting everyone:

```ts
const { data: isStaff, error } = await supabase.rpc('is_staff', { uid: user.id });
if (error) console.error('is_staff RPC failed', error);
if (isStaff !== true) redirect('/dashboard');
```

The ENG-125 pages do exactly this.

### Don't confuse this with the SECURITY DEFINER hazard

There is a separate, opposite trap already documented: a **SECURITY DEFINER** RPC granted to `authenticated` can silently bypass a staff gate, because its body runs with the definer's privileges and ignores the caller's RLS (`docs/solutions/security-issues/security-definer-rpc-granted-to-authenticated-bypasses-staff-gate-2026-05-12.md`). `is_staff` is **not** SECURITY DEFINER, so it is not that trap. The naming overlap — a "staff" RPC and "SECURITY DEFINER staff-gate bypass" — is exactly why the distinction is worth stating: check the function's security mode before reasoning about what it bypasses.

## Why This Matters

A wrong mental model — "the RPC bypasses RLS, so it's the safe way to check staff" — invites unsafe generalizations. An agent holding that belief might reach for `is_staff` expecting it to see rows the caller can't, or might write a *new* SECURITY DEFINER function on the same assumption and actually create the bypass hazard. The correct framing is narrow and defensible: the RPC is preferred for **COALESCE robustness, call-site consistency, and fail-closed behavior**, not because it escapes RLS. It doesn't.

The second load-bearing fact is that on these pages **the gate is the protection, not the data query's RLS**. Because the archived list is fetched with `createServiceClient()` after the check, there is no RLS backstop under it. That makes the ordering (auth → gate → service-role fetch) a hard requirement rather than a stylistic preference, and makes a fail-closed gate essential rather than nice-to-have.

What lets a plain flag read stand in for authorization at all is that the flag is **unforgeable by DB construction** (session history). `publishers.is_staff` is `boolean DEFAULT false NOT NULL` (`supabase/baseline/0001_public_schema.sql:2880`), so an absent or unknown value resolves to non-staff — fail-closed at the column shape. Client-side escalation is blocked at the database: the `prevent_self_update_is_staff` BEFORE-UPDATE trigger plus the INSERT guard in `supabase/migrations/20260722_publishers_privileged_columns_block_insert.sql` close the self-grant paths. Because the flag cannot be forged, a read of it — however routed — is authoritative; the routing choice (RPC vs direct select) is therefore about robustness and consistency, not trust.

Relatedly, an RLS-scoped client can *under*-grant staff on other surfaces: a prior review found a staff "approve" button using the RLS-scoped client would 404 on a client's content, because RLS denied the read the plan assumed staff already had (session history; issue #393). That is the mirror-image failure of a leak, and the reason staff surfaces resolve access explicitly — the `is_staff` gate, then a service-role fetch — rather than leaning on RLS to grant it.

## When to Apply

Reach for this doc when:

- Adding a new staff-only server page or API route, and you need the gate shape.
- Reviewing one, and deciding whether the gate is correct and correctly ordered relative to any service-role fetch.
- Choosing between `supabase.rpc('is_staff', ...)` and a direct `publishers.select('is_staff')` — prefer the RPC, for the reasons above.
- Writing or reviewing a **rationale comment** about a staff gate. Do not describe the RPC as "RLS-safe" or claim it avoids bouncing real staff on RLS grounds; say what is true — COALESCE-clean on missing rows, consistent with existing call sites, fail-closed.
- You see a "staff" RPC and are about to reason about whether it bypasses RLS — check its security mode (`SECURITY INVOKER` vs `SECURITY DEFINER`) first.

Existing call sites that follow the pattern (codebase-wide): `src/app/mission-control/page.tsx:30`, `src/app/dashboard/clients/[workspaceId]/page.tsx:21`, `src/app/w/[workspaceId]/layout.tsx:71`, `src/app/mission-control/archived/page.tsx`, `src/app/dashboard/clients/archived/page.tsx`, plus multiple `src/app/api/**` routes.

## Examples

### Before — direct select (works, but PGRST116-fragile and off-pattern)

```ts
const supabase = await createClient();
const { data: { user } } = await supabase.auth.getUser();
if (!user) redirect('/auth/login');

// Direct read: raises PGRST116 on a missing/blocked row instead of returning false.
const { data } = await supabase
  .from('publishers')
  .select('is_staff')
  .eq('id', user.id)
  .single();
if (data?.is_staff !== true) redirect('/dashboard');
```

### After — is_staff RPC, fail-closed, then service-role fetch

```ts
const supabase = await createClient();
const { data: { user } } = await supabase.auth.getUser();
if (!user) redirect('/auth/login');

// COALESCE(...,false) → clean false on a missing/blocked row; SECURITY INVOKER,
// so the inner read still runs under the caller's publishers RLS (it does NOT
// bypass RLS). Capture the error so a systemic RPC outage leaves a signal.
const { data: isStaff, error } = await supabase.rpc('is_staff', { uid: user.id });
if (error) console.error('is_staff RPC failed', error);
if (isStaff !== true) redirect('/dashboard');

// Gate has passed — only now use the RLS-bypassing service-role client.
const service = await createServiceClient();
const archived = await listArchivedWorkspaces(service);
```

The two reads — the RPC and the old direct select — resolve the same self-row under the same publishers RLS for a staff member checking their own access. The reasons to prefer the `after` form are its clean `false` on a missing row, its consistency with every other gate in the repo, and its fail-closed redirect on error — not any difference in what RLS lets it see.

## Related

- [SECURITY DEFINER RPC granted to authenticated bypasses staff gate](../security-issues/security-definer-rpc-granted-to-authenticated-bypasses-staff-gate-2026-05-12.md) — the CONTRAST / opposite-root-cause sibling. Same surface and primitives, inverse failure: a DEFINER function whose body *does* bypass RLS. This doc formalizes the INVOKER side of that same distinction.
- [Supabase default privileges: REVOKE FROM PUBLIC is insufficient](../security-issues/supabase-default-privileges-revoke-public-insufficient.md) — names `is_staff` as a legitimate `authenticated`-EXECUTE exception (takes no caller identity, performs no writes, called inside RLS policy expressions); direct support for the "INVOKER, RLS-bound, safe to call from a user client" claim.
- [publishers table column mismatch — silent failure](../logic-errors/publishers-table-column-mismatch-silent-failure.md) — documents the PGRST116 / `.single()` / falsy-coalescing failure modes a bare `publishers.select('is_staff')` is prone to, which the RPC's server-side `COALESCE(...,false)` sidesteps.
- [Mission Control clients — Definitive lens visibility](../integration-issues/mission-control-clients-definitive-lens-visibility.md) — canonical prior usage of the "service-role fetch AFTER an `is_staff()` check" pattern across the same staff surfaces.
- [content_outputs SELECT staff arm — RLS review](../security-issues/content-outputs-select-staff-arm-rls-review-2026-07-22.md) — shows `is_staff` used inside an RLS policy expression, and the `trg_protect_is_staff` guard behind the flag.
- Related issues: #357 (client_workspaces.owner_all missing `is_staff` gate), #393 (staff-wide Mission Control access gated on `is_staff`).
