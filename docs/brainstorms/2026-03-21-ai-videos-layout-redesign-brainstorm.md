# AI Videos Layout Redesign — Option B: Left Panel

**Date:** 2026-03-21
**Status:** Brainstorm
**Figma:** P7wPngn0cnzCokUtChbIPR (node 3:2)

## What We're Building

Redesigning the AI Videos page (`/dashboard/ai-videos`) from the current layout (sticky bottom prompt bar + scrollable video grid above) to a **two-column layout with a fixed left panel** for prompt/settings and a scrollable video grid on the right.

### Current Layout
```
┌─────────────────────────────────────┐
│ My Videos (50)          [credits]   │
├─────────────────────────────────────┤
│ [card] [card] [card] [card]         │ ← scrollable grid
│ [card] [card] [card] [card]         │
│ [card] [card] [card] [card]         │
├─────────────────────────────────────┤
│ [Sticky bottom: prompt + settings   │ ← VideoGeneratorForm
│  + frame uploads + chips + generate] │
└─────────────────────────────────────┘
```

### New Layout (Option B from Figma)
```
┌──────────┬──────────────────────────┐
│ PROMPT   │ My Videos  28    credits │ ← header row
│ [text    │                          │
│  area]   │ [card] [card] [card]     │ ← 3-col grid (was 4)
│ 0/2000   │ [card] [card] [card]     │
│          │ [card] [card] [card]     │
│ REF FRMS │                          │
│ [F] [L]  │                          │
│          │                          │
│ SETTINGS │                          │
│ Ratio    │                          │
│ Duration │                          │
│ Model    │                          │
│          │                          │
│ ▸ Adv.   │                          │
│          │                          │
│[Generate │                          │
│ · 3 cr]  │                          │
└──────────┴──────────────────────────┘
```

## Why This Approach

- **Always-visible form**: No need to scroll down or open a collapsed bar — prompt and settings are always in view
- **Better space utilization**: Form doesn't overlap grid content
- **Clearer hierarchy**: Dedicated sections (Prompt → Reference Frames → Settings → Advanced → Generate)
- **Matches Figma spec**: Direct implementation of Option B

## Key Design Specs (from Figma)

### Layout Structure
- **Page background**: `#f9fafb`
- **Left sidebar (nav)**: 80px wide, `#12122e` (dark navy)
- **Left panel**: 340px wide, `#ffffff`, contains all form elements
- **Right panel**: remaining width (~1040px), `#ffffff` background area, 24px horizontal / 20px vertical padding
- **Header**: 80px tall, contains "My Videos" title + count + credits badge
- **Overall container**: horizontal flex, 1380px content width

### Left Panel Sections (top to bottom)
1. **Prompt** — Label: "PROMPT" (Montserrat 11px SemiBold, uppercase, `#6b7280`), textarea with 8px radius, `#ffffff` bg, 12px padding, placeholder text Montserrat 13px `#9ca3af`, char counter "0 / 2000" (10px, `#9ca3af`)
2. **Reference Frames** — Label same style, two 64x64px upload boxes (`#f9fafb`, 8px radius), 12px gap
3. **Settings** — Label same style, rows for Aspect Ratio (icon pills), Duration (pill toggle 5s/10s), Model (dropdown with 6px radius)
4. **Advanced options** — Collapsible, chevron + text (Montserrat 12px, `#6b7280`)
5. **Generate button** — Full width (299px), 41px tall, `#ff3c51` bg, 8px radius, white text "Generate · 3 credits" (Montserrat 14px SemiBold), sparkle icon

### Right Panel (Video Grid)
- **Grid**: 3 columns (was 4 in current layout)
- **Card size**: ~320px wide
- **Card structure**: Thumbnail (320x180, 4px radius top), info area (padding 10px h, 8px v, vertical, 4px gap)
- **Card bg**: `#e5e7eb`
- **Processing state**: Spinner + "Generating..." + "Position 1 · 0:42"
- **Failed state**: Warning icon + "Generation failed" + "Credits refunded" (on red/warm bg)
- **Completed state**: Thumbnail + duration badge (bottom-right)
- **Info area**: Prompt text (truncated), metadata row (ratio · time ago)

### Status Badge
- "2 generating..." pill: `#ffffff` bg, 20px radius, 8px gap, red dot (`#ff3c51`, 8px, 4px radius)
- Position: floating over grid area (top-right of first generating card)

### Typography
- **Title**: "My Videos" — Saira SemiCondensed 22px SemiBold `#0a0a0a`
- **Subtitle**: "28 videos" — Montserrat 13px Regular `#6b7280`
- **Credits badge**: Dark pill `#12122e`, 20px radius, gold dot + white text Montserrat 12px Medium

## Key Decisions

1. **Left panel is fixed/sticky, right panel scrolls** — form always visible while browsing history
2. **Grid changes from 4 to 3 columns** — cards are larger (~320px vs ~232px) for better readability
3. **Form layout is vertical** — sections stacked (Prompt → Ref Frames → Settings → Advanced → Generate)
4. **Settings are always visible** — no collapsed chips row; ratio/duration/model shown as labeled rows
5. **Generate button pinned to bottom** of left panel with credit cost
6. **Existing features preserved**: polling, webhooks, retry, refine, lightbox, refinement chat, credit handling, concurrency limits, queue system — all unchanged, only layout wrapper changes

## Scope of Changes

### Files to Modify
- `src/components/ai-videos/AiVideoStudio.tsx` — Main layout wrapper (horizontal flex instead of vertical)
- `src/components/ai-videos/VideoGeneratorForm.tsx` — Restructure from bottom bar to vertical left panel
- `src/components/ai-videos/VideoHistoryList.tsx` — Grid changes (3 cols default instead of 4)
- `src/components/ai-videos/VideoCard.tsx` — Minor sizing adjustments if needed

### Files Likely Unchanged
- `src/app/dashboard/ai-videos/page.tsx` — Server component, just passes data
- `src/components/ai-videos/VideoLightbox.tsx` — Modal, independent of page layout
- `src/components/ai-videos/VideoRefinementChat.tsx` — Overlay, independent of page layout
- `src/components/ai-videos/utils.ts` — Utilities
- All API routes, lib files, types — no logic changes

### Features That Must Still Work
- Video generation (submit, poll, webhook)
- Retry from history (focusPrompt on form)
- Refinement chat (overlay/lightbox)
- Credit display and deduction
- Concurrency/rate limits
- Queue position display
- Delete/cancel videos
- Lightbox with navigation
- Processing shimmer + elapsed timer
- Failed state with error categorization

## Open Questions

None — design is fully specified in Figma. Implementation is a layout restructure only.
