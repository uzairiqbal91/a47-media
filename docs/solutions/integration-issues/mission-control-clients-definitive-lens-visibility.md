---
title: "Mission Control + Clients sidebar disagree: a silent PostgREST 400 emptied the Definitive-lens gate, and single-owner RLS hid colleagues' client workspaces"
date: 2026-06-29
category: integration-issues
module: mission-control-clients-visibility
problem_type: integration_issue
component: database
symptoms:
  - "Mission Control client list and the left WorkspaceSidebar 'Clients' list were inconsistent and both wrong"
  - "Lens-less client 'German Saudi Hospital' appeared where it should have been gated out (no Definitive master lens)"
  - "Live clients 'Geo' and 'HarPalGeo' (with Definitive master lenses, owned by another staff user) were missing from the sidebar"
  - "`.is('archived_at', null)` on lens_versions returned HTTP 400 (column does not exist); the swallowed error left the Definitive-lens Set empty so the gate filtered out everyone"
  - "Opening a colleague's client workspace at /w/[workspaceId] returned 404: cross-staff workspaces were listed but not openable"
root_cause: scope_issue
resolution_type: code_fix
severity: high
related_components:
  - "src/app/mission-control/page.tsx"
  - "src/app/mission-control/layout.tsx"
  - "src/app/w/[workspaceId]/layout.tsx"
  - "src/lib/clients/staff-client-list.ts"
  - "src/lib/clients/client-crud.ts"
  - "src/lib/workspace/staff-workspace-client.ts"
tags:
  - supabase-rls
  - postgrest
  - mission-control
  - client-workspaces
  - lens-versions
  - cross-staff-visibility
  - definitive-lens
  - silent-error
---

# Mission Control client list and sidebar disagreed: a silent PostgREST 400 plus a single-owner RLS query

## Problem
The Mission Control client list (`/mission-control`) and the left `WorkspaceSidebar` "Clients" list showed different — and both wrong — sets of client workspaces. A lens-less client ("German Saudi Hospital") appeared where it should have been gated out, while live clients owned by a different staff user and carrying Definitive master lenses ("Geo", "HarPalGeo") were missing entirely. Opening a colleague's workspace at `/w/[workspaceId]` 404'd even when it was listed. Two independent root causes compounded into one confusing surface.

## Symptoms
- Mission Control intermittently rendered "No active clients yet" (empty) for everyone, or an otherwise incorrect set.
- The sidebar showed the current user's own workspaces (including a lens-less one) and omitted colleagues' live clients — so the sidebar and the Mission Control main panel disagreed.
- Opening a colleague's workspace at `/w/[workspaceId]` returned 404 (`notFound()`).
- Postgres logs spammed `column lens_versions.archived_at does not exist`.
- Live `curl` against PostgREST: the Definitive-gate query returned HTTP 400 with the bad `archived_at` filter present, HTTP 200 with it removed.

## What Didn't Work
- Reading the source in isolation was actively misleading: the code *looked* like it should show exactly the Definitive set and exclude lens-less clients — the opposite of what the user saw. The contradiction only resolved after querying live data and the DB schema (confirming `lens_versions` has no `archived_at` column) and reproducing the 400 via `curl` plus the Postgres logs.
- Trusting CLAUDE.md's documented "cross-staff visibility" model — assuming RLS already implemented it. The actual `pg_policy` on `client_workspaces` was single-owner only. Navigating to a colleague's `/w/[id]` as the logged-in staff user confirmed the 404, proving the policy was never there.

## Solution
Two root causes, two fixes, plus consolidation into one shared helper so the surfaces can't drift again.

### Root cause 1 — a "defensive" filter referenced a nonexistent column, and the error was swallowed
`mission-control/page.tsx` gates `client_workspaces` down to those whose lens has a current, definitive `master` version by querying `lens_versions`. A "defensive filters" commit added `.is('archived_at', null)` to that query. But `lens_versions` is not soft-deleted — only `lenses` and `client_workspaces` carry `archived_at`. PostgREST 400s the whole query, and the code never checked the error.

Before:
```ts
const definitiveLensIds = new Set<string>()
if (lensIds.length > 0) {
  const { data: versions } = await service
    .from('lens_versions')
    .select('lens_id')
    .in('lens_id', lensIds)
    .eq('lens_type', 'master')
    .eq('is_definitive', true)
    .eq('is_current', true)
    .is('archived_at', null)   // <-- column does not exist → 400
  for (const v of versions ?? []) { /* never runs: versions is null */ }
}
```
On the 400, `versions` is `null` and the loop never runs, so `definitiveLensIds` stays empty and *every* workspace is filtered out → empty Mission Control.

After — remove the bad filter and surface the error:
```ts
const { error, data: versions } = await service
  .from('lens_versions')
  .select('lens_id')
  .in('lens_id', lensIds)
  .eq('lens_type', 'master')
  .eq('is_definitive', true)
  .eq('is_current', true)        // no archived_at filter
if (error) console.error('[mission-control] lens_versions query failed:', error)
```

### Root cause 2 — the sidebar used a single-owner RLS query with no gate
`WorkspaceSidebar` is rendered by both `mission-control/layout.tsx` and `w/[workspaceId]/layout.tsx`. Both fetched the client list with a user-bound Supabase client:
```ts
supabase
  .from('client_workspaces')
  .select('id, name, slug')
  .is('archived_at', null)
  .order('created_at', { ascending: false })
```
RLS on `client_workspaces` is single-owner only — policy `owner_all` USING `(created_by = auth.uid()) AND archived_at IS NULL`. No cross-staff SELECT policy exists. So the sidebar returned only the current user's own workspaces, with no Definitive-lens gate (hence the lens-less "German Saudi Hospital" leaking in). The Mission Control main panel, by contrast, used the *service* client after an `is_staff()` check plus the Definitive gate — which is why the two lists diverged. And `/w/[workspaceId]`'s detail query was also user-bound, so a staff user opening a colleague's workspace got a 404: workspaces listed in the panel weren't openable.

### Fix — one shared helper, service client behind an `is_staff()` check
New `src/lib/clients/staff-client-list.ts` centralizes both the Definitive gate and the staff-scoped list:
```ts
export async function getDefinitiveLensIds(client, lensIds): Promise<Set<string>> {
  const ids = new Set<string>()
  if (lensIds.length === 0) return ids
  const { error, data } = await client
    .from('lens_versions')
    .select('lens_id')
    .in('lens_id', lensIds)
    .eq('lens_type', 'master')
    .eq('is_definitive', true)
    .eq('is_current', true)
  if (error) {
    console.error('[staff-client-list] lens_versions query failed:', error)
    return ids
  }
  for (const v of data ?? []) if (v.lens_id) ids.add(v.lens_id)
  return ids
}

export async function listStaffClientWorkspaces(userId): Promise<StaffClientWorkspace[]> {
  const service = await createServiceClient()
  const { data: isStaff, error } = await service.rpc('is_staff', { uid: userId })
  if (error || isStaff !== true) return []   // non-staff get nothing; Clients section is staff-only
  const { data: rows } = await service
    .from('client_workspaces')
    .select('id, name, slug, lens_id')
    .is('archived_at', null)
    .order('created_at', { ascending: false })
  const workspaces = rows ?? []
  const lensIds = workspaces.map(w => w.lens_id).filter(Boolean)
  const definitive = await getDefinitiveLensIds(service, lensIds)
  return workspaces
    .filter(w => w.lens_id && definitive.has(w.lens_id))
    .map(/* id, name, slug, lens_id */)
}
```
Wiring:
- `mission-control/page.tsx` now calls `getDefinitiveLensIds(service, lensIds)` instead of its inline copy.
- `mission-control/layout.tsx` and `w/[workspaceId]/layout.tsx` render `listStaffClientWorkspaces(user.id)` for the sidebar → the sidebar and the panel are now built from the same source + gate.

The `/w/[workspaceId]` detail query becomes an owner fast-path with a staff fallback at the verified service-client boundary:
```ts
const { data } = await supabase
  .from('client_workspaces')
  .select(DETAIL_SELECT)
  .eq('id', workspaceId)
  .is('archived_at', null)
  .maybeSingle()          // owner via RLS
let workspace = data
if (!workspace) {
  const { data: isStaff } = await supabase.rpc('is_staff', { uid: user.id })
  if (isStaff === true) {
    const service = await createServiceClient()
    const { data: staffWs } = await service
      .from('client_workspaces')
      .select(DETAIL_SELECT)
      .eq('id', workspaceId)
      .is('archived_at', null)
      .maybeSingle()
    workspace = staffWs ?? null
  }
}
if (!workspace) notFound()
```
This keeps single-owner RLS intact (no broad SELECT policy added); the staff bypass lives at the verified service-client boundary, mirroring the existing `createStaffWorkspaceSession` helper in `src/lib/workspace/staff-workspace-client.ts`. Writes and agent tool executors stay single-owner.

## Why This Works
- The 400 disappears because the gate no longer references a nonexistent column, so the Definitive set is populated correctly instead of collapsing to empty. Surfacing the error via `console.error` means a future contract break fails loud rather than silently emptying the list.
- The sidebar and the panel now share exactly one gate (`getDefinitiveLensIds`) and one source (`listStaffClientWorkspaces`), so they cannot drift. Using the service client *after* an `is_staff()` check grants staff cross-visibility without weakening `client_workspaces` RLS, which is intentionally single-owner because writes must stay owner-scoped.
- The `/w` detail owner-fast-path-then-staff-fallback makes every link the sidebar renders actually openable — the list surface and its detail/open surface now share the same access model, so there are no listed-but-404 entries.

## Prevention
- Never filter a PostgREST/Supabase query on a column that may not exist. `lens_versions` is not soft-deleted — only `lenses` and `client_workspaces` have `archived_at`. "Defensive" copy-paste filters can introduce silent 400s. Verify with `SELECT column_name FROM information_schema.columns WHERE table_name='lens_versions'` (or `list_tables`) before adding a filter.
- Always check the `error` from supabase-js queries that gate security or visibility. A swallowed 400 silently produced wrong results. At minimum log it; prefer failing closed and loud.
- Keep ONE shared predicate for a cross-cutting rule (`getDefinitiveLensIds`). Duplicating the `lens_versions` gate across page/layout/CRUD invites exactly the drift CLAUDE.md had already flagged.
- `client_workspaces` RLS is intentionally single-owner. For cross-staff visibility, use the verified service-client pattern (`listStaffClientWorkspaces` / `createStaffWorkspaceSession`) after `is_staff()`, NOT a broad RLS SELECT policy. Document this so nobody "fixes" it by loosening RLS.
- A list/nav surface and its detail/open surface MUST share the same access model — otherwise you get listed-but-404 links. When adding a list, confirm every item it renders is openable by the same viewer.
- Add a regression check: assert the `lens_versions` gate query returns 200 (no `archived_at`), and that the sidebar list equals the Mission Control panel list for a staff user.

## Related Issues
- `docs/WORKSPACE-MODEL.md` — the two coexisting workspace ownership models (single-owner via `createWorkspaceScopedClient` vs cross-staff via `createStaffWorkspaceSession`). The canonical reference this fix implements; the Sidebar/Mission-Control divergence was a real instance of the "never collapse the two" rule.
- `docs/solutions/security-issues/security-definer-rpc-granted-to-authenticated-bypasses-staff-gate-2026-05-12.md` — closest sibling on the same surface and primitives (`is_staff()`, `createStaffWorkspaceSession`, lens Definitive state, service client vs RLS). That doc is the *privilege-escalation* failure (an RPC open to `authenticated` bypassing the staff gate); this is the *inverse* — the staff/Definitive gate silently passing nobody. Same lesson: staff access belongs at the verified service boundary, not in `client_workspaces` RLS.
- `docs/solutions/logic-errors/editorial-guideline-version-history-select-strip-undefined-url-2026-05-12.md` — same failure family: a silent PostgREST select/column-contract mismatch in `src/lib/clients` that surfaces far from its cause.
- `docs/solutions/architecture-decisions/mission-control-ux-redesign-agent-centric-platform.md` — architectural context for the Mission Control surface this bug lived in.
- `src/lib/workspace/staff-workspace-client.ts` — `createStaffWorkspaceSession`, the existing verified service-client boundary this fix mirrors.
