---
title: "feat: Carousel Editor Image Pan & Zoom"
type: feat
status: active
date: 2026-03-05
---

# feat: Carousel Editor Image Pan & Zoom

## Overview

Add interactive pan & zoom for the `base_image` layer in the carousel editor. Users can reposition and scale the input photo within its template-defined frame using drag (pan) and transformer handles (zoom). Crop overrides are persisted via `layer_overrides` and respected by the VPS ComfyUI render.

## Problem Statement

Currently, the `base_image` layer returns `null` in `KonvaCanvas.tsx` — users cannot adjust how their photo is cropped within the template frame. The only option is to upload a different image. This is a common frustration: the auto-crop ("fill" mode) often cuts off key subjects.

## Proposed Solution

### Data Model

Reuse existing `SlideLayerOverride` fields with **image-specific semantics** for the `base_image` layer:

- `x`, `y` — image top-left corner position relative to the frame origin. Negative values mean the image extends beyond the frame edge (zoomed in). Default: `0, 0` (aligned to frame).
- `width`, `height` — displayed image dimensions in canvas px. When larger than the frame, the image is zoomed in. Default: frame dimensions (fill, no zoom).

No new fields needed. The existing `x/y/width/height` already work — for text layers they mean "text box position/size", for `base_image` they mean "image position/size within the clip region". The VPS `applyOverride()` function reads the same properties.

### Konva Canvas (Client Preview)

Replace `return null` for `def.type === 'image' && def.imageSource === 'input'` with:

1. A `<Group>` with `clipX/clipY/clipWidth/clipHeight` set to the template frame bounds (from `def.defaultPosition` and `def.defaultSize`). This clips the image to the frame.
2. Inside the group: a draggable `<KonvaImage>` loaded from `slideContent.image_url` (or `slide.image_url`), positioned at the overridden `x/y` and scaled to the overridden `width/height`.
3. The `KonvaImage` is registered with `registerRef` for transformer attachment.
4. Drag is constrained via `dragBoundFunc` so the image always covers the frame (no gaps).
5. Transformer is configured with `keepRatio: true` and `enabledAnchors: ['top-left', 'top-right', 'bottom-left', 'bottom-right']` (corner handles only — edge handles would allow non-uniform scaling).
6. `boundBoxFunc` enforces minimum size = frame dimensions (can't zoom out past fill).
7. Maximum zoom capped at 3x frame dimensions.

**For circle templates** (`circle_shape_2`, `circle_shape_3`): Use rectangular clip matching the template frame rect. The circular mask is a VPS-only visual effect — the Konva preview shows a rectangular crop region. This is a pragmatic WYSIWYG trade-off (full circular clipping in Konva is possible via `clipFunc` but adds complexity for 2 out of 14 templates — defer to v2).

### VPS Workflow Builder

Add `applyOverride()` calls for the `base_image` layer in three workflow builder functions:

#### Full-bleed templates (`buildImageBasedWorkflow`, `buildImageWithGradientWorkflow`)

Currently the user image loads at exactly `frame.width x frame.height` with `resize_mode: "fill"`. To support pan/zoom:

1. Read overrides: `crop_w = applyOverride(overrides, 'base_image', 'width', frame.width)`, same for `height`, `x`, `y`.
2. If overrides exist (image is larger than frame), load the image at the overridden `width x height` via `HTTPImageLoader` with `resize_mode: "fill"`.
3. Use `FigmaTemplateProcessor` to composite the larger image onto the canvas at `(x, y)` — where x/y are negative (image extends beyond frame edge).

**Negative coordinate limitation**: `FigmaTemplateProcessor` doesn't support negative x/y (documented at lines 1700-1710). Two options:
- **Option A**: Use `ImageCompositeWithOffset` instead (used in circular mask workflow, supports negative coords). Swap the compositor node for the base image only.
- **Option B**: Pre-pad the image: load at `width x height`, then pad with transparent pixels so the visible region aligns at x=0,y=0. Complex, fragile.

**Recommended: Option A** — swap `FigmaTemplateProcessor` for `ImageCompositeWithOffset` for the base image compositor when overrides exist. The rest of the workflow (gradients, text, logos) continues using `FigmaTemplateProcessor` as before.

#### Circular mask templates (`buildCircularMaskWorkflow`)

Currently loads image at `circle_mask.dimensions` and composites at `circle_mask.position`. To support pan/zoom:

1. Read overrides for `base_image` (x, y, width, height).
2. Load image at overridden `width x height` (larger than circle for zoom).
3. Composite at `circle_mask.position.x + override_x, circle_mask.position.y + override_y` — the override offsets are relative to the circle frame origin.
4. `ImageCompositeWithOffset` already supports this — just adjust the `x` and `y` inputs.

### State Management

- **Image upload clears crop**: When `handleFieldChange` processes `key === 'image_url'`, also clear `layer_overrides.base_image` (reset crop to default for the new image).
- **Text-free BG includes crop overrides**: `fetchTextFreeBg` body includes `layer_overrides` so the `omit_text` render reflects the current crop.
- **Text-free BG NOT re-fetched on every crop change**: Crop changes update the Konva preview instantly (client-side). The text-free BG is only re-fetched when the user explicitly clicks "Edit Slide" or on initial load. This avoids VPS calls on every drag gesture.
- **Reset slide clears crop**: `handleResetSlide` already restores `initialCopy.slides[i]` which has no `base_image` overrides (or the original DB values).

### UX Details

- **Chrome**: `renderLayerChrome` shows the layer outline and "base_image" label. For full-bleed templates, the outline wraps the frame (full canvas edge) — visible only when hovered/selected.
- **Cursor**: `grab` on hover, `grabbing` during drag (instead of `move` used for text/shapes).
- **No numeric input in Properties Panel** for v1. Users adjust visually.
- **No separate "Reset Crop" button** for v1. "Reset Slide" covers this.

## Acceptance Criteria

### Phase 1: Konva Preview (client-side only)

- [x] `base_image` layers render as interactive `KonvaImage` nodes in `KonvaCanvas.tsx`
- [x] Image is clipped to the template frame bounds (no overflow visible)
- [x] User can drag the image to pan within the frame
- [x] User can use corner transformer handles to zoom (scale uniformly)
- [x] Aspect ratio is always locked during zoom
- [x] Minimum zoom enforced: image always fully covers the frame
- [x] Maximum zoom capped at 3x frame dimensions
- [x] Drag is constrained so image always covers the frame (no gaps)
- [x] Pan/zoom overrides are stored in `layer_overrides.base_image` via `onLayerChange`
- [x] Works for all 14 templates with `base_image` layer (full-bleed and circle shapes)
- [x] Cursor shows `grab`/`grabbing` for image layer (distinct from `move` for text/shapes)
- [x] Thumbnail updates in SlideStrip when image is panned/zoomed (existing `onThumbnailUpdate`)

### Phase 2: State Management

- [x] Uploading a new `image_url` clears `layer_overrides.base_image` (crop reset)
- [x] `fetchTextFreeBg` includes `layer_overrides` in the `omit_text` render body
- [x] Reset slide restores default crop
- [x] Save overrides persists `base_image` overrides to DB

### Phase 3: VPS Workflow Builder

- [x] `buildImageBasedWorkflow` reads `layer_overrides.base_image` for x, y, width, height
- [x] `buildImageWithGradientWorkflow` reads `layer_overrides.base_image` for x, y, width, height
- [x] `buildCircularMaskWorkflow` reads `layer_overrides.base_image` for x, y, width, height
- [x] Uses `ImageCompositeWithOffset` for base image when overrides have negative x/y
- [ ] Final rendered image matches the Konva preview crop
- [x] `omit_text` renders also respect base_image overrides

### Phase 4: Verify & Polish

- [ ] Test all 14 `base_image` templates with pan/zoom overrides
- [ ] Test round-trip: adjust crop → save → reload page → crop is restored
- [ ] Test: upload new image → crop resets → adjust new crop → re-render matches
- [x] No TypeScript errors, build passes

## Technical Considerations

### ComfyUI Node Capabilities

| Node | Supports negative x/y? | Used for |
|---|---|---|
| `FigmaTemplateProcessor` | No (documented limitation) | Text, logos, overlays |
| `ImageCompositeWithOffset` | Yes (used in weather overlay at negative coords) | Circle mask compositing |
| `HTTPImageLoader` | N/A (loads image, no positioning) | All image loading |

**Strategy**: Use `ImageCompositeWithOffset` for base image when crop overrides result in negative x/y. When no overrides, keep existing `FigmaTemplateProcessor` path (zero-risk for default renders).

### Performance

- Konva `useImage` hook loads the input image — same image already loaded for the background in baked mode. No additional network request.
- `dragBoundFunc` runs synchronously during drag — must be fast (simple math, no DOM/async).
- `toDataURL` for thumbnails already debounced at 300ms — works for crop changes too.

### Files to Modify

| File | Change |
|---|---|
| `src/components/carousel-editor/KonvaCanvas.tsx` | Replace `return null` for image layers with clipped draggable `KonvaImage` |
| `src/components/carousel-editor/CarouselEditor.tsx` | Clear crop on image upload, include `layer_overrides` in text-free BG fetch |
| `worker/deploy/vps-comfyui/carousel_workflow_builder.js` | Add `applyOverride` for `base_image` in 3 workflow functions |
| `src/lib/carousel/template-layers.ts` | No changes (existing defs already have correct `base_image` positions/sizes) |
| `src/types/database.ts` | No changes (existing `SlideLayerOverride` fields sufficient) |
| `src/app/api/carousel/[runId]/render-slide/route.ts` | No changes (already forwards `layer_overrides` to VPS) |
| `src/app/api/carousel/[runId]/save-overrides/route.ts` | No changes (already merges `layer_overrides`) |

## Dependencies & Risks

- **VPS deployment required**: Workflow builder changes need `pkill -f uvicorn && cd /opt/a47-vps && nohup uvicorn ...` on VPS after SCP.
- **`FigmaTemplateProcessor` negative coord limitation**: Mitigated by using `ImageCompositeWithOffset` which is already proven in the circular mask workflow.
- **14 template variations**: Each has slightly different workflow builder paths. Must test all, but the `applyOverride` pattern is consistent.
- **Circle templates rectangular clip vs circular**: v1 uses rectangular clip in Konva. Users see a rectangle but the render produces a circle — minor WYSIWYG gap, acceptable for v1.

## References

- Brainstorm: `docs/brainstorms/2026-03-05-carousel-image-pan-zoom-brainstorm.md`
- Existing layer interaction: `src/components/carousel-editor/KonvaCanvas.tsx:448-450` (current `return null`)
- VPS workflow builder: `worker/deploy/vps-comfyui/carousel_workflow_builder.js`
- `ImageCompositeWithOffset` usage: workflow builder lines 2920-2935 (circle mask), 3119-3130 (weather overlay with negative coords)
- `FigmaTemplateProcessor` negative coord limitation: workflow builder lines 1700-1710
- Learning: `docs/solutions/integration-issues/carousel-render-slide-wrong-vps-endpoint.md` (field alignment is exact match, no schema validation)
