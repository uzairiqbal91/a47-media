---
title: "AI Studio Horizontal Panel Layout Restructure"
category: architecture-decisions
date: 2026-03-22
tags:
  - layout
  - flex-layout
  - ai-videos
  - ai-images
  - component-restructuring
  - shared-components
  - localStorage
severity: medium
component:
  - AiVideoStudio
  - AiImageStudio
  - VideoGeneratorForm
  - ImagePromptBar
  - VideoRefinementChat
  - GalleryViewToggle
  - FloatingProcessingIndicator
related_issues:
  - "feat/ai-studio-layout-redesign branch"
---

# AI Studio Horizontal Panel Layout Restructure

## Problem

The AI Video Studio (`/dashboard/ai-videos`) and AI Image Studio (`/dashboard/ai-images`) used a vertical layout: gallery on top, floating prompt bar anchored to the bottom. This wasted ~50% of viewport on the prompt area, hid advanced settings behind collapsibles, and forced users to bounce between prompt (bottom) and results (top). Power users needed all controls visible simultaneously while maximizing gallery scan-ability.

## Root Cause

The original layout was designed for a simpler prompt-only input. As settings grew (frame guides, aspect ratio, duration, resolution, reference images, negative prompt), the bottom bar became cramped and required collapsible sections that hid frequently-used controls.

## Solution

Restructured both pages from vertical to horizontal: **340px fixed left panel** + **flexible right gallery**.

### Layout Architecture

```
div.flex.h-[calc(100vh-80px)].bg-background
  ├── div.w-[340px].flex-shrink-0.border-r.flex.flex-col  (LEFT PANEL)
  │   ├── div.px-6.py-5.border-b                          (ZONE 1: Fixed prompt + enhance)
  │   ├── div.flex-1.overflow-y-auto.min-h-0.px-6.py-5   (ZONE 2: Scrollable settings)
  │   └── div.px-6.py-4.border-t                          (ZONE 3: Pinned generate button)
  └── div.flex-1.flex.flex-col.min-w-0.relative           (RIGHT GALLERY)
      ├── div.sticky.top-0.z-10.px-6.py-3.border-b       (Gallery header + view toggle)
      └── div.ref.flex-1.overflow-y-auto.px-6.py-4        (Scrollable gallery)
```

**Important**: Do NOT use negative margins (`-mx-*`, `-my-*`) on this container. An earlier version used `-mx-4 lg:-mx-8 -my-8` to bleed edge-to-edge, which caused the left panel to render behind the sidebar and header (see [clipping fix](../ui-bugs/ai-studio-left-panel-clipping-behind-sidebar.md)).

### Critical CSS Patterns

| Pattern | Why |
|---------|-----|
| `w-[340px] flex-shrink-0` on left panel | Fixed width, never use percentage — prevents flex collapse |
| `px-6 py-5` on panel zones (not `p-5`) | Extra horizontal padding prevents content clipping behind the sidebar |
| `flex-1 overflow-y-auto min-h-0` on scrollable zone | `min-h-0` overrides flex default `min-height: auto`, allowing shrink below content height |
| `flex-1 min-w-0 relative` on right gallery | `min-w-0` prevents overflow; `relative` anchors the FloatingProcessingIndicator |
| No negative margins (`-mx-*`, `-my-*`) | Causes panel to render behind sidebar/header — see [clipping bug](../ui-bugs/ai-studio-left-panel-clipping-behind-sidebar.md) |
| No React Fragments as direct flex children | Fragments create invisible flex items causing layout bugs |

### Files Modified (9) + Created (2)

**Video page:**
- `src/components/ai-videos/AiVideoStudio.tsx` — horizontal flex, left panel renders form OR refinement chat
- `src/components/ai-videos/VideoGeneratorForm.tsx` — 3-zone left panel, flat settings (no collapsible)
- `src/components/ai-videos/VideoRefinementChat.tsx` — `flex flex-col h-full` instead of `motion.div` absolute overlay
- `src/components/ai-videos/VideoHistoryList.tsx` — `grid-cols-3`, `viewMode` prop, `data-processing` attribute
- `src/components/ai-videos/VideoCard.tsx` — `compact` prop hides text below thumbnails

**Image page:**
- `src/components/ai-images/AiImageStudio.tsx` — same horizontal pattern
- `src/components/ai-images/ImagePromptBar.tsx` — 3-zone left panel, 80x80 reference image preview
- `src/components/ai-images/ImageGrid.tsx` — masonry `columns-3`, `viewMode` prop

**New shared components:**
- `src/components/shared/GalleryViewToggle.tsx` — compact/detailed toggle with localStorage
- `src/components/shared/FloatingProcessingIndicator.tsx` — IntersectionObserver pill

### Video Settings (Final Order, All Flat)

1. Frame guides (first/last frame upload slots, 64x64)
2. Aspect ratio pills (16:9, 4:3, 1:1, 3:4, 9:16, Smart)
3. Duration slider (4–12s)
4. Output sound toggle
5. Resolution pills (720p, 1080p)
6. Quantity pills (1 or 2)
7. Reference image upload
8. Negative prompt textarea

### Gallery Features

- **Compact/detailed toggle**: `GalleryViewToggle` in gallery header; compact hides prompt text below cards
- **localStorage persistence**: key `a47:gallery-view-mode`, values `'compact' | 'detailed'`, wrapped in try/catch for SSR safety
- **Floating indicator**: `FloatingProcessingIndicator` uses `IntersectionObserver` on `[data-processing]` elements; shows "N generating..." pill when processing cards scroll out of view

### Refinement Chat Integration

When `isRefining` is true, the left panel conditionally renders `VideoRefinementChat` instead of the form. The chat fills the full panel height (`flex flex-col h-full`). Previously it was a `motion.div` absolute-positioned bottom sheet overlay.

### Image Settings (Final Order, All Flat)

1. Reference image upload (80x80 preview)
2. Size dropdown (2K, Square, Landscape, Portrait)
3. Quantity pills (1-4)
4. Negative prompt textarea

Watermark option removed (always off). Enhance prompt button added (same pattern as video page, Seedream 5.0 optimized system prompt via `/api/ai-images/enhance-prompt`).

## Settings Iteration History

During implementation, settings were iterated:
- **Removed**: 21:9 aspect ratio (rarely used), model selector display (only one model), quantity was briefly hardcoded to 2 then restored as 1/2 pills, watermark toggle (always off)
- **Added then removed**: Lock camera toggle (`camera_fixed` API param), seed input — Seedance 1.5 Pro supports both but added complexity without user value
- **Added**: Enhance prompt button on image page (matching video page pattern)
- **Moved from collapsible to flat**: negative prompt, resolution, reference image — all always visible now

## Prevention Strategies

### CSS Flex Layout Checklist
Before building any flex-based panel layout:
- [ ] Fixed-width panels use `w-[Npx] flex-shrink-0` (never percentage)
- [ ] Scrollable zones have `flex-1 overflow-y-auto min-h-0`
- [ ] Flexible children have `min-w-0` to prevent overflow
- [ ] No React Fragments as direct flex children
- [ ] **No negative margins** on the container — they cause clipping behind sidebar/header
- [ ] Use `px-6` (not `p-5`) for panel zone padding to clear the sidebar
- [ ] Test at multiple viewport heights — verify zones don't collapse
- [ ] Test with the sidebar visible — verify no label clipping

### localStorage Convention
First localStorage key in the codebase. Convention established:
- Namespace: `a47:[feature]` (e.g., `a47:gallery-view-mode`)
- Always wrap reads/writes in try/catch (SSR + private browsing)
- Initialize with `useState(() => ...)` to read on mount, `useEffect` to persist on change
- Type guard the stored value before using

### Shared Component Extraction
Extract to `src/components/shared/` when:
- Used in 2+ pages (GalleryViewToggle used in both video + image studios)
- No dependency on parent internal state (props only)
- Self-contained with clear prop interface

## Related Documentation

- [Left panel clipping fix](../ui-bugs/ai-studio-left-panel-clipping-behind-sidebar.md) — negative margins caused panel to render behind sidebar/header
- [Chat panel width collapse fix](../ui-bugs/chat-panel-width-collapse-wrapper-div.md) — `flex-shrink-0` pattern origin
- [Mobile sidebar blank column fix](../ui-bugs/mobile-sidebar-blank-column-flex-layout.md) — Fragment siblings in flex-row
- [Wizard right panel redesign](../architecture-decisions/wizard-right-panel-context-redesign.md) — callback pattern for conditional panel rendering
- [Library page overhaul](../architecture-decisions/library-page-overhaul-filters-thumbnails-analytics.md) — gallery + filter pattern precedent
- [Option B requirements](../../brainstorms/2026-03-21-option-b-left-panel-layout-requirements.md) — original spec
- [Implementation plan](../../plans/2026-03-21-002-feat-option-b-left-panel-layout-plan.md) — phase-by-phase plan
