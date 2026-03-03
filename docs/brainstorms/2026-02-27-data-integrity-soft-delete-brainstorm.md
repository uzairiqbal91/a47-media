# Data Integrity: Soft-Delete & Dependency Protection

**Date**: February 27, 2026
**Status**: Brainstorm
**Priority**: Critical

---

## What We're Building

A comprehensive data integrity layer that prevents destructive cascade deletions and protects user-generated content from accidental loss. The core problem: deleting a House Lens currently triggers CASCADE deletion through `lens_versions` -> `runs` -> `artifacts` + `content_outputs`, permanently destroying all content ever generated with that lens.

### The Cascade Bomb (Current State)

```
DELETE lenses (id=X)
  --> CASCADE: DELETE lens_versions WHERE lens_id = X
    --> CASCADE: DELETE runs WHERE lens_version_id IN (...)
      --> CASCADE: DELETE artifacts WHERE run_id IN (...)
      --> CASCADE: DELETE content_outputs WHERE run_id IN (...)
  --> SET NULL: automations.lens_id
  --> SET NULL: publishers.default_lens_id
```

**Impact**: A single lens deletion can destroy months of generated content (text, audio, video, carousels, images, storyboards). The current delete confirmation only warns about "version history", not content.

### Other Dangerous Cascades

| Parent | Cascade Path | Risk |
|---|---|---|
| `format_specs` | `format_specs` -> `runs` -> `artifacts` + `content_outputs` | Same as lens — deleting a format spec destroys all runs using it |
| `publishers` | `publishers` -> `lenses` -> (full lens cascade) AND `publishers` -> `runs` | Nuclear — destroys everything |
| `presenters` | `presenters` -> `presenter_composites` | Medium — loses generated composite images |
| `presenter_backgrounds` | `presenter_backgrounds` -> `presenter_composites` | Medium — same |

### Current State: No Soft-Delete Anywhere

The entire codebase uses hard deletes exclusively. No `is_archived`, `deleted_at`, `is_deleted`, or recycle bin pattern exists anywhere.

---

## Why Soft-Delete + Dependency Guards

### Approach Selected: `archived_at` Timestamp + Block-on-Dependencies

**Why this over alternatives:**

1. **vs. FK change to SET NULL**: SET NULL preserves runs but loses the lens context. UI shows "Unknown Lens" everywhere. Data relationship is broken.
2. **vs. Snapshot lens data into runs**: Duplicates data, requires backfill of all existing runs, adds complexity to every query.
3. **vs. Dependency validation only (keep hard deletes)**: Still permanently loses data. Orphaned references degrade UX over time.

**Soft-delete wins because:**
- All data relationships remain intact (no FK changes needed)
- Archived entities disappear from selection UIs (clean UX)
- Content history fully preserved (runs still join to lens data)
- Industry standard pattern — well understood
- Can be enforced via RLS policies (single source of truth)
- One-way archive (simpler than restorable trash)

---

## Key Decisions

### 1. Soft-Delete Column: `archived_at TIMESTAMPTZ`

- Add `archived_at` column to: `lenses` (critical), `presenters`, `presenter_backgrounds` (if user-facing delete exists)
- **Defer format_specs**: System-managed, not user-deletable today. Add when needed.
- NULL = active, non-NULL = archived (with timestamp for audit trail)
- All existing queries add `WHERE archived_at IS NULL` filter
- **Do NOT use RLS to filter archived rows** — application-level filtering only. RLS filtering would break Library/History pages that need to JOIN archived lenses to display their names. Keep it in application queries where the intent is explicit.

### 2. Dependency Blocking: Hard Block, Not Warning

Before archiving any entity, check for active dependencies:

| Entity | Blocked If |
|---|---|
| Lens | Active automations reference it (`automations.lens_id = X AND is_active = true`) |
| Lens | Is set as publisher's default lens (`publishers.default_lens_id = X`) |

**User must resolve dependencies first** (e.g., change automation lens, remove default lens) before archiving is allowed.

### 3. UI Changes

**Delete buttons become "Archive" buttons:**
- Label changes from "Delete" to "Archive"
- Confirmation shows dependency check results
- If dependencies exist: show list of blocking items with links to resolve them
- If no dependencies: single confirm button with impact summary ("This lens will be hidden. 12 runs and their content will remain in your library.")

**Archived items in the UI:**
- Hidden from all selection dropdowns (wizard Step 2, automation wizard, settings default lens)
- Hidden from lens/presenter/format grid listings
- Runs that reference archived lenses still visible in Library with lens name shown (data intact)
- Library filter bar: archived lens names still appear if runs exist (labeled as "Archived" in filter)

### 4. Automation Handling

When a lens is archived (after passing dependency checks — i.e., no active automations):
- Inactive automations referencing this lens: `lens_id` remains (automation is already off)
- If user later tries to activate: validation catches it ("Selected lens has been archived")
- Automation edit page: archived lens shown as disabled option with "(Archived)" label

### 5. Safety-Net FK Change

Even with soft-delete, the CASCADE FK on `runs.lens_version_id` remains a latent hazard (a raw SQL delete would still cascade). As a belt-and-suspenders measure:
- Change `runs.lens_version_id` FK from `ON DELETE CASCADE` to `ON DELETE RESTRICT`
- Change `runs.format_spec_id` FK from `ON DELETE CASCADE` to `ON DELETE RESTRICT`
- This ensures even direct database operations cannot accidentally trigger the cascade

### 6. No "Recycle Bin" UI

Archiving is one-way from the user's perspective. No "Trash" section, no restore button. This is a cleanup action that preserves data integrity without the complexity of a full undo system. Database admin can un-archive if absolutely needed.

---

## Entities and Their Archive Behavior

### Lenses (Critical)
- **Archive**: Sets `archived_at`, hides from all selection UIs
- **Blocked by**: Active automations, default lens setting
- **Content impact**: None — all runs, artifacts, content_outputs preserved
- **Library impact**: Runs still visible, lens name still shown
- **Migration**: Add `archived_at` column, update RLS, update all lens queries

### Format Specs (Deferred)
- System-managed, no user-facing delete exists today. Add soft-delete when user deletion is introduced.

### Presenters (Medium)
- **Archive**: Sets `archived_at`, hides from wizard Step 3 presenter picker
- **Blocked by**: None (presenters are selected per-run, not referenced by automations)
- **Content impact**: `runs.presenter_id` SET NULL already — existing behavior is fine
- **Composites**: `presenter_composites` CASCADE would still fire. Change to SET NULL or also soft-delete.

### Presenter Backgrounds (Medium)
- **Archive**: Sets `archived_at`, hides from background picker
- **Blocked by**: None
- **Content impact**: `runs.background_id` SET NULL already
- **Composites**: Same cascade concern as presenters

---

## UX Edge Cases Identified

### 1. Library Page After Lens Archive
- Runs remain visible with full lens name displayed
- Filter bar shows "(Archived)" next to lens name in dropdown
- Clicking a run still shows full detail including lens context

### 2. History Detail Page After Lens Archive
- Run detail page works normally — all data intact via joins
- Lens name shown with "(Archived)" badge
- "Create similar" button: lens is pre-selected but shown as archived with option to pick a different one

### 3. Automation After Lens Archive (Already Off)
- Automation card shows lens as "(Archived)"
- Edit page: lens dropdown shows archived lens as disabled
- Toggle blocked with message: "Update House Lens — the selected lens has been archived"

### 4. Default Lens Removed
- If user's default lens is archived (blocked unless they change it first)
- Settings page: if somehow null, shows "No default lens" — already handled

### 5. Mid-Wizard Lens Archive
- User is in wizard Step 3, another tab archives the lens they selected in Step 2
- Content generation API should check lens existence at generation time
- If archived: show error "The selected House Lens has been archived. Please go back to Step 2 and select a different lens."

### 6. Brand Kit References
- Brand kits reference `cloned_voice_id` (SET NULL on delete) — no lens dependency
- No archive needed for brand kits currently

### 7. News Articles
- Already protected by NO ACTION FK — cannot be deleted if runs reference them
- No change needed

---

## Migration Strategy

### Phase 1: Schema Changes
1. Add `archived_at TIMESTAMPTZ DEFAULT NULL` to `lenses` (critical priority), `presenters`, `presenter_backgrounds`
2. Change `runs.lens_version_id` FK from CASCADE to RESTRICT
3. Change `runs.format_spec_id` FK from CASCADE to RESTRICT
4. Change `presenter_composites` FK from CASCADE to SET NULL on both `presenter_id` and `background_id`
5. Remove DELETE RLS policies on `lenses` (replace with archive-only app logic)

### Phase 2: API Changes
1. Replace DELETE operations with UPDATE `archived_at = NOW()` for lenses
2. Add pre-archive dependency check endpoint (or inline in the archive mutation)
3. Update automation toggle/run validation to check for archived lenses

### Phase 3: UI Changes
1. Update delete buttons to archive buttons with dependency check
2. Add "(Archived)" labels in library/history for archived entities
3. Update all selection dropdowns to filter out archived items
4. Add blocking UI when dependencies prevent archiving

### Phase 4: Query Audit
1. Audit every query that touches `lenses`, `presenters`, `presenter_backgrounds`
2. Selection/picker queries: add `archived_at IS NULL` filter
3. Library/history/detail queries: do NOT filter — JOIN to archived entities for display (show name + badge)

---

## Open Questions

*None — all questions resolved during brainstorm.*

---

## Resolved Questions

1. **How serious is the cascade bomb?** Critical — fix immediately. Users could lose months of content.
2. **What happens to content when lens is deleted?** Soft-delete via `archived_at`. Content fully preserved.
3. **Scope?** Comprehensive audit — all cascade risks, soft-delete pattern across the board.
4. **Should archived items be restorable?** No — one-way archive. Simpler to build. DB admin can restore if needed.
5. **How strict should deletion confirmation be?** Block if active dependencies exist. User must resolve them first.
6. **Which approach?** Approach A: Soft-delete + dependency guards.
