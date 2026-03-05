---
title: Live Client-Side Text Rendering for Carousel Editor
type: feat
status: active
date: 2026-03-04
related: docs/brainstorms/2026-03-04-canvas-layer-visibility-brainstorm.md
---

# Live Client-Side Text Rendering for Carousel Editor

## Problem

Text is baked into the ComfyUI-rendered background PNG. When users drag/resize text layer boxes on the Konva canvas, the visible text doesn't move — only the invisible hit-detection box moves. This makes positional editing impossible to preview.

## What We're Building

**Text-free background rendering + Konva client-side text** — a split-rendering approach:

1. **ComfyUI renders background only** — image + overlays + logo + shapes, but NO text layers
2. **Konva renders text client-side** — with visible fill (actual font, color, size), positioned using `resolveLayer()` coordinates
3. **Dragging/resizing moves the Konva text** — instant visual feedback, no VPS round-trip
4. **Final export uses VPS** — "Re-render Slide" passes `layer_overrides` to ComfyUI, which renders text at updated positions for pixel-perfect output

### Rendering Flow

```
Current:  ComfyUI → full image (text baked in) → Konva shows image + invisible text hit areas
Proposed: ComfyUI → text-free background → Konva shows background + visible text layers (live)
```

### When Text-Free Background Is Generated

- **On editor open**: When user opens the visual editor, fire a background request to VPS for a text-free render of the current slide
- **Progressive**: Show the existing baked image immediately (current behavior), then swap to text-free background + Konva text once the text-free render is ready
- **Cached**: Store text-free URLs in state so switching between slides doesn't re-request already-rendered backgrounds

### Final Render (Re-render Slide)

- VPS re-render with `layer_overrides` — pass updated x/y/width/height positions to ComfyUI
- Requires adding `applyOverride()` support to `carousel_workflow_builder.js` on the VPS
- Pixel-perfect output using server-side fonts

## Why This Approach

- **Instant feedback** — text moves with the drag handle, no waiting for VPS
- **Accurate final output** — ComfyUI still handles final rendering with proper fonts
- **Progressive UX** — editor is usable immediately, text-free BG loads in background
- **Minimal client changes** — Konva already has Text nodes, just need to change `fill` from `"transparent"` to the actual color

### Rejected Alternatives

- **Dual-layer (keep baked + add visible text)**: Text appears doubled, visually messy
- **Re-render on every drag**: 5-15 second delay per interaction, unusable
- **Client-side Konva export for final**: Font rendering differences between browser and ComfyUI

## Key Decisions

1. **Text-free background from ComfyUI** — add `omit_text: true` flag to workflow builder
2. **On editor open** — request text-free BG in background, show existing image until ready
3. **Konva text with visible fill** — use `def.defaultColor` instead of `"transparent"`
4. **VPS re-render for final output** — add `applyOverride()` to `carousel_workflow_builder.js`
5. **Progressive swap** — show baked image first, swap to text-free + Konva text when ready

## Scope

### VPS Changes (carousel_workflow_builder.js)
- Add `omit_text` flag to `buildWorkflow()` — skip all `FigmaTextWrapper` + text `FigmaTemplateProcessor` nodes
- Add `applyOverride(layer_overrides)` — modify text layer x/y/width/height in workflow based on overrides

### VPS Endpoint Changes (comfyui_carousel_endpoint.py)
- Accept `omit_text` boolean in request body
- Accept `layer_overrides` dict in request body, pass to workflow builder

### Next.js API Changes
- New endpoint or flag: render-slide with `omit_text=true` for text-free background
- Pass `layer_overrides` to VPS when re-rendering final output

### Client Changes (KonvaCanvas.tsx)
- Track `textFreeImageUrl` state — null until text-free BG loads
- When text-free BG is available: show it as background, render Konva Text with visible fill
- When text-free BG is loading: show existing baked image + transparent text (current behavior)
- Use `def.defaultColor` for text fill when in live-text mode

### Font Considerations
- Client-side fonts (loaded via CSS `@font-face`) must match VPS fonts
- Key fonts: Inter, Saira SemiCondensed, Montserrat
- Minor rendering differences acceptable for preview — final render is pixel-perfect via VPS

## Resolved Questions

1. **Font loading**: Preload key fonts (Inter, Saira SemiCondensed, Montserrat) on the editor page via `@font-face` or Google Fonts imports for accurate text preview.
2. **Multi-slide caching**: Current slide only — request text-free background for active slide only. Show baked image for other slides until user switches to them.
