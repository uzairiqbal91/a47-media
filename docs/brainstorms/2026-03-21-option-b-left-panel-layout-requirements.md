---
date: 2026-03-21
topic: option-b-left-panel-layout
---

# AI Videos & Images — Option B Left Panel Layout

## Problem Frame

Following the layout comparison (see `2026-03-21-ai-studio-layout-redesign-requirements.md`), Option B (Left Panel + Right Gallery) was selected for both `/dashboard/ai-videos` and `/dashboard/ai-images`. This document defines the detailed design decisions for how the layout should look and behave for power users.

## Requirements

### Left Panel (Both Pages)

- R1. Panel is 340px wide on both pages, fixed position, does not collapse
- R2. Panel has three zones: **fixed prompt top** (~100px textarea, 3-4 lines), **scrollable settings middle**, **pinned generate button bottom**
- R3. Enhance Prompt button sits inline below the prompt textarea (small "Enhance" text button)
- R4. Image page uses extra panel space (from fewer settings) for a larger reference image upload preview area

### Left Panel — Video Page Settings (scrollable middle zone)

- R5. Always visible: Frame uploads (first/last, 64x64 slots), aspect ratio (icon pills), duration (segmented control 5s/10s), model selector (dropdown)
- R6. Behind "Advanced" collapsible: negative prompt, seed, resolution, quantity, audio toggle, reference image, motion controls

### Left Panel — Image Page Settings (scrollable middle zone)

- R7. Always visible: Reference image upload (larger preview, ~80x80), aspect ratio (icon pills), size dropdown, quantity pills (×1-×4)
- R8. Behind "Advanced" collapsible: negative prompt, watermark toggle

### Gallery (Right Side)

- R9. Video gallery uses a uniform grid layout (16:9 aspect ratio cards, `grid-cols-3` at ~860px available width)
- R10. Image gallery uses masonry layout (CSS columns, `columns-3` at ~860px, preserving natural aspect ratios)
- R11. Gallery cards support toggleable **compact view** (thumbnails only, more items visible) and **detailed view** (thumbnails + 2-line prompt text below). Toggle control in gallery header area.
- R12. View preference (compact vs detailed) persists across sessions via localStorage
- R13. Default view on first visit is **detailed** (prompts visible)

### Gallery States

- R14. Processing items: shimmer animation + spinner + queue position + elapsed time
- R15. Failed items: red error state + "Credits refunded" label + retry action
- R16. Completed video cards: hover-to-play preview, duration badge, play icon on hover overlay
- R17. Completed image cards: hover overlay with quick action buttons (download, use as reference, delete)

### Generation Feedback

- R18. When user clicks Generate, new processing card appears at top-left of gallery. Gallery does NOT auto-scroll.
- R19. A brief toast notification appears: "Generation started" with a "View" link that scrolls gallery to top when clicked
- R20. Floating "N generating..." pill appears in gallery area when processing items scroll out of viewport. Clicking it scrolls to top.

### Preserved (No Changes)

- R21. Lightbox (fullscreen overlay with video/image display) — preserved as-is
- R22. Refinement chat sidebar within lightbox — preserved as-is
- R23. The view → refine → regenerate loop remains the primary post-generation workflow (80% refine, 20% download)

## Success Criteria

- Power user can see prompt, all frequently-used settings, AND the generate button simultaneously without scrolling the panel
- Gallery shows at least 9-12 items above the fold in detailed view, 14-16 in compact view
- Switching between compact and detailed view is instant (no page reload)
- View preference persists across browser sessions

## Scope Boundaries

- Desktop only (1440px) — mobile/tablet deferred
- No changes to lightbox or refinement chat
- No changes to API/backend — frontend layout only
- No new settings or parameters — only reorganizing existing ones
- Settings-open variant Figma frames are out of scope (the panel always shows settings)

## Key Decisions

- **Option B for both pages**: Left Panel + Right Gallery — power-user friendly, all controls visible
- **340px panel for both**: Image page uses extra space for larger reference image preview
- **Three-zone panel**: Fixed prompt, scrollable settings, pinned generate — ensures prompt and generate are always accessible
- **Grid for videos, masonry for images**: Each gallery optimized for its content type
- **Toggleable density**: User controls compact vs detailed view, preference persists
- **Toast + floating pill for generation feedback**: Non-intrusive, no auto-scroll, user stays in control

## Outstanding Questions

### Deferred to Planning
- [Affects R12][Technical] Best localStorage key naming and structure for persisting view preference
- [Affects R11][Technical] Where to place the compact/detailed toggle — icon toggle in gallery header bar vs dropdown
- [Affects R20][Technical] Intersection Observer vs scroll position check for floating indicator trigger
- [Affects R2][Needs research] Exact panel zone heights — should prompt zone be resizable via drag handle?

## Next Steps

→ /ce:plan for structured implementation planning
