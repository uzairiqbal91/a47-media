---
topic: Video Card UX Cleanup
date: 2026-03-20
status: decided
---

# Video Card UX Cleanup

## Problem

The AI Video Studio switched from a two-panel list layout to a gallery grid, but VideoRow was designed as an expandable horizontal row. In a 4-column grid, each card tries to show thumb + prompt + 5 action buttons horizontally — causing overflow and clutter. The expanded state also breaks grid flow.

## What We're Building

Redesign VideoRow into a **visual card** format matching ImageCard's pattern, with a **lightbox overlay** for the detail view. This creates consistency between the video and image pages.

### Card Design (Grid View)

- **Video thumbnail** fills the top of the card (aspect-video ratio, 16:9)
- Hover: video auto-plays (muted), dark overlay appears with centered play icon
- **Below thumbnail**: 2-line clamped prompt text + relative timestamp
- **No action buttons visible on card** — all actions in lightbox
- Processing/failed/cancelled states use same card shape with status indicators

### Lightbox Detail View (Click → Overlay)

- Full-screen dark overlay (`bg-black/90 backdrop-blur-sm`)
- Centered video player with native controls
- Below video: full prompt text, timestamp, metadata
- Action bar (pill-shaped, like ImageLightbox):
  - Download, Copy Prompt, Reuse Prompt, Refine, Delete
- Arrow navigation between videos (left/right)
- Keyboard: Escape closes, arrows navigate
- Close button top-right

### Status Cards (Non-Completed)

- **Processing/Pending**: Shimmer card with spinner, queue position shown
- **Failed**: Error icon overlay, error message below, click opens lightbox with Retry/Refine
- **Cancelled**: Greyed-out card with "Cancelled" badge

## Why This Approach

1. **Consistency** — Same pattern as ImageCard + ImageLightbox (users learn one interaction model)
2. **Clean grid** — No text buttons cluttering the grid; visual-first browsing
3. **No grid-breaking expand** — Lightbox overlay keeps grid layout intact
4. **Progressive disclosure** — Browse visually, click for details and actions
5. **YAGNI** — Reuses existing ImageLightbox patterns, minimal new code

## Key Decisions

- [x] Card style: Visual card (thumbnail on top, prompt below)
- [x] Detail view: Lightbox overlay (not inline expand)
- [x] Actions: Lightbox only (no buttons on card surface)
- [x] Consistency: Match ImageCard/ImageLightbox patterns

## Open Questions

_None — all key decisions resolved._

## Reference Files

- `src/components/ai-images/ImageCard.tsx` — card pattern to follow
- `src/components/ai-images/ImageLightbox.tsx` — lightbox pattern to follow
- `src/components/ai-videos/VideoRow.tsx` — current implementation to replace
