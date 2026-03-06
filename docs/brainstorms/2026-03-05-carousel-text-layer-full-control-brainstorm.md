# Carousel Text Layer Full Control

**Date:** 2026-03-05
**Status:** Brainstorm

## What We're Building

Full control over **all** visible text and design elements in the carousel editor:

1. **Move any text element** — headline, credit, and static banner elements like "BREAKING NEWS"
2. **Delete a text box** — hide/remove any text layer from a slide
3. **Add a new text box** — insert additional text layers onto a slide

## Current State

### What works
- Text layers (`text_box`, `credit`) are rendered as draggable Konva `<Text>` nodes
- `handleDragEnd` and `handleTransformEnd` fire `onLayerChange()` which persists to `layer_overrides`
- VPS `addTextLayer()` reads `layer_overrides` for x/y/width/fontSize via `applyOverride()`
- Full round-trip: Konva → state → DB → VPS works for text position overrides

### What's broken
- **Headline can't be dragged** — user reports clicking/dragging does nothing. Needs debugging (likely a z-index or event propagation issue with the text-free BG image covering the hit area)

### What's missing
- **Static design layers** (e.g., `banner_frame` = "BREAKING NEWS" red banner) are Figma image assets composited at hardcoded positions by VPS. Not exposed as editable layers in the client.
- **No delete layer** — can't hide/remove a text box
- **No add layer** — can't insert new text boxes

## Architecture: Static vs Editable Layers

### Static Layers (Figma assets, baked by VPS)
These are image files exported from Figma, composited at fixed positions:
- `rectangle` — dark overlay
- `logo` — A47 logo image (positioned via `logo_url`)
- `banner_frame` — "BREAKING NEWS" red banner image
- `gradient_overlay` — gradient image (news_carousel templates)

### Editable Layers (text, registered in `template-layers.ts`)
These have Konva interactive nodes and VPS `addTextLayer()` support:
- `text_box` (headline) — contentKey: `headline`
- `credit` — contentKey: `credit`
- `subtitle` — contentKey: `subtitle` (some templates)
- `banner` — contentKey: `banner` (weather template)

## Key Decisions

### 1. Banner frame as movable layer
The `banner_frame` is currently a Figma PNG composited by `FigmaTemplateProcessor`. To make it movable:
- Add it to `template-layers.ts` as `type: 'shape'` or new type `'static_image'`
- In KonvaCanvas, render it as a hit area (like `base_image` in live text mode) since the actual image is in the text-free BG
- VPS workflow builder already has `banner_frame.position` — just needs to read from `layer_overrides` via `applyOverride()`

### 2. Fixing headline drag (Bug)
The headline `<Text>` node has `draggable={true}` but may be blocked by:
- The text-free background `<Image>` in the background layer intercepting mouse events
- Or the `base_image` hit rect (transparent `<Rect>`) on the interactive layer being on top

### 3. Delete text layer
Options:
- **A) Opacity override = 0** — set `layer_overrides[layerName].opacity = 0`. VPS skips layer when opacity is 0. Simple, reversible.
- **B) Hidden flag** — add `hidden?: boolean` to `SlideLayerOverride`. VPS checks flag, skips rendering.
- **C) Remove content** — set content to empty string. VPS already skips layers with no text (`if (!text) return lastNode`).

### 4. Add text layer
Options:
- **A) Custom layers in `layer_overrides`** — allow `layer_overrides` to contain new layer definitions (not just overrides of existing layers). Requires VPS to handle dynamic text nodes.
- **B) Template variants** — pre-define templates with optional extra text boxes. Simpler but less flexible.

## Affected Files

### Client
- `src/lib/carousel/template-layers.ts` — add `banner_frame` as editable layer
- `src/components/carousel-editor/KonvaCanvas.tsx` — debug drag, render banner_frame
- `src/components/carousel-editor/PropertiesPanel.tsx` — delete/add layer UI
- `src/types/database.ts` — extend `SlideLayerOverride` if needed

### VPS
- `worker/deploy/vps-comfyui/carousel_workflow_builder.js` — read `banner_frame` overrides, handle hidden layers

### API
- `src/app/api/carousel/[runId]/render-slide/route.ts` — no changes needed (already passes `layer_overrides`)

## Resolved Questions

1. **New text box style** → Preset style (copies template's headline font/color/weight). Keep it simple.
2. **Delete undo** → Yes, with undo button. Layer is hidden via `opacity: 0` override, not truly removed. Undo restores opacity.
3. **Logo movable** → Yes, make it draggable like other layers.

## Approach Summary

### Priority order
1. **Fix headline drag bug** — debug why existing draggable text can't be moved (likely z-index/event issue)
2. **Make banner_frame movable** — expose as editable layer, read overrides in VPS
3. **Make logo movable** — same pattern as banner_frame
4. **Delete layer** — opacity: 0 override + undo button in properties panel
5. **Add text box** — preset style, new layer entry in layer_overrides with generated name
