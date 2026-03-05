---
title: "Carousel Editor Performance: Pre-load & Auto-scale Text"
type: perf
status: active
date: 2026-03-05
---

# Carousel Editor Performance: Pre-load & Auto-scale Text

## What We're Building

Two improvements to the carousel visual editor:

### 1. Eliminate Duplicate Text on Drag (Pre-load Text-Free Backgrounds)

**Problem**: When a user drags a text layer on the canvas, they see **two copies** of the text — the baked text burned into the ComfyUI background image, plus the Konva text layer that becomes visible. This happens because the text-free background (which hides the baked text) is only fetched on-demand, creating a 5-15 second delay.

**Solution**: Pre-fetch text-free backgrounds as soon as the editor page loads. Fetch the current slide immediately, then pre-fetch remaining slides in the background. When the user interacts with any text layer, the text-free BG is already cached and swaps in instantly.

### 2. Auto-Scale Text to Fit Container (Shrink & Grow)

**Problem**: Font sizes are hard-coded per template layer definition (e.g., headline = 75px). Text doesn't adapt to its container — short text stays small in a large box, long text overflows and gets clipped silently.

**Solution**: Implement "fit to box" auto-scaling. Konva Text nodes measure their content against the container bounds and adjust `fontSize` to fill the available space. Both shrink (long text) and grow (short text) behavior, within min/max font size bounds.

## Why This Approach

### Pre-load Strategy: Current slide first, then background
- **Instant UX for visible slide**: The slide the user sees first gets its text-free BG immediately
- **No wasted VPS resources**: Other slides pre-fetch quietly without blocking the UI
- **Cache for revisits**: Once fetched, switching between slides is instant
- Alternative (all-at-once) would hammer the VPS with 5-10 simultaneous render requests

### Auto-scale Strategy: Fit-to-box with min/max bounds
- **Matches user expectation**: Text should visually fill its designated area
- **Both directions**: Short headlines grow to fill space (looks more designed), long text shrinks to fit
- **Bounds prevent extremes**: Min fontSize (~16px) prevents unreadable text, max fontSize (~120px) prevents comically large text
- Alternative (manual slider) adds UI complexity and requires user effort on every field

## Key Decisions

| Decision | Choice | Reasoning |
|----------|--------|-----------|
| Pre-load timing | On editor mount, current slide first | Eliminates delay for the first interaction |
| Pre-load scope | Current slide → then remaining slides in background | Balance between speed and VPS load |
| Text scaling direction | Shrink AND grow | Short text fills space, long text fits — both improve visual quality |
| Font size bounds | Min ~16px, max ~120px (configurable per layer) | Prevents unreadable or absurdly large text |
| Auto-scale trigger | On text content change + on mount | Recalculates when user types or when canvas first renders |
| Auto-scale method | Binary search on fontSize via Konva text measurement | Fast (6-7 iterations max), uses Konva's built-in text metrics |
| Template overridability | Layer defs can set `minFontSize`, `maxFontSize` | Different layers have different scaling needs (headline vs body) |

## Resolved Questions

1. **Q: Does text-free BG only apply to templates with images?**
   A: It applies to ALL templates in live text mode. The text-free BG is the slide rendered WITHOUT text layers, so the Konva text can overlay cleanly. Image-based templates just have a more visible baked text to hide.

2. **Q: Should the user be able to override auto-scale manually?**
   A: Not in this iteration. Auto-scale should just work. If we find edge cases where users need manual control, we can add a fontSize override later.

## Open Questions

(none — all clarified during brainstorm)
