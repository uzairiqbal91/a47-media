---
title: "feat: Integrate Brand Kit into Templates Page"
type: feat
status: completed
date: 2026-02-21
origin: docs/brainstorms/2026-02-21-brand-kit-templates-integration-brainstorm.md
---

# feat: Integrate Brand Kit into Templates Page

## Overview

Move the orphaned Brand Kit feature (`/dashboard/brand-kit`) into the Templates page (`/dashboard/templates`) as a second tab. The brand kit page and all its components are fully functional but inaccessible since the sidebar redesign removed its navigation link. This integration groups all brand assets under one roof — design templates and brand identity — without adding a new sidebar item.

(see brainstorm: `docs/brainstorms/2026-02-21-brand-kit-templates-integration-brainstorm.md`)

## Problem Statement / Motivation

The Brand Kit is a complete feature (colors, guidelines, AI avatar, Figma URL links) with working API routes, types, and UI — but users cannot access it. The sidebar was reduced to 5 items during the Feb 2026 redesign, and Brand Kit lost its slot. Rather than adding a 6th sidebar item, placing it in the Templates page creates a natural "brand assets" hub.

The brand kit's internal "Templates" sub-tab (Figma URL bookmarks) also overlaps conceptually with the Figma templates section, making co-location logical.

## Proposed Solution

Convert `/dashboard/templates` into a tabbed page with two top-level tabs:

**Tab 1: Design Templates** (default)
- Existing Figma uploaded templates grid (unchanged)
- Header buttons: "Get Plugin" + "Upload Template" (unchanged)
- New: Collapsible "Figma Links" accordion below the grid (full CRUD, migrated from brand kit's Templates sub-tab, with its own save button)

**Tab 2: Brand Kit**
- Stacked scrollable sections (no internal sub-tabs):
  - **Colors** — 5-color brand palette editor with per-section save
  - **Guidelines** — Free-text brand guidelines textarea with per-section save
  - **AI Avatar** — Upload/remove avatar (saves immediately on upload/delete, as today)
- Each section has independent loading/error/success state

## Technical Considerations

### Architecture: Client-Side Data Fetching

The current templates page is a `'use client'` component. The brand kit page is a server component passing `initialData`. To merge them:

- **Keep `'use client'`** on the templates page
- **BrandKitForm fetches its own data** via `GET /api/brand-kit` in a `useEffect` (instead of receiving `initialData` from a server component)
- Both data sources (Figma templates + brand kit) load independently on mount
- The `GET /api/brand-kit` endpoint already exists and handles PGRST116 (no rows) gracefully

### Component Decomposition

Split `BrandKitForm.tsx` (614 lines, 4 internal tabs) into focused components:

| New Component | Responsibility | Approximate Lines |
|---------------|---------------|-------------------|
| `BrandKitColors.tsx` | Color palette editor + per-section save | ~120 |
| `BrandKitGuidelines.tsx` | Guidelines textarea + per-section save | ~60 |
| `BrandKitAvatar.tsx` | Avatar upload/remove (already saves per-action) | ~80 |
| `BrandKitFigmaLinks.tsx` | Figma URL CRUD accordion + save (for Design Templates tab) | ~170 |

Each component calls `GET /api/brand-kit` or receives brand kit data via shared state/prop, and manages its own save independently.

### Per-Section Save Strategy

The `POST /api/brand-kit` API already supports partial updates via conditional spreading:
```
...(body.colors && { colors: body.colors })
```

Each section sends only its own field. No re-fetch after save — trust local state. Only fetch full brand kit on page mount.

**Race condition handling**: If a user rapidly saves two sections, both partial updates are safe at the API level (each touches a different column). Disable the save button while a request is in-flight per-section.

### Tab Implementation

Use shadcn `Tabs` component (matching Library page pattern):

```tsx
<Tabs defaultValue={initialTab} className="space-y-6">
  <TabsList className="bg-card p-1 rounded-lg border grid grid-cols-2 w-full max-w-sm">
    <TabsTrigger value="design-templates" className="data-[state=active]:bg-primary data-[state=active]:text-white rounded-md">
      Design Templates
    </TabsTrigger>
    <TabsTrigger value="brand-kit" className="data-[state=active]:bg-primary data-[state=active]:text-white rounded-md">
      Brand Kit
    </TabsTrigger>
  </TabsList>
  <TabsContent value="design-templates">...</TabsContent>
  <TabsContent value="brand-kit">...</TabsContent>
</Tabs>
```

URL-persisted via `useSearchParams()` — `?tab=brand-kit` activates the Brand Kit tab. Default is `design-templates` when no param. Consistent with Library page pattern.

### Figma URL Links Accordion

The Figma URL links (stored in `brand_kits.templates` JSONB) move into a collapsible accordion on the Design Templates tab using shadcn `Accordion`:

```tsx
<Accordion type="single" collapsible>
  <AccordionItem value="figma-links">
    <AccordionTrigger>Figma Links ({templates.length})</AccordionTrigger>
    <AccordionContent>
      {/* Full CRUD: add/edit/delete with name, URL, category */}
      {/* Own save button for template links */}
    </AccordionContent>
  </AccordionItem>
</Accordion>
```

The accordion has its own save button that calls `POST /api/brand-kit` with `{ templates }` only.

### Page Header

Update the page header to be context-aware. When Brand Kit tab is active, show "Brand Kit" subtitle; when Design Templates is active, show "Manage your Figma template designs."

## Acceptance Criteria

### Phase 1: Tab Infrastructure
- [x] `/dashboard/templates/page.tsx` — Add shadcn `Tabs` with "Design Templates" and "Brand Kit" tabs
- [x] URL-persisted tab state via `?tab=brand-kit` search param (matching Library page pattern)
- [x] Existing Figma templates grid renders correctly in "Design Templates" tab (no regression)
- [x] Brand Kit tab shows placeholder content

### Phase 2: Brand Kit Sections (Stacked Layout)
- [x] `BrandKitColors.tsx` — Color palette editor with independent save button and loading/error/success state
- [x] `BrandKitGuidelines.tsx` — Guidelines textarea with independent save button and loading/error/success state
- [x] `BrandKitAvatar.tsx` — Avatar upload/remove (saves immediately on action, independent feedback)
- [x] Brand kit data fetched client-side via `GET /api/brand-kit` on mount
- [x] First-time user with no brand kit row sees defaults (DEFAULT_BRAND_COLORS, empty guidelines, no avatar)
- [x] Per-section save sends only that section's data to `POST /api/brand-kit`

### Phase 3: Figma URL Links Migration
- [x] `BrandKitFigmaLinks.tsx` — Full CRUD for Figma URL links in collapsible accordion
- [x] Accordion placed below the Figma templates grid on Design Templates tab
- [x] Own save button within accordion that persists to `brand_kits.templates`
- [x] Empty state when no URL links exist

### Phase 4: Cleanup
- [x] Delete `/src/app/dashboard/brand-kit/page.tsx`
- [x] Delete or archive the original `BrandKitForm.tsx` (replaced by decomposed components)
- [x] Verify Step7GenerateContent still reads `brand_kits.templates` correctly (no API change, should be unaffected)
- [x] Update `CLAUDE.md` Key URLs section (remove brand-kit reference, note brand kit is under templates)

## Success Metrics

- Brand Kit is accessible from the UI again (via Templates page, Brand Kit tab)
- All existing brand kit functionality preserved (colors, guidelines, avatar, Figma URL links)
- No regression in Figma template upload/edit/render workflow
- Per-section save works independently without clobbering other sections

## Dependencies & Risks

**Dependencies:**
- shadcn `Tabs` component (already installed and used by Library + Settings pages)
- shadcn `Accordion` component (check if installed — may need `npx shadcn-ui@latest add accordion`)
- `GET /api/brand-kit` endpoint (already exists, no changes needed)

**Risks:**
- **State drift**: Per-section save means local state can diverge from DB if user edits multiple sections but only saves one. Mitigated by not re-fetching (keeps local edits intact) and clear per-section save UX.
- **Accordion save confusion**: Users may not realize the Figma URL links accordion has its own save button separate from the Brand Kit tab. Mitigated by placing save button prominently within the accordion.
- **Old route 404**: `/dashboard/brand-kit` will 404 after deletion. Low risk since no in-app links point to it, but browser history entries will break. (Brainstorm decision: remove entirely, no redirect.)

## Implementation Order

```
Phase 1 (Tab Infrastructure)     ~30 min
  └─> Phase 2 (Brand Kit Sections)  ~45 min
  └─> Phase 3 (Figma Links Migration)  ~30 min
Phase 4 (Cleanup)                 ~15 min
```

Phases 2 and 3 can be worked in parallel after Phase 1. Phase 4 depends on both completing.

## Files to Create/Modify/Delete

| Action | File | Description |
|--------|------|-------------|
| **Modify** | `src/app/dashboard/templates/page.tsx` | Add shadcn Tabs, URL param handling, brand kit data fetching |
| **Create** | `src/components/brand-kit/BrandKitColors.tsx` | Color palette section with per-section save |
| **Create** | `src/components/brand-kit/BrandKitGuidelines.tsx` | Guidelines section with per-section save |
| **Create** | `src/components/brand-kit/BrandKitAvatar.tsx` | Avatar upload/remove section |
| **Create** | `src/components/brand-kit/BrandKitFigmaLinks.tsx` | Figma URL links accordion with CRUD + save |
| **Delete** | `src/app/dashboard/brand-kit/page.tsx` | Old orphaned page route |
| **Archive/Delete** | `src/components/brand-kit/BrandKitForm.tsx` | Replaced by decomposed components |
| **Modify** | `CLAUDE.md` | Update Key URLs, remove brand-kit references |

## Sources & References

### Origin
- **Brainstorm document:** [docs/brainstorms/2026-02-21-brand-kit-templates-integration-brainstorm.md](docs/brainstorms/2026-02-21-brand-kit-templates-integration-brainstorm.md) — Key decisions: tabs on templates page, stacked sections (no sub-tabs), merge Figma URL links into Design Templates tab, per-section save, remove old route, reuse existing styling.

### Internal References
- Library page tab pattern: `src/app/dashboard/library/page.tsx` (shadcn Tabs + URL params)
- Settings page tab pattern: `src/components/settings/SettingsForm.tsx` (shadcn Tabs with icons)
- Brand kit types: `src/types/brand-kit.ts`
- Brand kit API: `src/app/api/brand-kit/route.ts` (GET/POST with partial update support)
- Brand kit avatar API: `src/app/api/brand-kit/avatar/route.ts` (POST/DELETE)
- Step7 brand kit usage: `src/components/wizard/Step7GenerateContent.tsx:266-283`
