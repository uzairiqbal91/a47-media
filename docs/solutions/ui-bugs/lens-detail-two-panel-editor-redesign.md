---
title: Lens Detail Page Redesign - Two-Panel Editor with Card-Level Delete
category: ui-bugs
tags:
  - lens-management
  - ux-improvement
  - two-panel-layout
  - navigation-simplification
  - server-client-split
severity: medium
component: LensDetailView
date_resolved: 2026-02-21
symptoms:
  - Lens detail page had single-column read-only layout inconsistent with QA wizard design
  - Delete functionality only available inside detail page, not accessible from listing
  - Separate edit route (/lens/[id]/edit) required extra navigation
  - Two-panel design pattern established in QA wizard not replicated in lens detail
---

# Lens Detail Page Redesign - Two-Panel Editor with Card-Level Delete

## Problem

The lens detail page (`/dashboard/lens/[id]`) used a single-column read-only layout that was inconsistent with the QA wizard's polished two-panel design. Users had to navigate into the detail page to find the delete button, and editing required navigating to a separate `/edit` route. This created unnecessary friction and visual inconsistency.

## Root Cause

1. **Route fragmentation**: Separate `/lens/[id]` (view) and `/lens/[id]/edit` (edit) routes caused context loss during editing
2. **Inconsistent patterns**: Edit route didn't follow the two-panel design established in the QA wizard
3. **File redundancy**: `LensEditor.tsx` and the edit page duplicated logic already available in shared components
4. **Delete UX friction**: Delete was only accessible after navigating into the detail page

## Solution

### 1. Listing Page - Clickable Cards with X Delete Button

Extracted the card grid into a client component (`LensCardGrid.tsx`) that wraps each `LensSummaryCard` in a `<Link>`, making entire cards clickable. Added an `onDelete` prop to `LensSummaryCard` that renders a small X button with `stopPropagation` to prevent link navigation:

```tsx
// LensSummaryCard.tsx - X button in listing variant
{onDelete && variant === 'listing' && (
  <button
    onClick={(e) => { e.stopPropagation(); e.preventDefault(); onDelete() }}
    className="w-6 h-6 flex items-center justify-center rounded-md text-muted-foreground/60 hover:text-destructive hover:bg-destructive/10"
  >
    <X className="w-3.5 h-3.5" />
  </button>
)}
```

Delete confirmation uses a simple dialog (Cancel / Delete) without name-typing.

### 2. Detail Page - Two-Panel Layout

Created `LensDetailView.tsx` client component with the same 60/40 split as the QA wizard:

- **Sub-header (h-14)**: Back button, inline `LensNameEditor`, Save Changes + Approve & Finish buttons
- **Left panel (60%)**: `StructuredLensEditor` accordion + `LensTestFlow` in bordered card
- **Right panel (40%, navy bg-secondary)**: DNA watermark, `LensSummaryCard` (wizard variant), sample output, status badge, "Use This Lens" button

Server component (`[id]/page.tsx`) is a minimal shell that fetches data and passes to the client component.

### 3. Save / Approve Logic

Adapted from the deleted `LensEditor.tsx`:

- **Save**: Mark all versions `is_current: false`, insert new version with incremented `version_number`
- **Approve & Finish**: Validate lens data, generate card summary via API, insert definitive version, redirect to listing

### 4. Files Changed

| File | Action |
|------|--------|
| `src/components/lens/LensSummaryCard.tsx` | Modified - added `onDelete` prop |
| `src/components/lens/LensCardGrid.tsx` | **New** - client grid with delete dialog |
| `src/components/lens/LensDetailView.tsx` | **New** - two-panel editor |
| `src/app/dashboard/lens/page.tsx` | Modified - uses LensCardGrid |
| `src/app/dashboard/lens/[id]/page.tsx` | Rewritten - server shell |
| `src/app/dashboard/lens/[id]/edit/page.tsx` | **Deleted** |
| `src/components/lens/LensEditor.tsx` | **Deleted** |

Result: 526 insertions, 594 deletions (net reduction of 68 lines).

## Prevention & Best Practices

### Maintain Layout Consistency
When a two-panel layout pattern exists (e.g., QA wizard), any page that serves a similar purpose (view + edit) should reuse the same layout structure. Before building a new page, check existing patterns.

### Card-Level Actions Pattern
For listing pages with clickable cards, use this pattern:
1. Wrap card in `<Link>` for navigation
2. Add action buttons with `e.stopPropagation()` + `e.preventDefault()` to prevent link activation
3. Keep the confirmation dialog simple (Cancel/Confirm) unless destructive action is high-risk

### Merge Edit into Detail When
- The edit UI is lightweight (form fields, not complex multi-step)
- Users frequently toggle between viewing and editing
- The edit route adds no unique data fetching the detail page can't handle

### Server/Client Split Pattern
For pages that need both server-side data fetching and client-side interactivity:
1. Server component fetches data with auth checks (e.g., `publisher_id` filter)
2. Serialize data into plain objects (no Supabase client instances)
3. Pass to client component via props
4. Client component handles all interactive state

## Related Documentation

- `docs/solutions/ui-bugs/settings-command-center-cosmetic-ui-without-persistence.md` - Similar UI redesign pattern
- QA wizard two-panel reference: `src/components/lens/LensQAWizard.tsx` (lines 632-727)
