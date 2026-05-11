---
date: 2026-05-11
type: feat
origin: docs/brainstorms/2026-05-11-002-clients-onboarding-gate-requirements.md
status: completed
---

# feat: Clients onboarding gate — /clients as single creation surface, MC filtered to Definitive

## Summary

Make `/clients` the only path to create A47 clients. Six units: staff-gate all workspace-creation and read surfaces (`POST /api/workspaces`, `POST /api/workspaces/migrate`, `GET /api/workspaces`, `GET /api/workspaces/[id]`), remove Mission Control's create affordance and switch its data path to a service-client + staff-check (RLS-bound `auth.uid()` filter would bifurcate visibility across staff), add an "Add client" dialog on `/clients`, render a soft "Complete intake" banner on the detail page, delete the 4 existing test workspaces via a tracked migration, and add an `am_user_id` required check to the Definitive flip. The Mission Control gate uses an `EXISTS (lens_versions.is_definitive = true)` subquery rather than the bare `lens_id IS NOT NULL` invariant.

---

## Problem Frame

The Clients section shipped under `feat/clients-section-house-lens-pipeline` (plan `docs/plans/2026-05-11-001-feat-clients-section-house-lens-pipeline-plan.md`, status: completed) left two surfaces over the same `client_workspaces` table:

- `/dashboard/clients` is a staff-only CRM view.
- `/mission-control` is the operator-facing workspace list with a "Add Client" button that mounts `CreateWorkspaceDialog` and writes to `POST /api/workspaces`.

Because both surfaces read the same set of rows with no discriminator, every staff user sees every workspace on both pages — including operator-personal workspaces and pure test artifacts. The 4 workspaces in production today (`testing`, `test xxx brand`, `News site A47`, `Test Fashion Brand`) are test rows from earlier exploration; two reference an operator lens that has no relationship to the Clients pipeline.

Mission Control is also not open to non-staff users yet. Surfacing test data and partially-onboarded clients there sets up downstream rework when the surface opens publicly, and the current creation affordance lets anyone write workspaces that bypass the House Lens onboarding pipeline entirely.

---

## Actors

Carried verbatim from origin (`docs/brainstorms/2026-05-11-002-clients-onboarding-gate-requirements.md`):

- A1. **A47 Staff (`is_staff = true`)** — only role with access to `/clients`. Creates new clients, runs the onboarding pipeline, marks Master Lens Definitive, edits client metadata.
- A2. **External Client (out-of-system)** — provides writing samples, sits for interview. Never logs in.
- A3. **Mission Control (downstream surface)** — consumes clients that have graduated past Definitive. Reads `client_workspaces WHERE archived_at IS NULL AND lens_id IS NOT NULL`.
- A4. **Non-staff publishers (`full_platform_access = true`, `is_staff = false`)** — locked out of `/clients` and all workspace-creation paths.

---

## Key Flows

Carried from origin (F1 add-client, F2 graduate-to-MC, F3 lockout-non-staff). The plan does not redraw them — see origin doc.

---

## Requirements

Tracing back to origin requirements (R1-R12):

**Section access and creation**
- R1, R2, R3 → U1 (POST guard), U3 (Add Client dialog + redirect to detail page)
- R4 → U1 (server guard + remove MC affordance)

**Intake completion**
- R5, R6 → U4 (banner with missing-field list, soft warning)
- R7 → U6 (add the AM-required hard gate to the Definitive flip — the prior plan asserted this but did not implement it; doc-review caught the gap)

**Mission Control gate**
- R8 → U2 (page-level filter using `EXISTS (lens_versions.is_definitive)` subquery, fetched via service-client + staff-check)
- R9 → U2 (no separate cache; the filter is re-evaluated each request)
- R10 → No code change (carried-forward invariant from prior plan's U7)

**Existing data cleanup**
- R11 → U5 (migration)

**Data model invariant**
- R12 → No code change (architectural decision; reflected in Key Technical Decisions)

---

## Implementation Units

### U1. Staff-gate all workspace surfaces (POST, migrate, GET) + remove Mission Control create affordance

**Goal:** Lock down every workspace-creation server route AND every workspace-read server route to staff users, and remove the matching UI affordance from Mission Control. After this unit ships, no non-staff user can create or enumerate `client_workspaces` rows by any path.

**Requirements:** R1, R4 (see origin)

**Dependencies:** None (foundational; U3 depends on this)

**Files:**
- `src/app/api/workspaces/route.ts` (modify — add `is_staff` checks on BOTH `POST` and `GET`, return 403 if false)
- `src/app/api/workspaces/[id]/route.ts` (modify — add `is_staff` check on `GET` so individual workspace records cannot be enumerated by non-staff)
- `src/app/api/workspaces/migrate/route.ts` (modify — add `is_staff` check to the `mode: 'self'` branch so non-staff users with existing lenses cannot bypass the new gate by triggering migration)
- `src/components/mission-control/MissionControlDashboard.tsx` (modify — three correlated cleanup spots: (a) remove the "Add Client" header button at lines ~108-117, (b) remove the `<CreateWorkspaceDialog />` mount around line ~299-304, (c) remove the `createDialogOpen` / `setCreateDialogOpen` state machinery and the `initialShowCreate` prop)
- `src/components/workspace/CreateWorkspaceDialog.tsx` (delete — sole caller is being removed)
- `src/app/mission-control/page.tsx` (modify — three correlated cleanup spots: (a) remove the `searchParams: Promise<{ action?: string }>` param + await, (b) remove the `showCreateDialog={action === 'create'}` prop pass, (c) drop any other prop pass-through tied to the dead create flow)
- `__tests__/api/workspaces/post-staff-guard.test.ts` (new — covers POST 403/401/201 paths)
- `__tests__/api/workspaces/get-staff-guard.test.ts` (new — covers GET list + GET by id 403 for non-staff, 200 for staff)
- `__tests__/api/workspaces/migrate-staff-guard.test.ts` (new — covers migrate `mode: 'self'` 403 for non-staff)

**Approach:**

In each handler (POST `/api/workspaces`, GET `/api/workspaces`, GET `/api/workspaces/[id]`, and the `mode: 'self'` branch of POST `/api/workspaces/migrate`), after `auth.getUser()` succeeds, call `supabase.rpc('is_staff', { uid: user.id })`. On `false` or RPC error, return:

```ts
return NextResponse.json({ error: 'Staff access required' }, { status: 403 })
```

Place each check **before** body parsing or query execution so unauthorized callers don't pay validation/query cost. For the migrate route, the existing `mode: 'all'` branch's admin-via-`ADMIN_USER_IDS` gate stays unchanged — only `mode: 'self'` needs the new check.

Note on PATCH / DELETE: `src/app/api/workspaces/[id]/route.ts` PATCH and DELETE already filter by `.eq('created_by', user.id)`, so they're not unguarded — and post-cutover the workspace owner IS staff. They don't strictly need additional gating in this unit. (Open question: whether to add `is_staff` to PATCH too as defense-in-depth is captured in Resolve During Implementation.)

Remove `CreateWorkspaceDialog` from MC entirely. Confirm via `grep -rn CreateWorkspaceDialog src/` that no other file mounts it (Phase 1 research confirmed `MissionControlDashboard.tsx` is the only caller). The three correlated cleanup spots in MC (button, dialog mount, state machinery) must all be removed together — leaving stale `useState` whose setter is never called is a lint smell to avoid.

Likewise on `src/app/mission-control/page.tsx`, prune the `action` searchParam handling along with the `showCreateDialog` prop pass.

**Patterns to follow:**

- `src/lib/workspace/staff-workspace-client.ts` — staff RPC check pattern (`client.rpc('is_staff', { uid })`)
- `src/app/api/clients/route.ts` U5 — staff-gated GET route shape (auth → service client → `is_staff` RPC → branch)
- `src/lib/clients/sample-lens-generator.ts` — testable-helper pattern; extract the staff-check logic to a helper if useful for tests across all four routes

**Test scenarios:**

- Auth: non-authenticated request → 401 on all four routes (existing behavior, unchanged)
- Non-staff authenticated user POST `/api/workspaces` → 403 with `{ error: 'Staff access required' }`. No row inserted.
- Non-staff authenticated user GET `/api/workspaces` → 403. No rows returned.
- Non-staff authenticated user GET `/api/workspaces/[id]` → 403. No data leaked.
- Non-staff authenticated user POST `/api/workspaces/migrate` with `mode: 'self'` → 403. No workspaces created.
- Staff authenticated user POST `/api/workspaces` with valid body → 201 with the new workspace row. `created_by = user.id`.
- Staff authenticated user GET `/api/workspaces` → 200 with list (full set, since post-cutover all rows are clients).
- Staff authenticated user GET `/api/workspaces/[id]` → 200.
- Body validation still fires after staff check passes — empty POST name still returns 400.
- Slug conflict on POST still returns 409 (existing 23505 handling unchanged).
- Mission Control page renders without the Add Client button and without the `CreateWorkspaceDialog` mount.
- Mission Control page does not pass a `showCreateDialog` prop (dead state machinery removed).
- `Covers AE1.` (non-staff user lockout via Mission Control UI + every API workspace path).

**Verification:** Manual smoke test: sign in as a non-staff user, attempt POST/GET/migrate via curl on each route → 403. Sign in as Andre (staff), attempt POST → 201, GET → 200. Visual check on `/mission-control` for absent Add Client button. Run `npx tsc --noEmit` to catch any dangling import to `CreateWorkspaceDialog`.

---

### U2. Filter Mission Control list to Definitive clients (service-client + EXISTS subquery)

**Goal:** Mission Control's workspace list shows only clients whose Master Lens is currently Definitive, fetched via a service-client + staff-check path so visibility is shared across all staff (the RLS-bound client would bifurcate by `created_by = auth.uid()`). Filter is an `EXISTS` subquery against `lens_versions`, not a bare `lens_id IS NOT NULL` check, so other paths that happen to set `lens_id` cannot leak into MC.

**Requirements:** R8, R9 (see origin)

**Dependencies:** U1 (staff guards on workspace routes; U2 mirrors the same `is_staff` RPC pattern at the page level)

**Files:**
- `src/app/mission-control/page.tsx` (modify — add `is_staff` server-side check after `auth.getUser()`; switch to `createServiceClient()` for the workspaces fetch; add the `EXISTS` subquery filter)
- `src/components/mission-control/MissionControlDashboard.tsx` (modify — add or update the no-clients empty state following DESIGN.md §17 canonical pattern)
- `__tests__/app/mission-control/page-filter.test.ts` (new — assert the query shape, the staff check, and that workspaces without a current Definitive Master Lens are excluded)

**Approach:**

In `src/app/mission-control/page.tsx`, after `auth.getUser()` succeeds, do an `is_staff` RPC check (mirroring `/dashboard/clients/page.tsx`). For non-staff, route them away (the surface stays non-staff-accessible per the original product design, but they get an empty list — see Outstanding Questions for the open product call). For staff, build a `createServiceClient()` and run the workspaces query through it so RLS doesn't filter the result to the caller's owned rows.

The filter is an `EXISTS` subquery on `lens_versions`, not the bare `lens_id IS NOT NULL` invariant. Conceptually:

```sql
SELECT * FROM client_workspaces cw
WHERE cw.archived_at IS NULL
  AND EXISTS (
    SELECT 1 FROM lens_versions lv
    WHERE lv.lens_id = cw.lens_id
      AND lv.lens_type = 'master'
      AND lv.is_definitive = true
      AND lv.is_current = true
  );
```

Via Supabase JS, this requires either an `.rpc()` to a small SQL helper function (cleanest), or a denormalized boolean column we keep in sync (heavier). Recommend creating a small read-only Postgres view or stable function `workspaces_with_definitive_master()` and calling that from the page — keeps the query path declarative. Alternative: do a two-step fetch (workspaces → batched lens-versions lookup → filter in JS), mirroring `listClientWorkspaces` in `src/lib/clients/client-crud.ts`.

The empty state in `MissionControlDashboard.tsx` follows DESIGN.md §17 canonical empty-state pattern:
- `flex flex-col items-center justify-center text-center max-w-[400px] mx-auto py-12`
- Icon (`h-12 w-12 text-muted-foreground`) — `UsersRound` matches the `/clients` nav icon
- Heading (`font-display text-lg font-semibold`): "No active clients yet"
- Description (`text-sm text-muted-foreground`): "Onboard a new client via /clients to graduate them here."
- CTA button linking to `/dashboard/clients`

Use a real `<Link>` for navigation. This is the canonical pattern for dashboard empty states; `ClientsIndexTable`'s navy-hero card is a one-off and should NOT be mirrored on MC.

**Patterns to follow:**

- `src/app/dashboard/clients/page.tsx` U8 — service-client + staff-check page pattern
- `src/lib/clients/client-crud.ts` `listClientWorkspaces` — batched two-step fetch pattern if going JS-side instead of SQL view
- DESIGN.md §17 — canonical empty-state structure (NOT `ClientsIndexTable`'s navy-hero one-off)
- `src/components/clients/ClientsIndexTable.tsx` U8 — illustrative reference only for the row-aesthetic (does not apply to empty state)

**Test scenarios:**

- Given a workspace with `lens_id = null`, the page excludes it (no Definitive master version exists).
- Given a workspace with `lens_id` set but no `lens_versions` row with `is_definitive = true`, the page excludes it (catches the falsifiability case where `lens_id` was set by some other path).
- Given a workspace with `lens_id` set AND a current Definitive Master lens version, the page includes it.
- Given a workspace with `archived_at` set AND a Definitive Master, the workspace is still excluded.
- Given a staff member A who didn't create the workspace, MC shows them workspaces created by staff member B that have a Definitive Master (i.e., visibility is shared across staff — this is the bifurcation regression test).
- Given a non-staff authenticated user, MC's workspaces list returns empty (or the user is routed away — see Outstanding Questions).
- Given zero qualifying workspaces, the empty state renders with the DESIGN.md §17 structure + link to `/dashboard/clients`.
- `Covers AE3.` (graduated client appears on MC) and `Covers AE4.` (refresh-cycle client never disappears — the prior Definitive version stays `is_definitive = true` until the new one is approved).

**Verification:** With the U5 migration applied (no workspaces in DB), MC shows the DESIGN.md §17 empty state. After a smoke-test client is onboarded end-to-end and marked Definitive, the client appears on MC for ALL staff users (verified by signing in as a second staff user — currently requires manually promoting another publisher to `is_staff = true`).

**Pre-merge SQL probe (mandatory, not deferred):** Before merging, run this against the remote DB to confirm the `client_workspaces.lens_id` FK behavior so we know whether a deleted lens row could leave a dangling reference (which would make the bare `lens_id IS NOT NULL` filter unreliable, even though we're using EXISTS):

```sql
SELECT conname, confdeltype, confupdtype
FROM pg_constraint
WHERE conrelid = 'client_workspaces'::regclass
  AND contype = 'f'
  AND pg_get_constraintdef(oid) ILIKE '%lens_id%';
```

If `confdeltype` is `'a'` (NO ACTION, the default), document that lens rows are append-only in the existing pipeline (no DELETE path exists). If it's anything else, surface to the user before continuing — may require additional joins to filter out dangling refs.

---

### U3. "Add client" dialog on `/clients`

**Goal:** A staff user on `/clients` can create a new client via a name-only modal and is redirected to the detail page on success.

**Requirements:** R1, R2, R3 (see origin)

**Dependencies:** U1 (the POST route's staff guard must be in place so we're not adding callers to an open route)

**Files:**
- `src/components/clients/AddClientDialog.tsx` (new — modeled after the Dialog primitive; collects name + visible auto-slug field with edit affordance)
- `src/components/clients/ClientsIndexTable.tsx` (modify — header button "Add client" opens the dialog; empty-state CTA also opens it)
- `src/app/dashboard/clients/page.tsx` (modify only if the table needs a wrapping Client Component for state — likely a small client-side wrapper)
- `__tests__/components/clients/AddClientDialog.test.tsx` (new)

**Approach:**

Component sketch (directional, not implementation specification):

```
<Dialog>
  <Input label="Client name" value={name} onChange={...} />
  <Input label="Slug" value={slug} onChange={...} helperText="Auto-generated from name; edit if needed" />
  <Error inline if 409 returned />
  <Button onClick={submit} disabled={!name || isSubmitting}>Create</Button>
</Dialog>
```

Use `generateSlug(name)` from `src/lib/workspace/workspace-types.ts` (already used by `CreateWorkspaceDialog` — it's a free function, reusable even after the dialog is deleted).

Submit flow:
1. POST `/api/workspaces` with `{ name, slug }` (omit lens_id, brand_kit_id, agent_config — let the server use defaults)
2. On 201 → `router.push('/dashboard/clients/' + response.workspace.id)` and close the dialog. Then `router.refresh()` so the table picks up the new row if the user backs out.
3. On 409 → inline error "A workspace with this slug already exists. Try a different slug." User adjusts and re-submits.
4. On 400 → inline error from response body
5. On 403 → toast.error "Staff access required" + close dialog (this shouldn't happen on `/clients` since the page already gates staff, but defensive)
6. On 500 → inline error + Retry button

Open the dialog from two places: a header button "Add client" on `ClientsIndexTable.tsx`, and the empty-state CTA (`ClientsIndexTable.tsx` already has a TODO comment for this, per U8 of the prior plan).

If the `ClientsIndexTable` is currently a Client Component that receives `clients` as a prop from the page, add `useState` for dialog open/close inside it. If the page is fully Server Component, wrap the table in a small `<ClientsIndexTableClient>` Client Component that owns the dialog state.

**Patterns to follow:**

- `src/components/clients/MergeOverwriteDialog.tsx` U10 — Dialog primitive usage + dismiss + confirm pattern (already shipped in prior plan)
- `src/components/workspace/CreateWorkspaceDialog.tsx` — slug-auto-from-name behavior (being deleted, but reference it before deletion)
- `src/lib/workspace/workspace-types.ts` `generateSlug`, `isValidSlug` — utility reuse
- `sonner` for toasts (already wired)
- `useRouter` from `next/navigation` for the redirect
- DESIGN.md §8 Dialog / Modal — apply the mandated mobile treatment: `sm:max-w-lg` on desktop, `inset-0 rounded-none` on mobile (< sm). The Dialog primitive should already support this via responsive className overrides; if not, wrap the content surface accordingly.

**Slug input behavior (decided):** Input mask on the slug field — character-by-character normalization via `onChange` using `generateSlug`. Matches the pattern in the existing `CreateWorkspaceDialog` being deleted and matches the user's expectation set by seeing auto-generation on the name field. Invalid characters (uppercase, spaces) are silently transformed; an inline error appears only on submit if the resulting slug still fails `isValidSlug` (extremely rare given the mask).

**Test scenarios:**

- Dialog opens when "Add client" header button clicked.
- Dialog opens when empty-state CTA clicked (when no clients exist).
- Name field empty → Create button disabled.
- Typing name auto-populates slug (kebab-case lowercased).
- User edits slug field directly → name no longer regenerates slug.
- Invalid slug characters (uppercase, spaces) → prevented by input mask (character-by-character normalization via `generateSlug` on `onChange`).
- Mobile viewport (< sm breakpoint) → dialog renders full-screen (`inset-0 rounded-none`) per DESIGN.md §8.
- Submit with valid name → POST `/api/workspaces` called with `{ name, slug }`; on 201 navigates to `/dashboard/clients/[id]`.
- Submit returns 409 → inline error "A workspace with this slug already exists" rendered; dialog stays open; user can adjust.
- Submit returns 500 → inline error + Retry button. Retry re-submits.
- Submit returns 403 (defensive) → toast error and dialog closes.
- `Covers AE2.` (Acme Newsroom create flow end-to-end).

**Verification:** Click "Add client" on `/clients`, enter "Acme Newsroom", verify slug auto-generates to "acme-newsroom", click Create, verify navigation to `/dashboard/clients/[id]` on the Sample step. The new workspace appears on the `/clients` list when navigating back; it does NOT appear on Mission Control (because `lens_id` is still null).

---

### U4. Intake banner on client detail page

**Goal:** Staff sees a clear, dismissible-for-session amber banner on the client detail page whenever intake metadata is incomplete, with a direct link to fix it.

**Requirements:** R5, R6 (see origin)

**Dependencies:** U3 (the banner is most useful right after creation, when intake is by definition empty)

**Files:**
- `src/components/clients/IntakeBanner.tsx` (new — pure presentational component, takes the workspace row and renders the banner conditionally)
- `src/components/clients/ClientDetailLayout.tsx` (modify — mount `<IntakeBanner workspace={workspace} />` above `<ClientMetadataHeader />`)
- `__tests__/components/clients/IntakeBanner.test.tsx` (new)

**Approach:**

Banner logic (directional, not specification):

```
const missing: string[] = []
if (!workspace.am_user_id) missing.push('Account manager')
if (!workspace.editorial_owner_name) missing.push('Editorial owner')
if (!workspace.primary_beats?.length) missing.push('Primary beats')
if (!workspace.next_refresh_due) missing.push('Next refresh due')
if (missing.length === 0) return null
```

Render:
- Amber warning surface using DESIGN.md §1 canonical tokens: `bg-amber-50 text-amber-700 border border-amber-200` (NOT `bg-amber-500/10 text-amber-800` — that's badge-scale opacity-blended treatment, wrong for a full-width banner).
- Heading: "Complete intake"
- Body: "Add the missing details to keep this client's record complete: **{joined list}**."
- CTA: link "Edit metadata" that **scrolls** to the metadata header anchor (e.g., `#metadata-header`). Decision: scroll-only, NOT trigger edit mode. `ClientMetadataHeader`'s `isEditing` state is currently private; cross-component state-trigger would require lifting it to `ClientDetailLayout` and changing the header's interface — out of scope for U4. The header has an Edit button right at the top that the user will hit on landing.
- A subtle "Dismiss for this session" close button. **Dismiss state persistence:** uses `useRef` (or a `useState` declared on a memoized handle outside the layout's RSC-re-rendered subtree) so it survives `router.refresh()` from metadata saves. A naive `useState` in `ClientDetailLayout` would reset on every save → dismissed banner reappears immediately, which is a UX regression. Use `useRef` for in-memory persistence within the same browser tab; do NOT use `sessionStorage` (one more state surface to test, not worth it for a soft warning).

The banner is purely informational — it does not block any pipeline step. The Definitive flip's hard gate (`am_user_id` required) is added in U6.

**Visual treatment:** apply DESIGN.md §1 canonical tokens (above) and DESIGN.md §17 padding/typography conventions. The `ExtractedFromTranscriptBadge` is a color-family hint only — it uses opacity-blended amber appropriate to badge scale, and is NOT a structural precedent for a banner-scale component.

**Patterns to follow:**

- `src/components/clients/ExtractedFromTranscriptBadge.tsx` U10 — color-family reference only (NOT structural)
- `src/components/clients/ClientMetadataHeader.tsx` U9 — anchor target for the scroll CTA; add `id="metadata-header"` to its outer wrapper
- DESIGN.md §1 (status colors) and §17 (banner/alert patterns) — canonical visual surface

**Test scenarios:**

- Workspace with all four intake fields missing → banner renders with DESIGN.md §1 amber tokens (`bg-amber-50 text-amber-700 border-amber-200`), lists all four, dismiss button works.
- Workspace with only `am_user_id` missing → banner renders, lists only "Account manager".
- Workspace with all four intake fields populated → banner does not render (returns null).
- Dismiss button click → banner hidden for the rest of the session. **Critical:** dismiss state survives `router.refresh()` from a metadata save (use `useRef` to hold the flag outside RSC-re-rendered state).
- Edit metadata CTA click → scrolls to the metadata header anchor (`#metadata-header`). Does NOT trigger edit mode (decision documented above).
- `Covers AE5.` (new client with no AM → banner visible, Sample step still actionable).

**Verification:** After creating a new client via U3, visit the detail page. Banner visible with DESIGN.md §1 canonical amber tokens (visually inspect the surface). Click "Edit metadata" CTA → page scrolls to header without entering edit mode. Click the header's own Edit button, fill in AM, save → banner re-evaluates and lists only the remaining three (dismiss state, if previously set, persists). Fill in all four → banner disappears.

---

### U5. Delete the 4 existing test workspaces

**Goal:** Remove the 4 specific test workspaces from production (`testing`, `test xxx brand`, `News site A47`, `Test Fashion Brand`) and let CASCADE handle dependent rows. Operator-owned lens rows are preserved.

**Requirements:** R11 (see origin)

**Dependencies:** None (independent data cleanup; can apply anytime before launch)

**Files:**
- `supabase/migrations/20260512_delete_test_client_workspaces.sql` (new — idempotent DELETE by id)
- `__tests__/lib/clients/schema.test.ts` (modify — extend with SQL-string smoke assertions for the new migration, following the existing pattern)

**Approach:**

Migration content (full SQL):

```sql
-- Delete the 4 test workspaces left over from earlier exploration of the
-- Clients section. These predate the cutover to /clients as the single
-- creation surface; deleting them ensures both /dashboard/clients and
-- Mission Control start from an empty, curated state.
--
-- CASCADE behavior:
--   - client_interviews.client_workspace_id → CASCADE (U2 migration)
--   - client_workspace_audit_log.client_workspace_id → CASCADE (U2 migration)
--   - lenses.client_workspace_id → CASCADE (U4-link migration; only deletes lenses
--     OWNED by these workspaces — operator-owned lenses with NULL client_workspace_id
--     are unaffected and survive deletion)
--
-- Idempotent: DELETE with WHERE id IN (...) is a no-op when rows don't exist.
-- Safe in other environments where these UUIDs are absent.

DELETE FROM client_workspaces
WHERE id IN (
  'f5755f71-4899-4558-93cd-fc87c20d2857',  -- testing
  '72337ee9-2312-4585-a175-9811179280cd',  -- test xxx brand
  '532fa39d-08df-46e7-8359-88f55f00039a',  -- News site A47
  'ec7511dc-310f-4097-8bbe-afdf0efab599'   -- Test Fashion Brand
)
AND name IN ('testing', 'test xxx brand', 'News site A47', 'Test Fashion Brand');
```

The `AND name IN (...)` clause is a **name guard against UUID seed reuse**. The threat model is not random UUID collision (negligible); it's deliberate or accidental seed reuse — e.g., a staging branch, fork, or restored `pg_dump` containing rows with the same UUIDs. The shared Neon database (a47-news-neon, per repo memory) increases this risk because the IDs could theoretically land in any preview branch. With the name guard, the worst case becomes a silent no-op in any environment where the UUIDs happen to exist with different names, rather than silent data loss.

Each UUID is verified in the production DB as of 2026-05-11 (Phase 1 research). The 2 referenced operator lens rows (`628ac13f-a5fe-4b95-bf57-60b760af78e9`, `02a95d36-30d0-48e7-93a0-722df7613ba5`) have `client_workspace_id IS NULL` and are not subject to CASCADE — verified via direct SQL query during planning.

Apply via `supabase db push` like all other migrations on this project.

**Patterns to follow:**

- `supabase/migrations/20260511_*.sql` from the prior plan — idempotent migration shape
- `__tests__/lib/clients/schema.test.ts` — SQL-string smoke assertion pattern

**Test scenarios:**

- Migration file contains `DELETE FROM client_workspaces WHERE id IN (...)` with the 4 specific UUIDs (SQL-string assertion).
- Migration file is idempotent: re-running produces no errors (DELETE WHERE IN is naturally idempotent).
- After application (verified manually post-deploy via SQL): `SELECT COUNT(*) FROM client_workspaces` returns 0.
- The 2 referenced operator lenses still exist post-application (verified via SQL).
- `Covers AE7.` (test workspaces removed with CASCADE handling dependents).

**Verification:** Run `SELECT id, name FROM client_workspaces;` on the remote DB after applying — should return 0 rows. Run `SELECT id, name, publisher_id FROM lenses WHERE id IN ('628ac13f...', '02a95d36...')` — both should still exist.

---

### U6. Add `am_user_id` required check to the Definitive flip

**Goal:** Enforce the long-claimed hard gate "AM must be assigned before a Master Lens can be marked Definitive" at the SQL function level. The prior plan and the origin requirements doc both assert this gate exists; doc-review verified it does not. This unit makes the claim true.

**Requirements:** R7, AE6 (see origin)

**Dependencies:** None (independent of U1-U5; can ship in any order alongside them)

**Files:**
- `supabase/migrations/20260512_promote_master_to_definitive_require_am.sql` (new — `CREATE OR REPLACE FUNCTION promote_master_to_definitive(...)` extending the existing SQL function with an `am_user_id IS NOT NULL` check that returns a new `'no_am'` status)
- `src/lib/clients/master-lens-definitive.ts` (modify — extend the `DefinitiveResult` discriminated type to include `{ status: 'no_am' }`, map the new SQL status to the new variant)
- `src/app/api/clients/[workspaceId]/master-lens/[lensId]/definitive/route.ts` (modify — map `{ status: 'no_am' }` to HTTP 400 with `{ error: 'Cannot mark Definitive without an Account Manager assigned. Set am_user_id on the workspace first.' }`)
- `src/lib/clients/master-lens-definitive.test.ts` (extend — add a test case for the new status mapping)
- `__tests__/lib/clients/schema.test.ts` (extend — SQL-string smoke assertions for the new migration's content)

**Approach:**

The existing SQL function `promote_master_to_definitive(p_lens_id, p_version_id, p_user_id)` in `supabase/migrations/20260511_create_promote_master_to_definitive_fn.sql` returns a discriminated table row with `status` text. Extend it with a new status check, inserted before the existing version-locking logic:

```sql
-- After locking the target row but before clearing prior Definitive, check
-- the parent workspace has an AM assigned. The CRM cannot ship a content-
-- generation lens for a client without naming who owns it.
SELECT client_workspace_id INTO v_workspace_id
  FROM lenses WHERE id = p_lens_id;

IF v_workspace_id IS NOT NULL THEN
  PERFORM 1 FROM client_workspaces
    WHERE id = v_workspace_id AND am_user_id IS NOT NULL;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'no_am'::text, NULL::uuid, NULL::timestamptz, NULL::text, NULL::uuid;
    RETURN;
  END IF;
END IF;
```

The check sits inside the same transaction, so it cannot race with a PATCH that assigns the AM (the row would be locked by `FOR UPDATE` on `lens_versions`, but `client_workspaces` is read with a regular SELECT; if absolute serializability matters, add a `FOR SHARE` on the workspace row). For v1, the regular SELECT is fine — the race window is microseconds and the existing PATCH path is staff-only.

Migration is idempotent (`CREATE OR REPLACE FUNCTION`).

JS-side, extend the `DefinitiveResult` type:

```
| { status: 'ok'; … }
| { status: 'not_found' }
| { status: 'stale' }
| { status: 'already_definitive' }
| { status: 'no_am' }   // NEW
```

Map the SQL `status = 'no_am'` to this new variant in `markMasterDefinitive`. The route handler maps `no_am` → HTTP 400.

**Patterns to follow:**

- `supabase/migrations/20260511_create_promote_master_to_definitive_fn.sql` — existing function shape and discriminated-status convention
- `src/lib/clients/master-lens-definitive.ts` — the existing JS discriminated-result pattern
- CLAUDE.md gotcha: `.rpc()` calls destructure `{ data, error }` — never wrap in try/catch

**Test scenarios:**

- Migration file contains `IF NOT FOUND THEN RETURN QUERY SELECT 'no_am'::text` (SQL-string assertion).
- Migration is idempotent (`CREATE OR REPLACE FUNCTION`).
- `markMasterDefinitive` returns `{ status: 'no_am' }` when the workspace has `am_user_id IS NULL`.
- `markMasterDefinitive` returns `{ status: 'ok', … }` when the workspace has `am_user_id` set (regression check that existing paths still work).
- Route handler maps `no_am` to HTTP 400 with a clear error message.
- `Covers AE6.` (Master draft ready, `am_user_id IS NULL`, Definitive submit returns 400 instructing staff to assign an AM first).

**Verification:** End-to-end manual smoke: create a new client via `/clients`, run the pipeline to Master draft, attempt to mark Definitive without filling in AM → 400 error. Assign AM via the metadata header → retry Definitive → 200 success.

---

## Acceptance Examples

Tracing back to origin AE1-AE7. Each is implemented across the units listed:

- AE1 (non-staff lockout in UI + API) → U1 (server guards on POST/GET/migrate + MC affordance removal)
- AE2 (Acme Newsroom create flow end-to-end) → U3 (dialog flow + redirect), U2 (does NOT appear on MC because no Definitive Master version exists)
- AE3 (graduated client appears on MC for ALL staff) → U2 (EXISTS filter + service-client + staff-check path)
- AE4 (refresh cycle preserves MC visibility) → U2 (EXISTS filter; the prior Definitive version stays `is_definitive=true` until the new one is approved, per prior-plan U7 invariant)
- AE5 (intake banner visible, Sample still actionable) → U4 (banner) + no change needed to U10's Sample step
- AE6 (Definitive flip requires AM) → U6 (SQL function returns `no_am` status → route returns 400)
- AE7 (test workspaces removed; operator lenses preserved) → U5 (migration with name-guard)

---

## Key Technical Decisions

- **Reuse `POST /api/workspaces` with a staff guard rather than introducing `POST /api/clients`.** The existing route is already shaped for the work. Routing through a new endpoint would double the surface count and require migrating the only existing caller (`CreateWorkspaceDialog`, which is being deleted anyway). Adding `is_staff` checks at the top of the existing handlers (POST + GET + migrate-self) is leaner and matches the staff-gate pattern already established in U5 of the prior plan. Tradeoff acknowledged: the workspace POST endpoint now serves two product domains (legacy operator workspaces — none remaining post-cutover — and A47-managed clients). A future plan that re-opens MC to non-staff would likely re-split this endpoint.
- **Mission Control gate is `EXISTS (lens_versions.is_definitive = true AND is_current = true)`, not a bare `lens_id IS NOT NULL`.** The bare invariant from U7 of the prior plan is necessary but not sufficient — multiple paths can set `lens_id` (workspace creation, migrate route, manual PATCH) and the bare check doesn't guarantee "is currently A47-managed Definitive client." Tightening to the EXISTS subquery matches the lens-status computation in `client-crud.ts:computeLensStatus` and makes the gate match the CRM's own definition of "Definitive." No new schema either way.
- **Mission Control uses a service-client + `is_staff` check at the page level**, NOT the RLS-bound `auth.getUser()` client. The shared-visibility actor invariant ("all staff see the same list") cannot hold under single-owner RLS on `client_workspaces`. Mirror the pattern in `/dashboard/clients/page.tsx` U8: verify `is_staff(auth.uid())` server-side, then run the workspaces query through `createServiceClient()`.
- **Slug surfacing on collision, not auto-suffix.** The existing `POST /api/workspaces` already returns 409 on 23505. Surfacing the conflict to the user lets them choose a meaningful slug rather than ending up with `acme-newsroom-2`. Matches the operator dialog's current UX.
- **Slug input mask, not "either mask or error".** Character-by-character normalization via `onChange` using `generateSlug`. Matches the user's expectation set by seeing auto-generation on the name field and matches the existing CreateWorkspaceDialog's pattern (being deleted, but the convention persists). An inline error on submit only fires if the masked slug still fails `isValidSlug` (rare).
- **Delete `CreateWorkspaceDialog.tsx` entirely.** Its only mount is in `MissionControlDashboard.tsx`, which is being removed in U1. With U1 also gating the migrate route, the "single creation surface" architectural intent is genuinely load-bearing (not just cosmetic) — keeping the dialog file deprecated would invite future re-introduction. Deleting it makes the intent enforceable via grep.
- **Migration with baked-in UUIDs + name-guard.** Tracked migration is reproducible, version-controlled, and re-runnable in any environment. The `AND name IN (...)` guard prevents silent data loss in environments where the UUIDs happen to be reused (deliberate seed reuse, restored `pg_dump`, or a forked branch). The threat model is environment-level seed reuse, not random UUID collision — the latter is negligible, the former is real on the shared Neon database.
- **Banner is soft; the hard gate (`am_user_id` required) is added in U6 (this plan).** The original plan asserted this gate existed in the prior plan — doc-review verified it does not. U6 makes the claim true by extending `promote_master_to_definitive` to return `'no_am'` when the workspace has no AM assigned. Adding a UI block on Sample / Interview steps would still be friction without value; the server-side check at the Definitive flip is the right place to enforce.
- **Banner dismiss state uses `useRef` (or external state) so it survives `router.refresh()`.** A naive `useState` in the layout resets on every metadata save (since metadata edits trigger `router.refresh()`), which makes the dismiss button useless. `useRef` holds the flag in memory outside the RSC-re-rendered subtree. Not persisted across sessions — that would mask incomplete intake from later staff members.
- **Banner CTA is scroll-only, not state-trigger.** Lifting `ClientMetadataHeader`'s `isEditing` state to `ClientDetailLayout` would expand the file list and surface area. Scroll-to-anchor with the header's existing Edit button is the leaner outcome.

---

## Dependencies / Prerequisites

- All migrations from the prior plan are already applied on remote Supabase (verified during deploy on 2026-05-11 via MCP `apply_migration` calls).
- `andreteow01@gmail.com` is currently the only `is_staff = true` user. Smoke testing requires this state.
- The `is_staff()` SQL helper exists and is callable from PostgREST RPC (`client.rpc('is_staff', { uid })`).
- The `OPENROUTER_API_KEY` env var is configured (required by the existing pipeline; unchanged by this plan).
- `supabase db push` access for applying the U5 migration.

---

## Risk Analysis & Mitigation

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| The staff guard on `POST /api/workspaces` breaks a non-obvious latent caller | Low | Medium | Phase 1 research confirmed `CreateWorkspaceDialog` is the only caller, and it's being deleted in U1. Grep for `/api/workspaces` POST callers as the first step of U1 implementation to catch any I missed. |
| Deleting `CreateWorkspaceDialog.tsx` breaks an import that lints clean but fails at runtime | Low | Low | TypeScript will catch any dangling import at `tsc --noEmit`. Run before merging. |
| Mission Control's empty state hides a real bug (clients with `lens_id` set but visually invisible) | Low | Medium | Add a SQL spot-check in U2's test scenarios: any workspace with `archived_at IS NULL AND lens_id IS NOT NULL` should be in the list. |
| The `IS NOT NULL` filter on Mission Control returns workspaces whose `lens_id` references a deleted/archived lens row | Low | Low | The `lens_id` FK in `client_workspaces` does not have `ON DELETE SET NULL` — verify this during U2 implementation. If a lens row can be archived without nulling the workspace's `lens_id`, add the `archived_at` filter on the lens via a join. Practically, the prior plan's lens-persistence helpers never delete lens rows (only insert versions). |
| Banner is dismissed and AM forgets to fill in intake before Definitive flip | Low | Low | The hard gate ("AM required before Definitive") still fires server-side. The banner is a courtesy; the existing enforcement is the actual safety net. |
| U5 migration runs in a different environment where one of the UUIDs accidentally matches a real client | Very Low | High | UUIDs are 128-bit; collision probability is negligible. The risk is more about a future test/staging env having reused the same seed UUIDs. Mitigation: U5's verification step requires manual confirmation post-deploy. |
| `client_workspaces` is in `supabase_realtime` and the U5 deletion floods subscribers | Low | Low | Check the publication membership during U5 implementation (`SELECT * FROM pg_publication_tables WHERE pubname = 'supabase_realtime'`). CLAUDE.md flags `credits` specifically; `client_workspaces` is likely not in the publication. If it is, dropping the publication temporarily during the cutover would suppress noise. |
| The `next` searchParams change in `mission-control/page.tsx` (`action=create`) was used by a deep-link somewhere | Very Low | Low | Phase 1 didn't find external callers. If one exists, the deep link 404s gracefully. |

---

## Scope Boundaries

### Deferred to Follow-Up Work

- Re-opening Mission Control to non-staff users (separate plan once the surface is ready for public)
- A `graduated_at` timestamp column or any new schema marker for "is a client" (existing `lens_id` invariant suffices for now; revisit if dual-state semantics emerge)
- Per-staff client ownership or visibility filters (shared model stays)
- A "pause" / "demote" affordance on `/clients` (refresh cycles handle the natural lifecycle)
- Migration of legacy operator lenses into the Clients pipeline (those workflows stay untouched)
- Automated transcript / interview data retention TTL
- Slug auto-suffixing on collision (UI prompts the user instead)
- **RLS policy on `client_workspaces`** as defense-in-depth alongside U1's route-level `is_staff` gates. Adds `ENABLE ROW LEVEL SECURITY` + a staff-gated SELECT policy. Belt-and-suspenders; not blocking v1.
- **Audit trail for `is_staff` promotions.** Currently out-of-band SQL (service-role connection) with no log. Risk is low blast-radius today (single staff user), but worth a runbook step or trigger-based audit row before expanding the staff list. Documented in Outstanding Questions.
- **`is_staff(uid)` RPC info-disclosure tightening.** The function takes any `uid` and returns a boolean for any user. Minor info leak. Future fix: restrict to `auth.uid() = uid` via `SECURITY DEFINER` with a caller check, OR drop the parameter and use `auth.uid()` directly. Not blocking.

### Explicit non-goals

- Touching `PATCH / DELETE /api/workspaces/[id]` — these already filter by `created_by = auth.uid()` (workspace owner). U1 adds `is_staff` to GET routes (where the data leak is); PATCH/DELETE stay because the owner-only filter is already correct (and post-cutover the workspace owner IS staff). Open question for future: add `is_staff` to PATCH as defense-in-depth — captured in Resolve During Implementation.
- Re-architecting Mission Control's UI beyond the data-source filter + empty-state copy
- Introducing new auth tiers beyond `is_staff` (no admin / superadmin / junior split)
- Adding a `POST /api/clients` route — reuse `POST /api/workspaces` under a staff guard
- RLS policy on `client_workspaces` itself — U1 gates at the route layer (lean v1); a defense-in-depth RLS policy is captured in Deferred to Follow-Up Work.

---

## Operational / Rollout Notes

**Pre-launch:**
1. Merge this branch (after `ce-work` lands the 5 units)
2. Apply the U5 migration to remote Supabase via `supabase db push` (the migration is also re-runnable via MCP `apply_migration` if needed)
3. Verify `SELECT COUNT(*) FROM client_workspaces` returns 0
4. Verify the 2 referenced operator lenses still exist (`628ac13f`, `02a95d36`)

**Launch:**
- Deploy via main branch push (Vercel auto-deploy per CLAUDE.md)
- Smoke test: sign in as `andreteow01@gmail.com`; visit `/dashboard/clients` (empty state visible); click "Add client"; create "Smoke Test Client"; verify redirect to detail page; verify intake banner visible
- Smoke test the lockout: sign in as a non-staff user; visit `/mission-control`; verify no "Add Client" button; verify the workspace list is empty (no Definitive clients yet)

**Post-launch:**
- After the first end-to-end onboarding produces a Definitive Master Lens, verify the client appears on Mission Control's list
- After the first refresh cycle, verify the client stays on Mission Control throughout (does not flicker out when a Draft v2 is generated; reflects v2 only after Definitive flip)

---

## Outstanding Questions

### Resolve Before Implementation

(None — all scope-shaping decisions resolved in synthesis.)

### Resolve During Implementation

- [Affects U1][Technical] If a deep-linked URL like `/mission-control?action=create` exists in any docs, runbooks, or external systems, decide whether to redirect to `/dashboard/clients` or 404 gracefully. Default: leave the param handler in place and just hide the dialog; the param becomes dead.
- [Affects U1][Technical] Defense-in-depth: whether to add `is_staff` to PATCH `/api/workspaces/[id]` as well (currently filters by `created_by` only). Post-cutover the workspace owner is always staff, so the existing filter is correct — but a redundant staff check would simplify future debugging.
- [Affects U2][Technical] Implementation choice for the EXISTS subquery: (a) create a Postgres view or stable function called via `.rpc()`, (b) do a two-step JS-side fetch mirroring `listClientWorkspaces`. Decide during implementation based on test-DB ergonomics.
- [Affects U3][Technical] If `ClientsIndexTable` is currently a pure Server Component child, decide whether to make the entire page a Client Component or wrap just the table + dialog in a Client wrapper. The latter is preferred (smaller hydration footprint). (Note: U3 file research during planning suggested it's already `'use client'`, so this is likely a no-op.)
- [Affects U4][Design] Exact banner copy and the missing-fields formatting (chips? inline list? bulleted?). DESIGN.md §1 amber tokens are locked in; the formatting choice is open.
- [Affects U5][Operational] Decide whether to run the migration via `supabase db push` (tracked) or via MCP `apply_migration` (untracked but immediate). Both work; the former is the documented convention.
- [Affects U6][Technical] If absolute serializability between Definitive flip and AM-assignment PATCH is required, add `FOR SHARE` on the workspace row read inside `promote_master_to_definitive`. For v1 the regular SELECT is sufficient — race window is microseconds and PATCH is staff-only.
- [Affects Operational][Security] **`is_staff` audit trail.** Currently `is_staff` flips happen via service-role SQL with no log. Risk is low blast-radius today, but worth a follow-up plan to add a Slack alert on the protection trigger or a dedicated admin endpoint with audit-row writes. Captured in Deferred to Follow-Up Work as a tracked future item.
- [Affects Operational][Security] **`is_staff(uid)` RPC info disclosure.** Any authenticated user can probe the boolean for any other user via `client.rpc('is_staff', { uid })`. Information leak is minor (boolean only) but trivial to fix in a follow-up: restrict to `auth.uid() = uid` via `SECURITY DEFINER` with a caller check, or drop the parameter. Captured in Deferred to Follow-Up Work.
