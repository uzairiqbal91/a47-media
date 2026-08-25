# Brand Kit Integration into Templates Page

**Date**: 2026-02-21
**Status**: Brainstorm
**Author**: Andre + Claude

---

## What We're Building

Move the orphaned Brand Kit feature (currently at `/dashboard/brand-kit` with no navigation link) into the Templates page (`/dashboard/templates`) as a second tab. This groups all brand assets — design templates and brand identity — under one roof without adding a new sidebar item.

### Final Structure

**`/dashboard/templates`** with two top-level tabs:

1. **Design Templates** (existing Figma templates grid)
   - Uploaded Figma templates grid (unchanged)
   - Header buttons: "Get Plugin" + "Upload Template" (unchanged)
   - New: Collapsible "Figma Links" accordion section below the grid (merged from brand kit's Templates sub-tab)

2. **Brand Kit** (relocated from `/dashboard/brand-kit`)
   - Stacked scrollable sections (no internal sub-tabs):
     - **Colors** — 5-color brand palette editor (primary, secondary, accent, background, text)
     - **Guidelines** — Free-text brand guidelines textarea (max 5000 chars)
     - **AI Avatar** — Upload/remove avatar image for AI video content
   - Each section has its own save button (per-section save)

---

## Why This Approach

- **Natural grouping**: Templates and brand assets both define "how my content looks" — they belong together conceptually.
- **Sidebar stays at 5 items**: No new navigation entry needed; the existing "Templates" link covers both.
- **Minimal disruption**: Reuses existing `BrandKitForm` component styling (already updated with semantic tokens during redesign). No visual redesign needed.
- **Resolves overlap**: The brand kit's "Templates" sub-tab (Figma URL bookmarks) merges into the Design Templates tab, eliminating a confusing duplicate concept.
- **Reduces orphaned code**: The brand kit page has been fully functional but inaccessible since the redesign. This restores access without cluttering navigation.

---

## Key Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Page structure | Tabs on `/dashboard/templates` | Groups related brand assets; keeps sidebar clean |
| Brand kit internal layout | Stacked sections (no sub-tabs) | Less clicking, everything visible at once |
| Brand kit "Templates" sub-tab | Merge into Design Templates tab | Eliminates overlap with Figma templates feature |
| Figma URL links placement | Collapsible accordion below template grid | Doesn't clutter the primary template view |
| Old `/dashboard/brand-kit` route | Remove entirely | Clean break, no legacy routes to maintain |
| Visual style | Reuse existing BrandKitForm styling | Already updated with semantic tokens during redesign |
| Save behavior | Per-section save buttons | More granular control; each section independent |

---

## Scope Breakdown

### In Scope
- Add tab navigation to `/dashboard/templates` page (Design Templates + Brand Kit)
- Extract brand kit sections (Colors, Guidelines, Avatar) from `BrandKitForm.tsx` into the new tab view with stacked layout
- Change save UX from unified to per-section save buttons
- Move Figma URL links from brand kit into Design Templates tab as collapsible accordion
- Delete `/dashboard/brand-kit` page route
- Update any imports/references to the old brand-kit page

### Out of Scope
- Feeding brand colors into AI prompts (separate "Brand Kit Integration" priority in CLAUDE.md)
- Redesigning the color picker or guidelines editor UI
- Changes to the brand_kits database table or API routes
- Changes to the sidebar navigation

---

## Existing Code to Reuse

| Asset | Path | Notes |
|-------|------|-------|
| Brand Kit form component | `/src/components/brand-kit/BrandKitForm.tsx` | 614 lines, 4 internal tabs — will be refactored to stacked sections |
| Brand Kit types | `/src/types/brand-kit.ts` | Complete type system — no changes needed |
| Brand Kit API (main) | `/src/app/api/brand-kit/route.ts` | GET/POST — no changes needed |
| Brand Kit API (avatar) | `/src/app/api/brand-kit/avatar/route.ts` | POST/DELETE — no changes needed |
| Templates page | `/src/app/dashboard/templates/page.tsx` | Will be modified to add tab navigation |
| Brand Kit page (to delete) | `/src/app/dashboard/brand-kit/page.tsx` | Server component, data fetching logic moves to templates page |

---

## Open Questions

None — all key decisions resolved during brainstorming.
