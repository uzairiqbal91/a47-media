---
title: "feat: Option B Left Panel Layout for AI Videos & Images"
type: feat
status: active
date: 2026-03-21
origin: docs/brainstorms/2026-03-21-option-b-left-panel-layout-requirements.md
---

# feat: Option B Left Panel Layout for AI Videos & Images

## Overview

Restructure `/dashboard/ai-videos` and `/dashboard/ai-images` from a vertical layout (gallery above, prompt bar below) to a horizontal Left Panel + Right Gallery layout. The left panel is 340px with three zones: fixed prompt top, scrollable settings middle, pinned generate button bottom. The right side holds the gallery — uniform grid for videos, masonry for images — with toggleable compact/detailed view.

## Problem Statement / Motivation

(see origin: `docs/brainstorms/2026-03-21-option-b-left-panel-layout-requirements.md`)

The current bottom-bar layout wastes ~50% of viewport on the prompt area, hides advanced settings poorly, and forces users to bounce between prompt (bottom) and results (top). Power users need all controls visible simultaneously while maximizing gallery scan-ability.

## Proposed Solution

### Implementation Phases

#### Phase 1: Shared Layout Shell + Video Page

Restructure `AiVideoStudio` from vertical to horizontal layout. Extract the prompt + settings into a left panel component. Adjust the gallery grid from 4 columns to 3 columns.

**Files to modify:**
- `src/components/ai-videos/AiVideoStudio.tsx` — new horizontal flex layout
- `src/components/ai-videos/VideoGeneratorForm.tsx` — restructure as left panel content (three-zone layout)
- `src/components/ai-videos/VideoHistoryList.tsx` — adjust grid to `grid-cols-3`, add compact/detailed toggle

**New files:**
- `src/components/shared/GalleryViewToggle.tsx` — compact/detailed toggle component (shared between pages)
- `src/components/shared/FloatingProcessingIndicator.tsx` — "N generating..." pill (shared)

**Layout structure:**
```
div.flex.h-[calc(100vh-80px)].-mx-4.lg:-mx-8.-my-8
  ├── div.w-[340px].flex-shrink-0.border-r.flex.flex-col  (LEFT PANEL)
  │   ├── div.p-5.border-b                                 (ZONE 1: Fixed prompt)
  │   │   ├── textarea (3-4 rows, ~100px)
  │   │   └── "Enhance" button
  │   ├── div.flex-1.overflow-y-auto.min-h-0.p-5          (ZONE 2: Scrollable settings)
  │   │   ├── Frame uploads (64x64 slots)
  │   │   ├── Aspect ratio pills
  │   │   ├── Duration segmented control
  │   │   ├── Model selector dropdown
  │   │   └── Collapsible "Advanced" section
  │   └── div.p-4.border-t                                 (ZONE 3: Pinned generate)
  │       └── Full-width Generate button with credit cost
  └── div.flex-1.flex.flex-col.min-w-0                    (RIGHT GALLERY)
      ├── div.sticky.top-0.z-10.px-6.py-3.border-b       (Gallery header)
      │   ├── "My Videos" + count
      │   └── GalleryViewToggle (compact/detailed)
      └── div.flex-1.overflow-y-auto.px-6.py-4            (Scrollable gallery)
          ├── grid.grid-cols-3.gap-4                       (Video cards)
          └── FloatingProcessingIndicator                   (conditional)
```

**Critical CSS gotchas** (from institutional learnings):
- Left panel: `w-[340px] flex-shrink-0` — never use percentage widths without parent having defined width
- Scrollable middle zone: `flex-1 overflow-y-auto min-h-0` — `min-h-0` is critical in nested flex to allow shrinking below content height
- Right gallery: `flex-1 min-w-0` — `min-w-0` prevents flex child from overflowing
- No React Fragments as direct children of the flex container — wrap in divs

#### Phase 2: Image Page

Apply the same layout pattern to `AiImageStudio`, with image-specific differences.

**Files to modify:**
- `src/components/ai-images/AiImageStudio.tsx` — new horizontal flex layout
- `src/components/ai-images/ImagePromptBar.tsx` — restructure as left panel content
- `src/components/ai-images/ImageGrid.tsx` — adjust masonry to `columns-3`, add compact/detailed toggle support

**Image page differences:**
- Left panel: larger reference image preview (~80x80) in the settings zone, fewer settings overall
- Gallery: masonry layout (`columns-3`) instead of uniform grid
- No frame uploads — replaced by larger reference image upload area
- Fewer advanced options (just negative prompt + watermark)

#### Phase 3: Gallery Features

Add the toggleable compact/detailed view and generation feedback features.

**Compact/detailed toggle:**
- `GalleryViewToggle` component: two icon buttons (grid-compact / grid-detailed) in gallery header
- Compact view: cards show thumbnail only (no prompt text below). More items visible (~14-16)
- Detailed view: cards show thumbnail + 2-line clamped prompt. Default on first visit (~10-12 items)
- Preference persisted to `localStorage` key `a47:gallery-view-mode` (value: `'compact' | 'detailed'`)
- Read preference on mount via `useState(() => localStorage.getItem(...) ?? 'detailed')`

**Generation feedback:**
- Toast via `sonner`: `toast('Generation started', { action: { label: 'View', onClick: () => scrollToTop() } })`
- `FloatingProcessingIndicator`: appears when any processing card scrolls out of viewport
  - Uses `IntersectionObserver` on processing cards
  - Renders a fixed pill in top-right of gallery: `"[spinner] N generating..."`
  - Click scrolls gallery to top
  - Z-index: `z-25` (above gallery, below lightbox at `z-50`)

#### Phase 4: Refinement Chat Adjustment

The `VideoRefinementChat` currently floats as an absolute-positioned bottom sheet. In the new layout, it should slide into the left panel area, replacing the settings temporarily.

**Approach:** When `isRefining` is true, the left panel renders `VideoRefinementChat` instead of the form. The generate button zone is replaced by the chat input. The gallery remains unchanged.

This uses the callback pattern established in the wizard right panel redesign: parent (`AiVideoStudio`) owns the `isRefining` state, conditionally renders the form or refinement chat in the left panel slot.

## Technical Considerations

### Component Decomposition

Both studios currently have clean state ownership at the top level. The refactor does NOT change state management — only layout structure:

| Current | After |
|---------|-------|
| `AiVideoStudio` owns all state, vertical layout | Same state ownership, horizontal layout |
| `VideoGeneratorForm` is a bottom bar | `VideoGeneratorForm` is left panel content with three-zone layout |
| `VideoHistoryList` renders full-width grid | Same component, narrower grid (3 cols) |
| `VideoRefinementChat` is absolute overlay | Renders inside left panel conditionally |

### Existing Behavior Preserved (from origin)

- Video card 3-state rendering: processing/failed/cancelled with error categorization and credit refund badges
- Image card 3-state rendering: processing/failed/completed with hover overlay actions
- SSRF validation on frame/reference URLs
- Rate limits: max 4 concurrent images, 20/day per user
- Credit billing: upfront deduction with refund on failure
- Hooks ordering (no early returns before hooks — P1 fix from PR #121)
- Lightbox + refinement chat UX — preserved as-is (R21, R22, R23)

### localStorage Key Convention

First localStorage preference in this codebase. Establish convention:
- Key: `a47:gallery-view-mode`
- Value: `'compact' | 'detailed'`
- Read: `useState<'compact' | 'detailed'>(() => { try { return localStorage.getItem('a47:gallery-view-mode') as ... ?? 'detailed' } catch { return 'detailed' } })`
- Write: `useEffect(() => { try { localStorage.setItem(...) } catch {} }, [viewMode])`
- Wrapped in try/catch for SSR safety and private browsing

### Toast Pattern

Existing pattern uses `sonner` (`import { toast } from 'sonner'`). Toast with action button:
```ts
toast('Generation started', {
  action: {
    label: 'View',
    onClick: () => galleryRef.current?.scrollTo({ top: 0, behavior: 'smooth' })
  }
})
```

### Grid / Masonry Adjustments

**Videos:** `grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4` → `grid-cols-1 sm:grid-cols-2 lg:grid-cols-3` (drop xl:4 since gallery is narrower)

**Images:** `columns-2 sm:columns-3 lg:columns-4` → `columns-2 sm:columns-3` (drop lg:4)

## Acceptance Criteria

### Layout Structure
- [ ] Both pages use 340px left panel + right gallery layout (R1)
- [ ] Left panel has three zones: fixed prompt top, scrollable settings middle, pinned generate bottom (R2)
- [ ] Prompt and generate button are always visible without scrolling the panel
- [ ] Settings scroll independently in the middle zone
- [ ] Image page uses extra panel space for larger reference image preview (R4)

### Video Page Settings (R5, R6)
- [ ] Always visible: frame uploads (64x64), aspect ratio pills, duration control, model dropdown
- [ ] Behind "Advanced" toggle: negative prompt, seed, resolution, quantity, audio, reference image, motion controls

### Image Page Settings (R7, R8)
- [ ] Always visible: reference image upload (80x80), aspect ratio pills, size dropdown, quantity pills
- [ ] Behind "Advanced" toggle: negative prompt, watermark

### Gallery (R9-R13)
- [ ] Video gallery: uniform `grid-cols-3` layout with 16:9 cards
- [ ] Image gallery: masonry `columns-3` layout preserving aspect ratios
- [ ] Compact/detailed view toggle in gallery header
- [ ] Compact view: thumbnails only, ~14-16 items above fold
- [ ] Detailed view: thumbnails + 2-line prompt, ~10-12 items above fold
- [ ] View preference persists via localStorage across sessions
- [ ] Default is "detailed" on first visit

### Gallery States (R14-R17)
- [ ] Processing: shimmer + spinner + queue position + elapsed time
- [ ] Failed: red error state + "Credits refunded" + retry
- [ ] Completed videos: hover-to-play, duration badge, play overlay
- [ ] Completed images: hover overlay with download/reference/delete actions

### Generation Feedback (R18-R20)
- [ ] New generation appears at top-left, no auto-scroll
- [ ] Toast notification: "Generation started" with "View" link
- [ ] Floating "N generating..." pill when processing items scroll out of view
- [ ] Floating pill click scrolls to top

### Preserved (R21-R23)
- [ ] Lightbox unchanged
- [ ] Refinement chat unchanged
- [ ] Refine workflow (80/20 split) unchanged

## Dependencies & Risks

### Dependencies
- `sonner` toast library (already installed)
- `motion/react` for animations (already installed)
- `IntersectionObserver` API (supported in all target browsers)

### Risks
- **Gallery width reduction** (from full-width to ~860px): Cards will be smaller. Mitigation: test readability at 3-col width; the compact/detailed toggle helps.
- **Refinement chat in left panel**: May feel cramped at 340px. Mitigation: the existing `RefinementPanel` in the lightbox already works at 380px, so 340px should be workable with minor adjustments.
- **Mobile breakpoint**: Left panel layout won't work on mobile. Scope boundary: desktop only for now (deferred per origin).

## Success Metrics

- User can see prompt, all frequently-used settings, AND generate button simultaneously
- Gallery shows 9-12 items above fold (detailed) or 14-16 (compact) at 1440px
- Compact/detailed toggle is instant (no re-render delay)
- View preference survives browser restart

## Sources & References

### Origin
- **Origin document:** [docs/brainstorms/2026-03-21-option-b-left-panel-layout-requirements.md](docs/brainstorms/2026-03-21-option-b-left-panel-layout-requirements.md) — Key decisions: Option B for both pages, 340px panel, three-zone structure, grid for videos / masonry for images, toggleable compact/detailed, toast + floating pill feedback, localStorage persistence

### Internal References
- Component structure: `src/components/ai-videos/AiVideoStudio.tsx`, `src/components/ai-images/AiImageStudio.tsx`
- Panel pattern: `docs/solutions/architecture-decisions/wizard-right-panel-context-redesign.md` (callback pattern, fixed splits)
- Flex gotchas: `docs/solutions/ui-bugs/chat-panel-width-collapse-wrapper-div.md` (flex-shrink-0, min-h-0)
- Mobile flex: `docs/solutions/ui-bugs/mobile-sidebar-blank-column-flex-layout.md` (Fragment siblings)
- Toast library: `sonner` — `import { toast } from 'sonner'`
- Gallery pattern: `docs/solutions/architecture-decisions/library-page-overhaul-filters-thumbnails-analytics.md`
- P1 fixes: `docs/solutions/code-review/ai-image-studio-pr121-p1-p2-fixes.md`
- Design Figma: https://www.figma.com/design/P7wPngn0cnzCokUtChbIPR (Option B frames)
