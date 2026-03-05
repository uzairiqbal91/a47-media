---
title: Carousel Editor — Image Pan & Zoom
type: feat
status: active
date: 2026-03-05
---

# Carousel Editor — Image Pan & Zoom

## What We're Building

Allow users to **pan and zoom** the input image (`base_image` layer) in the carousel editor canvas. The image stays within its template-defined frame — the user adjusts how the photo is cropped/positioned within that frame, like adjusting a photo crop.

**Interaction model**: Click the image area to select it, drag to reposition, use Konva transformer handles to scale (zoom in/out). Consistent with existing text/shape layer interactions.

**Full stack**: Both the Konva preview AND the VPS ComfyUI render will respect the user's crop/pan settings. What you see in the editor is what you get in the final render.

## Why This Approach

- **Pan & zoom within frame** is the safest approach — it can't break template layout (frame position is fixed by the template)
- **Drag + transformer handles** matches the existing interaction pattern for text and shape layers — no new UX paradigm to learn
- **Full stack** ensures no user confusion (preview matches render)

## Key Decisions

1. **Pan & zoom, not frame moving** — The image frame stays at its template-defined position. Only the image content moves/scales within it. This prevents users from accidentally breaking template layouts.

2. **Drag + handles interaction** — Reuse the same Konva transformer pattern used for text/shape layers. Consistent, familiar, already implemented.

3. **Full stack implementation** — Changes needed in:
   - `KonvaCanvas.tsx`: Render `base_image` as a draggable/scalable `KonvaImage` clipped to the template frame
   - `carousel_workflow_builder.js` (VPS): Read `layer_overrides['base_image']` for crop offset and scale
   - No changes needed to `SlideLayerOverride` type, `render-slide` route, or `save-overrides` route — they already support `x`, `y`, `width`, `height`

4. **Clipping approach** — The `KonvaImage` renders the full source image but is clipped to the template frame rect. User drags/scales the image behind the clip mask. This is how photo crop tools work.

## Architecture Notes

### Template Variations

Most templates use full-bleed images (0,0 at 1080x1350), but two have non-standard placements:
- `circle_shape_2`: position (247, -194), size 1086x1086
- `circle_shape_3`: position (375, 623), size 909x909

The implementation must handle both full-bleed and partial-frame image placements.

### Override Semantics

`layer_overrides['base_image']` stores the **image position/size relative to the canvas**, not relative to the frame. This is consistent with how text/shape overrides work. The VPS workflow builder interprets these as crop offsets.

### VPS Workflow Builder Gap

Currently `carousel_workflow_builder.js` has no `addImageLayer()` equivalent of `addTextLayer()`. The `base_image` is hardcoded as the base canvas with `resize_mode: "fill"`. Supporting overrides requires:
- Reading `applyOverride()` for `base_image` layer's x, y, width, height
- Loading the image at the overridden dimensions (larger than frame to allow panning)
- Compositing at the overridden position

## Resolved Questions

1. **Aspect ratio lock on zoom**: Yes — transformer locks aspect ratio. Standard for photo cropping.

2. **Minimum zoom enforced**: Yes — image must always fully cover the frame. No gaps allowed in the final render. The transformer's `boundBoxFunc` enforces this by calculating the minimum scale at which the image covers the frame dimensions.
