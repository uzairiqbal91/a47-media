---
title: "feat: Soft-Delete & Dependency Protection for Lenses"
type: feat
status: completed
date: 2026-02-27
origin: docs/brainstorms/2026-02-27-data-integrity-soft-delete-brainstorm.md
---

# feat: Soft-Delete & Dependency Protection for Lenses

## Overview

Deleting a House Lens currently triggers a CASCADE chain that permanently destroys all generated content: `lenses` -> `lens_versions` -> `runs` -> `artifacts` + `content_outputs`. A single click can wipe months of generated text, audio, video, carousels, and images. The delete confirmation only warns about "version history," not content.

This plan replaces hard-delete with soft-delete (`archived_at` timestamp), adds dependency guards that block archiving when active references exist, and changes dangerous CASCADE FKs to RESTRICT as a safety net.

**Scope**: Lenses only. Presenters/backgrounds deferred — they already have `is_active` boolean and no user-facing delete exists. Format specs deferred — system-managed, not user-deletable. (See brainstorm: `docs/brainstorms/2026-02-27-data-integrity-soft-delete-brainstorm.md`)

## Problem Statement

### The Cascade Bomb

```
DELETE lenses (id=X)
  --> CASCADE: DELETE lens_versions WHERE lens_id = X
    --> CASCADE: DELETE runs WHERE lens_version_id IN (...)
      --> CASCADE: DELETE artifacts WHERE run_id IN (...)
      --> CASCADE: DELETE content_outputs WHERE run_id IN (...)
  --> SET NULL: automations.lens_id
  --> SET NULL: publishers.default_lens_id
```

**Current delete UI issues**:
- `LensCardGrid.tsx:34-40` — simple "Are you sure?" with no type-to-confirm
- `DeleteLensButton.tsx:27-34` — type-to-confirm but warning says "version history," not "all generated content"
- Neither checks for dependent automations or default lens setting

## Proposed Solution

1. **Add `archived_at TIMESTAMPTZ` to `lenses`** — NULL = active, non-NULL = archived
2. **New API endpoint** `/api/lens/[id]/archive` — dependency check + atomic archive
3. **Change CASCADE FKs to RESTRICT** on `runs.lens_version_id` and `runs.format_spec_id`
4. **Add `archived_at IS NULL` filter** to 13 selection/picker queries (application-level, not RLS)
5. **Keep Library/History queries unfiltered** — historical runs still show lens names with "(Archived)" badge
6. **Update automation validation** — toggle, run-now, and pipeline all check for archived lenses

## Technical Approach

### Architecture

```mermaid
erDiagram
    lenses {
        uuid id PK
        uuid publisher_id FK
        text name
        timestamptz archived_at "NEW - NULL = active"
        timestamptz created_at
    }
    lens_versions {
        uuid id PK
        uuid lens_id FK "ON DELETE RESTRICT (changed)"
    }
    runs {
        uuid id PK
        uuid lens_version_id FK "ON DELETE RESTRICT (changed)"
        uuid format_spec_id FK "ON DELETE RESTRICT (changed)"
    }
    automations {
        uuid id PK
        uuid lens_id FK "ON DELETE SET NULL (unchanged)"
    }
    publishers {
        uuid id PK
        uuid default_lens_id FK "ON DELETE SET NULL (unchanged)"
    }

    lenses ||--o{ lens_versions : "has versions"
    lens_versions ||--o{ runs : "used in"
    runs ||--o{ artifacts : "CASCADE"
    runs ||--o{ content_outputs : "CASCADE"
    lenses ||--o{ automations : "SET NULL"
    lenses ||--o| publishers : "SET NULL"
```

### Implementation Phases

#### Phase 1: Database Migration

**Migration: `20260227_soft_delete_lenses.sql`**

```sql
-- 1. Add archived_at column to lenses
ALTER TABLE lenses ADD COLUMN archived_at TIMESTAMPTZ DEFAULT NULL;

-- 2. Change runs.lens_version_id FK from CASCADE to RESTRICT
ALTER TABLE runs DROP CONSTRAINT runs_lens_version_id_fkey;
ALTER TABLE runs ADD CONSTRAINT runs_lens_version_id_fkey
  FOREIGN KEY (lens_version_id) REFERENCES lens_versions(id)
  ON DELETE RESTRICT;

-- 3. Change runs.format_spec_id FK from CASCADE to RESTRICT
ALTER TABLE runs DROP CONSTRAINT runs_format_spec_id_fkey;
ALTER TABLE runs ADD CONSTRAINT runs_format_spec_id_fkey
  FOREIGN KEY (format_spec_id) REFERENCES format_specs(id)
  ON DELETE RESTRICT;

-- 4. Change lens_versions.lens_id FK from CASCADE to RESTRICT
ALTER TABLE lens_versions DROP CONSTRAINT lens_versions_lens_id_fkey;
ALTER TABLE lens_versions ADD CONSTRAINT lens_versions_lens_id_fkey
  FOREIGN KEY (lens_id) REFERENCES lenses(id)
  ON DELETE RESTRICT;

-- 5. Drop the DELETE RLS policy on lenses (archiving via API only)
DROP POLICY IF EXISTS "lenses_delete_own" ON lenses;
```

**Why RESTRICT instead of keeping CASCADE**: Even with soft-delete, a raw SQL `DELETE` (admin error, migration bug) would trigger the cascade and destroy all runs. RESTRICT makes this impossible — the DB itself refuses the delete.

**Why NOT filter in RLS**: Library/History pages JOIN to archived lenses to display their names. If RLS filters `archived_at IS NULL`, those joins break. Application-level filtering is explicit about intent per query.

**Note**: The `lenses_delete_own` RLS policy is dropped because archiving is done via UPDATE (which is covered by `lenses_update_own`). The new API endpoint replaces direct client-side deletion.

**Files changed**: 1 new migration file

---

#### Phase 2: Archive API Endpoint

**New file: `/src/app/api/lens/[id]/archive/route.ts`**

```
POST /api/lens/[id]/archive

Response (success):
  { archived: true, lens_id: "..." }

Response (blocked):
  { blocked: true, dependencies: [
    { type: "automation", id: "...", name: "Daily Carousel", link: "/dashboard/automations/..." },
    { type: "default_lens", link: "/dashboard/settings" }
  ]}
```

**Logic**:
1. Authenticate user, verify lens ownership (`publisher_id = user.id`)
2. Check lens not already archived (`archived_at IS NULL`)
3. Query active automations: `automations WHERE lens_id = X AND is_active = true`
4. Query default lens: `publishers WHERE default_lens_id = X AND id = user.id`
5. If any dependencies: return `{ blocked: true, dependencies: [...] }`
6. If clear: `UPDATE lenses SET archived_at = NOW() WHERE id = X`

**Files changed**: 1 new file

---

#### Phase 3: Update Deletion UI to Archive UI (2 components)

**`/src/components/lens/LensCardGrid.tsx`**

Current (line 34-40):
```typescript
const { error } = await supabase.from('lenses').delete().eq('id', deletingId)
```

Change to:
```typescript
const res = await fetch(`/api/lens/${deletingId}/archive`, { method: 'POST' })
const data = await res.json()
if (data.blocked) {
  // Show dependency list with resolution links
} else if (data.archived) {
  router.refresh()
}
```

- Replace "Delete" button label with "Archive"
- Replace simple confirm dialog with dependency-aware modal
- If blocked: show list of dependencies with links to resolve
- If clear: single confirm button with impact summary ("This lens will be hidden from selection. Your 12 runs and generated content will remain in your library.")

**`/src/components/lens/DeleteLensButton.tsx`**

Same pattern as above. Remove the "type name to confirm" mechanism (archive is non-destructive, simpler confirm is sufficient).

**`/src/components/lens/LensSummaryCard.tsx`**

Update the X button's tooltip/label from "Delete" to "Archive".

**Files changed**: 3 files

---

#### Phase 4: Add `archived_at IS NULL` Filter to Selection Queries (13 queries)

These queries list lenses for active selection/counting. All need `.is('archived_at', null)` added:

| # | File | Line | Query Context |
|---|------|------|---------------|
| 1 | `/src/app/api/lens/list/route.ts` | 17-21 | GET /api/lens/list |
| 2 | `/src/app/dashboard/create/page.tsx` | 29-44 | Wizard entry — definitive lenses |
| 3 | `/src/app/dashboard/page.tsx` | 50-52 | Dashboard — lens count |
| 4 | `/src/app/dashboard/settings/page.tsx` | 27 | Settings — default lens picker |
| 5 | `/src/app/dashboard/podcasts/page.tsx` | 15-28 | Podcasts — lens selector |
| 6 | `/src/app/dashboard/lens/page.tsx` | 18-36 | Lens listing grid |
| 7 | `/src/app/dashboard/layout.tsx` | 26 | Layout — sidebar lens count |
| 8 | `/src/app/dashboard/automations/wizard/page.tsx` | 37-43 | Automation wizard — lens picker |
| 9 | `/src/app/dashboard/automations/[id]/page.tsx` | 60-65 | Automation edit — lens picker |
| 10 | `/src/app/api/automations/route.ts` | 142-147 | POST create — lens validation |
| 11 | `/src/app/api/automations/[id]/route.ts` | 139-144 | PATCH update — lens validation |
| 12 | `/src/app/api/automations/[id]/toggle/route.ts` | 34-46 | Toggle activation — lens validation |
| 13 | `/src/app/api/automations/[id]/run/route.ts` | 34-57 | Run Now — lens validation |

**Toggle route special handling** (row 12): Current code only checks `!existing.lens_id` (null check). After soft-delete, `lens_id` still holds the archived lens UUID. Must JOIN to `lenses` and check `archived_at IS NULL`, or query lens separately.

**Run Now route special handling** (row 13): Same issue — check lens not archived before execution.

**Files changed**: 13 files (small, mechanical changes — `.is('archived_at', null)` added to each query)

---

#### Phase 5: Update Automation Pipeline (Belt-and-Suspenders)

**`/src/lib/automation/pipeline.ts`**

Line 1202-1213 — `executeAutomation()` fetches the lens. Add `archived_at` check:

```typescript
// Current
const { data: lens } = await supabase
  .from('lenses')
  .select('*')
  .eq('id', automation.lens_id)
  .single()

// Updated
const { data: lens } = await supabase
  .from('lenses')
  .select('*')
  .eq('id', automation.lens_id)
  .is('archived_at', null)
  .single()
```

Line 1221 — Update notification message:
```
Before: "The selected House Lens may have been deleted."
After:  "The selected House Lens has been archived. Edit this automation to select a new one."
```

**Files changed**: 1 file

---

#### Phase 6: Library/History Display Updates

These queries must NOT filter `archived_at` — they show historical data. But they need to expose the archived status for UI display.

**`/src/app/dashboard/library/page.tsx`** (line 151-157)

Add `archived_at` to the lenses join in the runs query:
```typescript
lens_versions!runs_lens_version_id_fkey (
  id,
  lenses!lens_versions_lens_id_fkey (
    id,
    name,
    archived_at  // ADD THIS
  )
)
```

Library filter bar (`LibraryFilterBar.tsx`): When building filter options from run data, append " (Archived)" to lens names where `archived_at` is non-null.

Library run cards: Show a small "(Archived)" badge next to the lens name.

**`/src/app/dashboard/history/[id]/page.tsx`** (line 35-43)

Same: add `archived_at` to lenses join. Show "(Archived)" badge on the run detail page next to the lens name.

**Content generation routes** (angles, storyboard, content — 3 files): No change needed. These fetch runs with lens data for AI processing. The run already has `lens_version_id` set — the data is historical and should work regardless of archive status.

**Mid-wizard race condition**: If a user is in the wizard and the lens is archived in another tab, the content generation route will still succeed because the `lens_version_id` is already persisted on the run. This is acceptable — the run was started with a valid lens. The lens archival doesn't retroactively invalidate in-progress work.

**Files changed**: 2-3 files (library page, history page, filter bar component)

---

#### Phase 7: Lens Detail Page Handling

**`/src/app/dashboard/lens/[id]/page.tsx`** (line 21-38)

When fetching a single lens by ID, check `archived_at`:
- If `archived_at IS NOT NULL`: redirect to `/dashboard/lens` with a toast message ("This lens has been archived")
- This prevents editing, version creation, or name changes on archived lenses
- Users can still see the lens name in Library run details

**Files changed**: 1 file

---

### Query Audit Summary

| Category | Count | Action |
|----------|-------|--------|
| Selection/picker queries | 13 | Add `.is('archived_at', null)` |
| Display/history queries | 2-3 | Add `archived_at` to JOIN for badge display |
| Automation validation | 3 | Add archived check (toggle, run-now, pipeline) |
| Delete → Archive conversion | 3 | Replace `.delete()` with API call |
| Lens detail page | 1 | Redirect if archived |
| **Total files touched** | **~22** | |

## System-Wide Impact

### Interaction Graph

- **Archive action** → POST `/api/lens/[id]/archive` → checks `automations` + `publishers` → UPDATE `lenses.archived_at`
- **Library page load** → runs query JOINs `lens_versions` → `lenses` → reads `archived_at` for badge
- **Automation scheduler** → `executeAutomation()` → fetches lens → checks `archived_at` → sends notification if archived
- **Wizard Step 2** → lens picker query → filters `archived_at IS NULL` → archived lens not shown

### Error Propagation

- Archive endpoint returns structured `{ blocked, dependencies }` response — UI renders dependency list
- If archive succeeds but page doesn't refresh: stale lens still shows until next navigation (acceptable)
- If FK RESTRICT blocks a raw SQL delete: Postgres returns `23503 foreign_key_violation` — clear error, no data loss

### State Lifecycle Risks

- **Partial failure**: Archive endpoint is a single UPDATE — atomic, no partial state possible
- **Dependency check race**: Between checking dependencies and setting `archived_at`, an automation could be activated. Mitigation: the automation toggle route also checks `archived_at`, so the automation would fail to execute.
- **Stale client state**: Wizard Step 2 caches lens list. If lens archived in another tab, stale list shows the lens. User selects it, creates a run, then content generation proceeds (acceptable — run was created with valid lens).

### API Surface Parity

- **New endpoint**: `POST /api/lens/[id]/archive` (only accessible from browser, no external consumers)
- **Removed capability**: Direct `DELETE` on lenses table via client SDK (RLS DELETE policy dropped)
- **No other interfaces** expose lens deletion (no CLI, no webhook, no n8n route)

## Acceptance Criteria

### Functional Requirements

- [x] Archiving a lens hides it from all selection UIs (wizard, automation wizard, settings, podcasts)
- [x] Archiving a lens preserves all runs, artifacts, and content_outputs
- [x] Library shows runs from archived lenses with "(Archived)" badge on lens name
- [x] History detail page shows archived lens name with "(Archived)" badge
- [x] Archive is blocked when active automations reference the lens (shows dependency list)
- [x] Archive is blocked when lens is set as default in Settings (shows dependency with link)
- [x] Automation toggle validation rejects activation when lens is archived
- [x] Automation "Run Now" rejects when lens is archived
- [x] Automation pipeline sends clear notification when encountering archived lens
- [x] Lens detail page redirects to lens list if lens is archived
- [x] Dashboard and sidebar lens counts exclude archived lenses
- [x] Direct SQL `DELETE` on lenses is blocked by RESTRICT FK (safety net)
- [x] Lens grid shows "Archive" button instead of "Delete"

### Non-Functional Requirements

- [x] Migration is backwards-compatible (all existing rows have `archived_at = NULL`)
- [x] No performance impact (NULL column has minimal storage overhead, no new indexes needed)
- [x] Archive endpoint responds within 200ms (2 simple queries + 1 update)

## Dependencies & Risks

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| FK change fails on production (orphaned data) | Low | High | Run data integrity check before migration |
| Missed query (shows archived lens) | Medium | Low | Grep audit + QA checklist |
| Automation executes with archived lens | Low | Medium | Three-layer validation (toggle + run-now + pipeline) |
| Deploy order mismatch (code before migration) | Low | High | Migration first, code depends on column existing |

## Sources & References

### Origin

- **Brainstorm document**: [docs/brainstorms/2026-02-27-data-integrity-soft-delete-brainstorm.md](docs/brainstorms/2026-02-27-data-integrity-soft-delete-brainstorm.md) — Key decisions: soft-delete with `archived_at`, block-on-dependencies, one-way archive, application-level filtering (not RLS), RESTRICT FKs as safety net.

### Internal References

- Lens deletion code: `src/components/lens/DeleteLensButton.tsx:27-34`, `src/components/lens/LensCardGrid.tsx:34-40`
- Library lens display: `src/app/dashboard/library/page.tsx:151-157`
- Automation toggle: `src/app/api/automations/[id]/toggle/route.ts:34-46`
- Automation pipeline: `src/lib/automation/pipeline.ts:1189-1225`
- FK constraints: `supabase/migrations/2026-02-25-presenters.sql`

### Institutional Learnings

- **Silent Supabase query failures**: `docs/solutions/database-issues/supabase-table-name-mismatch-content-runs-vs-runs.md` — Supabase returns empty results for invalid queries. When adding `.is('archived_at', null)`, a typo would silently return zero rows. Always check both `error` and `data` fields.
- **Publishers column mismatch**: `docs/solutions/logic-errors/publishers-table-column-mismatch-silent-failure.md` — Column naming consistency matters. `archived_at` must be named consistently across any future tables that adopt this pattern.

### Deferred Work

- **Presenter/background soft-delete**: Deferred — `is_active` boolean already exists, no user-facing delete. Add `archived_at` when user-created presenter deletion is introduced.
- **Format spec soft-delete**: Deferred — system-managed, not user-deletable.
- **`presenter_composites` FK change**: Deferred — `presenter_id` and `background_id` are NOT NULL, cannot SET NULL without schema change. No user-facing delete exists for presenters.
