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
last_refreshed: 2026-08-16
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

Restructured both pages from vertical to horizontal: **fixed left panel** + **flexible right gallery**.

### Layout Architecture

> **Updated 2026-08-16.** The left panel's original *three* zones are now *two*: the prompt and settings share one scroll region. A fixed-height pane with a single flexing band made the settings the only thing that could absorb growth elsewhere, so an auto-growing prompt starved them (~380px → ~160px). See [growing textarea steals the sibling scroll region](../ui-bugs/growing-textarea-in-fixed-height-panel-steals-the-sibling-scroll-region.md). The pane is also `hidden lg:` now — phones take a separate branch, not a `lg:` class, because the panel must not *mount* at phone widths.

```
div.hidden.lg:flex.h-[calc(100vh-80px)].bg-background     (DESKTOP ONLY)
  ├── div.w-[Npx].flex-shrink-0.border-r.flex.flex-col    (LEFT PANEL — 380px video, 340px image)
  │   ├── div.flex-1.overflow-y-auto.min-h-0              (ONE scroll region)
  │   │   ├── (model selector — video only)
  │   │   ├── div.px-6.py-4.border-b                      (prompt + enhance)
  │   │   └── div.px-6.py-5                               (settings)
  │   └── div.px-6.py-4.border-t                          (pinned generate button)
  └── div.flex-1.flex.flex-col.min-w-0.relative           (RIGHT GALLERY)
      ├── div.sticky.top-0.z-10.px-6.py-3.border-b       (gallery header)
      └── div.ref.flex-1.overflow-y-auto.px-6.py-4        (scrollable gallery)
```

**Important**: Do NOT use negative margins (`-mx-*`, `-my-*`) on this container. An earlier version used `-mx-4 lg:-mx-8 -my-8` to bleed edge-to-edge, which caused the left panel to render behind the sidebar and header (see [clipping fix](../ui-bugs/ai-studio-left-panel-clipping-behind-sidebar.md)).

### Critical CSS Patterns

| Pattern | Why |
|---------|-----|
| `w-[Npx] flex-shrink-0` on left panel | Fixed width, never a percentage — prevents flex collapse. The two studios have since diverged: video is `w-[380px]`, image is still `w-[340px]` |
| `px-6 py-5` on panel zones (not `p-5`) | Extra horizontal padding prevents content clipping behind the sidebar |
| `flex-1 overflow-y-auto min-h-0` on scrollable zone | `min-h-0` overrides flex default `min-height: auto`, allowing shrink below content height |
| `flex-1 min-w-0 relative` on right gallery | `min-w-0` prevents overflow; `relative` anchors the FloatingProcessingIndicator |
| No negative margins (`-mx-*`, `-my-*`) | Causes panel to render behind sidebar/header — see [clipping bug](../ui-bugs/ai-studio-left-panel-clipping-behind-sidebar.md) |
| No React Fragments as direct flex children | Fragments create invisible flex items causing layout bugs |

### Files Modified (9) + Created (2)

**Video page:**
- `src/components/ai-videos/AiVideoStudio.tsx` — horizontal flex, left panel renders form OR refinement chat
- `src/components/ai-videos/VideoGeneratorForm.tsx` — left panel, flat settings (no collapsible). Was 3-zone; now 2 (one scroll region + pinned generate)
- `src/components/ai-videos/VideoRefinementChat.tsx` — `flex flex-col h-full` instead of `motion.div` absolute overlay
- `src/components/ai-videos/VideoHistoryList.tsx` — `grid-cols-3`, `viewMode` prop, `data-processing` attribute
- `src/components/ai-videos/VideoCard.tsx` — `compact` prop hides text below thumbnails

**Image page:**
- `src/components/ai-images/AiImageStudio.tsx` — same horizontal pattern
- `src/components/ai-images/ImagePromptBar.tsx` — left panel, 80x80 reference image preview. Was 3-zone; now 2, and its root is `flex-1 min-h-0` rather than `h-full` (it sits below the model selector, so `h-full` overhung the panel by 58px)
- `src/components/ai-images/ImageGrid.tsx` — masonry `columns-3`, `viewMode` prop

**New shared components:**
- ~~`src/components/shared/GalleryViewToggle.tsx` — compact/detailed toggle with localStorage~~ — **removed since**; no `GalleryViewToggle` or `viewMode` remains anywhere in `src/`
- `src/components/shared/FloatingProcessingIndicator.tsx` — IntersectionObserver pill (still in use by both studios)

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

> **Updated 2026-08-16.** The first two below were removed after this decision; only the floating indicator survives.

- ~~**Compact/detailed toggle**: `GalleryViewToggle` in gallery header~~ — gone, along with the `viewMode` prop it drove
- ~~**localStorage persistence**: key `a47:gallery-view-mode`~~ — gone; see the localStorage note under Prevention Strategies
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
- **Removed**: 21:9 aspect ratio (rarely used — since **restored**, and now offered by the current models), model selector display (only one model — since restored, the studios now select across several), quantity was briefly hardcoded to 2 then restored as 1/2 pills, watermark toggle (always off)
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
- [ ] **Test with long content, not just a short viewport.** A fixed-height pane with exactly one flexing band means every pixel any *other* band gains is taken out of that one. The viewport-height item above does not catch this: the starvation happens at a fixed viewport when content grows. Before making any band's height dynamic, check how many siblings flex
- [ ] Prefer **one** scroll region per panel, with pinned chrome outside it — more than one means the user must discover which region a gesture scrolls
- [ ] Test with the sidebar visible — verify no label clipping

### localStorage Convention — superseded, see note

> **Superseded 2026-08-16.** The convention below was established here and **no longer has a single adherent**. `a47:gallery-view-mode` was deleted with the view toggle, and the one localStorage key left in `src/` uses a different shape entirely: `a47.workspace.chatWidthPct` (dots, not a colon) in `src/components/workspace/ChatPanelWrapper.tsx`. Recorded so the next person knows a namespacing decision was once made and which way it drifted — **not** as a rule to follow. Pick a shape deliberately before adding the next key.

Convention as originally established:
- Namespace: `a47:[feature]` (e.g., `a47:gallery-view-mode`)
- Always wrap reads/writes in try/catch (SSR + private browsing)
- Initialize with `useState(() => ...)` to read on mount, `useEffect` to persist on change
- Type guard the stored value before using

### Shared Component Extraction
Extract to `src/components/shared/` when:
- Used in 2+ pages (`FloatingProcessingIndicator` is used by both video + image studios; `GalleryViewToggle`, the original example here, has since been removed)
- No dependency on parent internal state (props only)
- Self-contained with clear prop interface

## Related Documentation

- [Growing textarea steals the sibling scroll region](../ui-bugs/growing-textarea-in-fixed-height-panel-steals-the-sibling-scroll-region.md) — **supersedes the three-zone panel structure above**; why a fixed-height pane with one flexing band starves that band
- [Left panel clipping fix](../ui-bugs/ai-studio-left-panel-clipping-behind-sidebar.md) — negative margins caused panel to render behind sidebar/header
- [Chat panel width collapse fix](../ui-bugs/chat-panel-width-collapse-wrapper-div.md) — `flex-shrink-0` pattern origin
- [Mobile sidebar blank column fix](../ui-bugs/mobile-sidebar-blank-column-flex-layout.md) — Fragment siblings in flex-row
- [Wizard right panel redesign](../architecture-decisions/wizard-right-panel-context-redesign.md) — callback pattern for conditional panel rendering
- [Library page overhaul](../architecture-decisions/library-page-overhaul-filters-thumbnails-analytics.md) — gallery + filter pattern precedent
- [Option B requirements](../../brainstorms/2026-03-21-option-b-left-panel-layout-requirements.md) — original spec
- [Implementation plan](../../plans/2026-03-21-002-feat-option-b-left-panel-layout-plan.md) — phase-by-phase plan
