# Brainstorm: Carousel Visual Editor (Canva/Figma-style)

**Date:** 2026-03-04
**Status:** Complete

---

## What We're Building

A full-page visual editor that replaces the current per-slide edit modal. Users can scroll through slides, select any slide to edit, drag/resize text and images on a live canvas preview, generate new AI images, and re-render — all in one cohesive editing experience.

---

## How The Pipeline Currently Works

### The Rendering Chain

```
Template definition (carousel_workflow_builder.js)
  → Hardcoded layer positions (absolute px on 1080x1350 canvas)
    → ComfyUI workflow JSON
      → FigmaTextWrapper renders text as transparent PNG
      → FigmaTemplateProcessor composites layers via PIL
        → Final 1080x1350 PNG uploaded to Supabase
```

### Key Technical Facts

1. **Canvas size**: Always 1080 x 1350 pixels (Instagram portrait)
2. **Coordinate system**: Absolute pixel coordinates, origin top-left
3. **Layer compositing**: `FigmaTemplateProcessor` uses PIL's `Image.paste()` with `_safe_paste()` helper (handles negative coords and overflow)
4. **Text rendering**: `FigmaTextWrapper` renders text at origin (0,0) as transparent RGBA PNG, then `FigmaTemplateProcessor` places it at the layer's (x,y) position
5. **Image loading**: `HTTPImageLoader` fetches external URL, resizes with `fill` mode to `target_width x target_height`
6. **Positions are hardcoded per template**: No mechanism to pass position overrides from the client
7. **Unused DB columns exist**: `layout_config` and `layer_config` on `carousel_templates` table — never wired up

### Current Edit Flow

```
SlideEditModal (per-slide dialog)
  → User edits text fields + optional AI image
  → POST /api/carousel/{runId}/render-slide
    → VPS /api/comfyui/render-slide
      → node carousel_workflow_builder.js {template_id, inputs}
      → ComfyUI renders workflow (10-30 seconds)
      → Upload to Supabase
  → Update content_outputs.generated_image_urls[position]
```

**What inputs currently accepts:** `Record<string, string>` — text content keys (headline, subtitle, credit, banner) + optional image_url. **No position or size overrides.**

### ComfyUI's `FigmaTemplateProcessor` Already Supports:

- `image_x`, `image_y`: Negative coords allowed (range -4096 to 8192)
- `image_width`, `image_height`: 0 = natural size, otherwise resize
- `image_fit_mode`: "stretch" | "fit" | "fill_center"
- `image_opacity`: 0.0 to 1.0

### ComfyUI's `FigmaTextWrapper` Already Supports:

- `max_width`: Controls text wrapping width
- `text_align`: "left" | "center" | "right"
- `font_size`: 1-500px
- Position is returned as (x, y) outputs, consumed by the compositing step

### What The Workflow Builder Would Need

The `buildImageBasedWorkflow()` / `buildTextOnlyWorkflow()` functions hardcode positions from `TEMPLATES[template_id].layers`. To support overrides:

```javascript
// Current
image_x: template.layers.text_box.position.x,
image_y: template.layers.text_box.position.y,

// With overrides
image_x: overrides?.text_box?.x ?? template.layers.text_box.position.x,
image_y: overrides?.text_box?.y ?? template.layers.text_box.position.y,
```

---

## The Live Preview Challenge

**Core problem:** ComfyUI renders take 10-30 seconds. You can't have live drag-and-drop with a 10-second feedback loop.

**The solution is a two-layer approach:**

1. **Frontend canvas (instant):** A browser-based canvas that mimics the ComfyUI compositing with CSS/Canvas positioning. Users drag/resize here with instant feedback.
2. **Backend render (on save):** When the user hits "Re-render", the final positions are sent to ComfyUI for pixel-perfect output.

The frontend preview doesn't need to be pixel-perfect — it just needs to be close enough that users can make positioning decisions. The re-render produces the final high-quality output.

---

## Resolved Questions

1. **Editable layers → All layers.** Users can move/resize text boxes, background images, banner frames, gradient overlays, and logo. Every visible layer is draggable.
2. **Text resize → Change font size.** Dragging a text box handle scales the `font_size` proportionally (not text-box width/reflow). This maps directly to `FigmaTextWrapper`'s `font_size` parameter.
3. **Override scope → Per-slide.** Each slide stores its own position/size overrides independently. Editing slide 3 does not affect slide 1. Stored in `carousel_copy.slides[i].layer_overrides`.
4. **Canvas tech → Konva.js (React-Konva).** Proven drag/resize/snap library with React integration. Handles hit detection, transforms, and anchors out of the box.

## Open Questions

1. **End slides (fully static, no inputs):** Should end slides be editable at all? Likely read-only in the visual editor — show them in the slide strip for context but disable drag/resize since they have no dynamic layers.
2. **Canvas preview precision:** Font rendering will differ between browser (Konva text) and PIL (`FigmaTextWrapper`). Acceptable — the Konva preview is for positioning decisions, the ComfyUI re-render produces the final output. We should match font family and approximate size, but pixel-perfect match is not required.

---

## Why This Approach

### Two-Layer Preview Architecture

The key insight is that ComfyUI already supports all the position/size parameters we need (`image_x`, `image_y`, `image_width`, `image_height`, `font_size`, `text_align`). The gap is:
1. No way to pass overrides from the client (workflow builder hardcodes positions)
2. No visual way for users to set those positions (current UI is text fields only)

The two-layer approach solves both:
- **Konva canvas** gives instant visual feedback for drag/resize
- **ComfyUI re-render** produces the final pixel-perfect output using the same coordinates

### Coordinate Mapping

Both systems use the same coordinate space (absolute pixels on 1080x1350). The Konva canvas renders at a scaled-down size (e.g., 540x675 at 0.5x) and maps coordinates back to 1080x1350 for the backend. This is a simple multiply — no complex transform needed.

```
Konva position (scaled)  →  multiply by scale factor  →  ComfyUI position (1080x1350)
Example: drag to (270, 337) at 0.5x  →  (540, 675) sent to backend
```

### Data Flow

```
Konva Canvas (user drags layer)
  → Update local state with new {x, y, width, height, fontSize}
  → Show instant preview on canvas
  → User clicks "Re-render"
    → POST /api/carousel/{runId}/render-slide
      → body includes: { inputs, layer_overrides: { text_box: {x, y, fontSize}, image: {x, y, w, h}, ... } }
      → VPS applies overrides in carousel_workflow_builder.js
      → ComfyUI renders with exact positions
      → Upload final PNG to Supabase
```

---

## Key Decisions

### 1. Page Layout: Full-Page Editor

Replace the per-slide modal with a dedicated `/dashboard/carousel/[runId]/edit` page:

```
┌─────────────────────────────────────────────────┐
│  ← Back to Carousel    [Save All] [Export ZIP]   │
├────────┬────────────────────────────┬───────────┤
│ Slide  │                            │ Properties│
│ Strip  │    Konva Canvas            │ Panel     │
│        │    (selected slide)        │           │
│ [1]    │    ┌──────────────┐        │ Position  │
│ [2] ◄──│────│  drag layers │        │ x: 120    │
│ [3]    │    │  here        │        │ y: 340    │
│ [4]    │    └──────────────┘        │           │
│ [5]    │                            │ Size      │
│        │                            │ w: 840    │
│        │                            │ h: 200    │
│        │                            │           │
│        │                            │ Font      │
│        │                            │ size: 48  │
│        │                            │           │
│        │    [Generate AI Image]     │ [Re-render│
│        │    [prompt input...]       │  Slide]   │
├────────┴────────────────────────────┴───────────┤
│  Toolbar: Undo | Redo | Reset | Zoom            │
└─────────────────────────────────────────────────┘
```

- **Left**: Thumbnail slide strip (click to select, scroll to navigate)
- **Center**: Konva canvas showing the selected slide with draggable/resizable layers
- **Right**: Properties panel (numeric position/size inputs, font size, text content, AI image generation)
- **Bottom**: Toolbar with undo/redo, reset to template defaults, zoom controls

### 2. Layer Override Storage

Store overrides in the existing `carousel_copy` JSON column (no new DB columns needed):

```typescript
// carousel_copy.slides[i] gains a new optional field:
interface SlideLayerOverrides {
  [layerName: string]: {
    x?: number       // absolute px (1080x1350 space)
    y?: number
    width?: number
    height?: number
    fontSize?: number // text layers only
    opacity?: number  // 0-1
  }
}

// Example:
carousel_copy.slides[2].layer_overrides = {
  text_box: { x: 120, y: 400, fontSize: 52 },
  background_image: { x: -50, y: 0, width: 1180, height: 1350 },
  logo: { x: 900, y: 50, width: 120, height: 120 }
}
```

### 3. Backend Override Pipeline

Three changes needed on the VPS side:

1. **`/api/comfyui/render-slide`** (Python): Accept `layer_overrides` in request body, pass through to workflow builder
2. **`carousel_workflow_builder.js`**: Merge overrides with template defaults using `??` fallback
3. **No ComfyUI node changes needed** — `FigmaTemplateProcessor` and `FigmaTextWrapper` already accept all required parameters

### 4. Konva Canvas Layer Mapping

Each template defines layers in `carousel_workflow_builder.js`. The Konva canvas needs to know the layer structure to render draggable objects. We'll extract this from the existing template definitions:

```javascript
// Template layers → Konva shapes
{
  background_image: <Konva.Image />,     // draggable, resizable
  gradient_overlay: <Konva.Rect />,      // draggable, resizable (with gradient fill)
  banner_frame: <Konva.Rect />,          // draggable, resizable
  text_box: <Konva.Text />,              // draggable, font-size scales on resize
  subtitle: <Konva.Text />,              // same
  credit: <Konva.Text />,               // same
  logo: <Konva.Image />,                // draggable, resizable (aspect-ratio locked)
}
```

### 5. AI Image Generation Integration

Move the `SeedreamImageField` component into the right properties panel. When a new image is generated:
1. Image URL updates in the slide's `inputs.image_url`
2. Konva canvas immediately swaps the background image (instant preview)
3. User can reposition/resize the new image on canvas
4. "Re-render" sends both the new image URL and position overrides to ComfyUI

---

## Implementation Phases (High-Level)

**Phase 1: Editor page + slide navigation**
- New route `/dashboard/carousel/[runId]/edit`
- Slide strip with thumbnails
- Read-only canvas showing current rendered slide as `<img>`

**Phase 2: Konva canvas + drag/resize**
- Replace static `<img>` with Konva `<Stage>`
- Render layers from template definition
- Enable drag/resize with transform handles
- Properties panel with numeric inputs

**Phase 3: Backend override pipeline**
- Accept `layer_overrides` in render-slide API
- Update `carousel_workflow_builder.js` to merge overrides
- Store overrides in `carousel_copy.slides[i].layer_overrides`
- Re-render with overrides

**Phase 4: AI image + polish**
- Integrate SeedreamImageField into properties panel
- Undo/redo stack
- Zoom controls
- End-slide handling (read-only display)
- Reset to template defaults
