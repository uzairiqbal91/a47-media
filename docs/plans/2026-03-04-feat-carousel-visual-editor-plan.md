---
title: "feat: Carousel Visual Editor (Canva/Figma-style)"
type: feat
status: active
date: 2026-03-04
deepened: 2026-03-04
brainstorm: docs/brainstorms/2026-03-04-carousel-visual-editor-brainstorm.md
---

# Carousel Visual Editor (Canva/Figma-style)

## Enhancement Summary

**Deepened on:** 2026-03-04
**Research agents used:** Context7 (Konva.js docs), Best Practices (React-Konva editor patterns), Performance Oracle, Security Sentinel, Code Simplicity Reviewer, Architecture Strategist, Frontend Race Conditions Reviewer, Institutional Learnings (10 files)

### Key Improvements
1. **SSR safety**: Must use `next/dynamic({ ssr: false })` with `'use client'` wrapper for all Konva components
2. **Transform handling**: Reset scale after Konva transform — bake into width/height, don't leave scale on nodes
3. **Race condition protection**: 11 specific race conditions identified with solutions (stale image loads, render-during-edit, navigation guards)
4. **Scope reduction**: Cut snap guides, zoom, undo/redo, 3-panel→2-panel from v1 for ~35-45% LOC reduction
5. **Storage path safety**: `GraphicEdits/{runId}` bypass of DB trigger is critical — validated and documented
6. **VPS override delivery**: Use JSON blob inside existing `inputs` field, not CLI args (avoids shell injection risk)

### Storage & Risk Assessment
- **No new buckets needed** — uses existing `A47` bucket and `ai-generated-images`
- **One new path**: `A47/carousel-assets/` for static layer PNGs (one-time upload)
- **Critical invariant**: Re-renders MUST use `GraphicEdits/` path (not `Graphic/`) to avoid DB trigger collision
- **Highest risks**: Template layer drift (medium), concurrent JSONB writes (mitigated by SQL function)

---

## Overview

Replace the current per-slide `SlideEditModal` with a full-page visual editor at `/dashboard/carousel/[runId]/edit`. Users get a Canva-style experience: slide strip navigation, Konva.js canvas with drag/resize for all layers, properties panel with numeric inputs, inline AI image generation, and per-slide re-render — all in one cohesive page.

**Two-layer architecture**: Konva canvas for instant drag/resize preview, ComfyUI backend for final pixel-perfect renders (10-30s).

## Problem Statement

The current editing experience is a per-slide dialog (`SlideEditModal`) with text-only fields and a static preview. Users cannot:
- See all slides at once or quickly switch between them
- Visually position text, images, or overlays
- Resize layers or adjust font sizes interactively
- Preview how their changes will look before a 10-30 second re-render

This limits creative control and makes iteration slow and frustrating.

## Proposed Solution

A dedicated editor page with three panels (slide strip, Konva canvas, properties) that lets users drag/resize every visible layer with instant feedback. Position overrides are stored per-slide in `carousel_copy.slides[i].layer_overrides` and sent to ComfyUI on re-render.

---

## Technical Approach

### Architecture

```
┌─────────────────────────────────────────────────┐
│  ← Back to Carousel    [Save] [Re-render All]   │
├────────┬────────────────────────────┬───────────┤
│ Slide  │                            │ Properties│
│ Strip  │    Konva <Stage>           │ Panel     │
│        │    (1080x1350 scaled)      │           │
│ [1]    │                            │ Layer: ▼  │
│ [2]●   │    [draggable layers]      │ x: ___    │
│ [3]    │                            │ y: ___    │
│ [4]    │                            │ w: ___    │
│ [5]    │                            │ h: ___    │
│ [end]  │                            │ font: ___ │
│        │                            │           │
│        │                            │ Text: ___ │
│        │                            │           │
│        │                            │ [AI Image]│
│        │                            │ [Re-render│
│        │                            │  Slide]   │
├────────┴────────────────────────────┴───────────┤
│  Zoom: [−][100%][+]  |  Undo | Redo | Reset     │
└─────────────────────────────────────────────────┘
```

- **Desktop-only** (min-width ~1200px). Tablet/mobile shows a message to use desktop.
- **Canvas**: Konva `<Stage>` at `1080x1350` logical pixels, scaled to fit the center panel.
- **Scale factor**: `canvasWidth / 1080`, recalculated on viewport resize.
- **Properties panel** always shows coordinates in **1080x1350 space** (the real render coordinates).

### Research Insights: Konva.js / React-Konva

**SSR Safety (CRITICAL):**
- Konva uses `window`/`canvas` APIs — crashes in SSR
- Must wrap in `'use client'` component AND use `next/dynamic({ ssr: false })`
- Use `use-image` hook from `react-konva-utils` for image loading with `crossOrigin: 'anonymous'`

**Transform Handling (CRITICAL):**
```typescript
// After Transformer onTransformEnd, RESET scale and bake into width/height:
onTransformEnd={(e) => {
  const node = e.target
  const scaleX = node.scaleX()
  const scaleY = node.scaleY()
  node.scaleX(1)
  node.scaleY(1)
  updateLayer({
    x: node.x(),
    y: node.y(),
    width: Math.max(5, node.width() * scaleX),
    height: Math.max(5, node.height() * scaleY),
  })
}}
```
Without this, Konva accumulates scale transforms and coordinates drift.

**Performance:**
- Don't update React state during `onDragMove` — use Konva's native position. Only commit to React state on `onDragEnd`.
- Put static layers (background, gradients) on a separate `<Layer>` from interactive layers — Konva re-renders per Layer, not per Stage.
- Single `<Transformer>` attached to selected node only (don't create per-node Transformers).
- Wait for `document.fonts.ready` before rendering text layers — prevents FOUT/layout shift.

**Image Loading:**
- Use module-level cache with `use-image` hook (avoids re-fetching on re-render)
- Set `crossOrigin: 'anonymous'` on all Supabase-hosted images
- Handle loading/error states — show placeholder rect during load

**Overlapping Selection:**
- Use `Stage.getAllIntersections(pointerPosition)` on click to find all layers under cursor
- Cycle through them with repeated clicks, or use layer dropdown in properties panel

### Key Type Definitions

```typescript
// src/types/database.ts — extend CarouselSlideCopy
interface SlideLayerOverride {
  x?: number          // absolute px in 1080x1350 space
  y?: number
  width?: number
  height?: number
  fontSize?: number   // text layers only
  opacity?: number    // 0.0 - 1.0
}

interface CarouselSlideCopy {
  position: number
  template_id: string
  content: Record<string, string>
  word_counts: Record<string, number>
  image_url?: string
  layer_overrides?: Record<string, SlideLayerOverride>  // NEW
}
```

```typescript
// src/lib/carousel/template-layers.ts — client-side layer definitions
interface TemplateLayerDef {
  name: string                 // e.g. "text_box", "base_image", "gradient_overlay"
  type: 'text' | 'image' | 'shape'
  defaultPosition: { x: number; y: number }
  defaultSize: { width: number; height: number }
  defaultFontSize?: number     // text layers
  defaultFontFamily?: string   // text layers
  defaultTextAlign?: 'left' | 'center' | 'right'
  defaultOpacity?: number
  zIndex: number               // compositing order
  editable: boolean            // false for end-slide layers
  contentKey?: string          // maps to carousel_copy.slides[i].content[key]
  imageSource?: 'input' | 'static'  // 'input' = user image_url, 'static' = template asset
  staticAssetUrl?: string      // Supabase-hosted PNG for static layers (gradients, frames)
}

interface TemplateLayerMap {
  [templateId: string]: TemplateLayerDef[]
}
```

### Data Flow

```
1. User clicks "Edit Carousel" on history page
   → Router navigates to /dashboard/carousel/[runId]/edit

2. Page loads (server component fetches data):
   → content_outputs: carousel_copy, carousel_structure, generated_image_urls
   → template layer definitions (from TEMPLATE_LAYERS constant or API)
   → template text limits (existing /api/carousel/{runId}/template-limits)

3. Client hydrates:
   → For each slide, merge template default layers with any saved layer_overrides
   → Initialize Konva stage with layers for selected slide (slide 0)
   → Show rendered image as background reference

4. User drags/resizes layer:
   → Konva onDragEnd/onTransformEnd updates local state
   → Properties panel updates in sync
   → Slide thumbnail marked as "modified" (yellow dot)

5. User clicks "Save" (new endpoint):
   → PATCH /api/carousel/{runId}/save-overrides
   → Uses JSONB path update: jsonb_set(carousel_copy, '{slides,N,layer_overrides}', ...)
   → Prevents concurrent-write issues (only patches one slide's overrides)

6. User clicks "Re-render Slide":
   → POST /api/carousel/{runId}/render-slide
   → Body: { slidePosition, templateId, inputs, layer_overrides }
   → VPS merges overrides in carousel_workflow_builder.js
   → ComfyUI renders → uploads to Supabase (GraphicEdits/{runId}/)
   → Canvas keeps interactive layers; "Last rendered" thumbnail updates
   → Slide thumbnail updated with new rendered image

7. User clicks "Re-render All Modified":
   → Sequentially re-renders each modified slide (queue with progress indicator)
```

### Backend Override Pipeline

Three files need changes:

**a) `src/app/api/carousel/[runId]/render-slide/route.ts`** — Accept `layer_overrides`

```typescript
// Line ~54: Add layer_overrides to destructuring + Zod validation
import { z } from 'zod'

const SlideLayerOverrideSchema = z.object({
  x: z.number().min(-4096).max(8192).optional(),
  y: z.number().min(-4096).max(8192).optional(),
  width: z.number().min(1).max(8192).optional(),
  height: z.number().min(1).max(8192).optional(),
  fontSize: z.number().min(1).max(500).optional(),
  opacity: z.number().min(0).max(1).optional(),
})

const RenderSlideBodySchema = z.object({
  slidePosition: z.number().int().min(0),
  templateId: z.string().min(1),
  inputs: z.record(z.string()),
  layer_overrides: z.record(SlideLayerOverrideSchema).optional(),
})

const { slidePosition, templateId, inputs, layer_overrides } = RenderSlideBodySchema.parse(body)

// Line ~120: Pass layer_overrides to VPS
body: JSON.stringify({
  template_id: templateId,
  inputs: enrichedInputs,
  storage_config: storageConfig,
  layer_overrides: layer_overrides || null,  // NEW
}),
```

**b) VPS `main.py`** (`:8200`) — Pass through to workflow builder

> **Security Insight**: Do NOT pass `layer_overrides` as a separate CLI argument. Instead, include it inside the existing JSON blob that's already passed as a single argv to the workflow builder. This avoids shell injection risk and keeps the existing subprocess pattern.

```python
# In RenderSlideRequest model, add:
layer_overrides: dict | None = None

# In the subprocess call, include in existing JSON payload:
# DON'T do: cmd.extend(["--overrides", json.dumps(req.layer_overrides)])
# DO: Include layer_overrides in the main JSON arg that's already passed
payload = {
    "template_id": req.template_id,
    "inputs": req.inputs,
    "storage_config": req.storage_config,
    "layer_overrides": req.layer_overrides  # NEW — same JSON blob
}
cmd = ["node", "carousel_workflow_builder.js", json.dumps(payload)]
```

**c) VPS `carousel_workflow_builder.js`** — Merge overrides with defaults

```javascript
// Parse overrides from CLI args
const overridesArg = args.indexOf('--overrides')
const overrides = overridesArg >= 0 ? JSON.parse(args[overridesArg + 1]) : {}

// In each build*Workflow() function, merge per layer:
function applyOverride(template, layerName, prop, override) {
  return override?.[layerName]?.[prop] ?? template.layers[layerName]?.[prop]
}

// Example in buildImageBasedWorkflow():
image_x: applyOverride(template, 'base_image', 'x', overrides),
image_y: applyOverride(template, 'base_image', 'y', overrides),
image_width: applyOverride(template, 'base_image', 'width', overrides),
image_height: applyOverride(template, 'base_image', 'height', overrides),
font_size: applyOverride(template, 'text_box', 'fontSize', overrides),
```

### Template Layer Definitions — Client-Side Strategy

The 25 template definitions in `carousel_workflow_builder.js` contain all layer positions, sizes, and fonts. We need this data on the client for the Konva canvas.

**Approach: Client-side `TEMPLATE_LAYERS` constant** extracted from the workflow builder.

Why not the `layout_config`/`layer_config` DB columns:
- Those columns are unused and have no schema defined
- Populating them adds a migration + data backfill step
- The workflow builder is the source of truth — duplicating into DB creates two sources

Why not a VPS API endpoint:
- Adds a network dependency to page load
- VPS is a single machine with no redundancy

**Trade-off**: The `TEMPLATE_LAYERS` constant must be manually kept in sync with `carousel_workflow_builder.js`. This is acceptable because template definitions change rarely (last change was weeks ago), and a mismatch produces a visible preview-vs-render discrepancy that is immediately detectable.

```typescript
// src/lib/carousel/template-layers.ts
export const TEMPLATE_LAYERS: TemplateLayerMap = {
  'news_carousel_1': [
    {
      name: 'base_image',
      type: 'image',
      defaultPosition: { x: 0, y: 0 },
      defaultSize: { width: 1080, height: 1350 },
      zIndex: 0,
      editable: true,
      imageSource: 'input',
    },
    {
      name: 'gradient_overlay',
      type: 'shape',
      defaultPosition: { x: 0, y: 675 },
      defaultSize: { width: 1080, height: 675 },
      defaultOpacity: 0.7,
      zIndex: 1,
      editable: true,
      staticAssetUrl: 'https://cfsktcwxalknmohpuocg.supabase.co/storage/v1/object/public/A47/carousel-assets/gradient_overlay.png',
    },
    {
      name: 'text_box',
      type: 'text',
      defaultPosition: { x: 60, y: 900 },
      defaultSize: { width: 960, height: 300 },
      defaultFontSize: 48,
      defaultFontFamily: 'Inter',
      defaultTextAlign: 'left',
      zIndex: 3,
      editable: true,
      contentKey: 'headline',
    },
    // ... remaining layers
  ],
  // ... remaining 24 templates
}
```

### Static Layer Assets

Gradient overlays, banner frames, and other static design elements are currently local PNG files on the VPS (`/home/comfyui/ComfyUI/custom_nodes/...`). For the Konva canvas to render them:

1. Upload all static layer PNGs to Supabase Storage at `A47/carousel-assets/`
2. Reference the public URLs in `TEMPLATE_LAYERS[templateId][layerIdx].staticAssetUrl`
3. Konva loads them as `<Konva.Image>` elements

### Coordinate System & Scale Factor

```
Canvas logical size: 1080 x 1350 (always)
Available viewport: centerPanelWidth x centerPanelHeight
Scale factor: Math.min(centerPanelWidth / 1080, centerPanelHeight / 1350)

Konva Stage:
  width: 1080 * scaleFactor
  height: 1350 * scaleFactor
  scaleX: scaleFactor
  scaleY: scaleFactor

All Konva node positions are in 1080x1350 space.
No coordinate conversion needed — Konva handles the scaling.
```

On `window.resize`, recalculate `scaleFactor` and update the `<Stage>` dimensions.

### Concurrent-Write Safety

Replace the current read-modify-write pattern with JSONB path updates:

```typescript
// NEW: src/app/api/carousel/[runId]/save-overrides/route.ts
// Uses raw SQL via Supabase RPC to do atomic JSONB update

const { error } = await serviceClient.rpc('update_slide_overrides', {
  p_content_output_id: contentOutput.id,
  p_slide_index: slidePosition,
  p_layer_overrides: layerOverrides,
})
```

```sql
-- Supabase SQL function
CREATE OR REPLACE FUNCTION update_slide_overrides(
  p_content_output_id UUID,
  p_slide_index INT,
  p_layer_overrides JSONB
) RETURNS VOID AS $$
BEGIN
  UPDATE content_outputs
  SET carousel_copy = jsonb_set(
    carousel_copy,
    ARRAY['slides', p_slide_index::TEXT, 'layer_overrides'],
    p_layer_overrides,
    true  -- create_missing
  )
  WHERE id = p_content_output_id;
END;
$$ LANGUAGE plpgsql;
```

### Post-Render Canvas Behavior

After a successful re-render:
- **Keep interactive Konva layers** (user can continue adjusting)
- Update the slide thumbnail in the strip with the new rendered image
- Show a small "Last rendered" thumbnail in the bottom-right of the canvas
- Mark the slide as "in sync" (green dot on thumbnail)
- If the user makes further edits, mark as "modified" again (yellow dot)

### Navigation Guards

```typescript
// useBeforeUnload hook
useEffect(() => {
  const handler = (e: BeforeUnloadEvent) => {
    if (hasUnsavedChanges) {
      e.preventDefault()
      e.returnValue = ''
    }
  }
  window.addEventListener('beforeunload', handler)
  return () => window.removeEventListener('beforeunload', handler)
}, [hasUnsavedChanges])

// Next.js router guard (App Router)
// Use router.events or a custom hook that intercepts navigation
```

### Race Conditions to Handle

**P0 — Must fix before shipping:**

| Race Condition | Scenario | Solution |
|---|---|---|
| **Stale image load** | User switches slides while image is loading → old image renders on new slide | Guard with slide index: `if (currentSlideRef.current !== slideIndex) return` |
| **Render during edit** | User edits while render is in-flight → render result overwrites edits | Set `isRendering` flag. On render complete, check dirty flag before applying result. |
| **App Router navigation** | User navigates away during render → orphaned fetch, state update on unmounted component | AbortController per render call. Cancel on unmount and on slide switch. |
| **Save-on-switch failure** | Auto-save on slide switch fails silently → user loses overrides | Show toast on save failure. Keep "modified" dot. Don't switch slide until save confirms. |

**P1 — Should fix:**

| Race Condition | Scenario | Solution |
|---|---|---|
| **Stale closures in callbacks** | Drag handler captures stale state | Use refs for values needed in Konva callbacks: `const stateRef = useRef(state)` |
| **Drag vs property panel** | User types in property panel while dragging → conflicting updates | Disable property panel inputs during drag (Konva `onDragStart`/`onDragEnd`) |
| **Multiple concurrent renders** | User clicks "Re-render" rapidly → multiple renders queue up | Disable button during render. AbortController cancels previous render on new click. |

### Storage Architecture

```
Supabase Storage (A47 bucket):
├── Graphic/{runId}/              ← Initial n8n render (triggers on_graphic_image_upload)
│   ├── slide-0.png
│   ├── slide-1.png
│   └── ...
├── GraphicEdits/{runId}/         ← Per-slide re-renders (NO trigger — atomic URL update)
│   ├── template_1709567890.png
│   └── ...
└── carousel-assets/              ← Static layer assets (NEW — one-time upload)
    ├── gradient_overlay.png
    ├── banner_frame_1.png
    └── ...

Supabase Storage (ai-generated-images bucket):
└── gen_{userId}_{timestamp}.jpg  ← Seedream AI images (existing, unchanged)
```

**Critical rule**: Re-renders MUST use `GraphicEdits/` path. The `Graphic/` path triggers `on_graphic_image_upload` which re-aggregates ALL URLs and would overwrite positional updates.

---

## Implementation Phases

### Phase 1: Editor Page Shell + Slide Navigation
**Scope**: Get the page structure working with static images, no Konva yet.

**Files to create:**
- `src/app/dashboard/carousel/[runId]/edit/page.tsx` — Server component (data fetching)
- `src/components/carousel-editor/CarouselEditor.tsx` — Main client component (3-panel layout)
- `src/components/carousel-editor/SlideStrip.tsx` — Left panel thumbnail strip
- `src/components/carousel-editor/EditorCanvas.tsx` — Center panel (static `<img>` in Phase 1)
- `src/components/carousel-editor/PropertiesPanel.tsx` — Right panel (text editing only in Phase 1)
- `src/components/carousel-editor/EditorToolbar.tsx` — Bottom toolbar

**Files to modify:**
- `src/components/history/FinalContentDisplay.tsx` — Change "Edit Slide X" button to "Edit Carousel" link pointing to `/dashboard/carousel/{runId}/edit`

**Data loading** (server component):
```typescript
// Fetch content_outputs, carousel_structure, carousel_copy, generated_image_urls
// Fetch template limits via existing template-limits API
// Pass all as props to CarouselEditor
```

**Acceptance Criteria:**
- [ ] Page loads at `/dashboard/carousel/[runId]/edit` with 3-panel layout
- [ ] Slide strip shows all slide thumbnails; clicking a thumbnail selects that slide
- [ ] Center panel shows the rendered image for the selected slide
- [ ] Properties panel shows text fields for the selected slide (same as SlideEditModal)
- [ ] End slides show as read-only in the strip (no edit UI)
- [ ] "Back to Carousel" navigates to `/dashboard/history/{runId}`
- [ ] Ownership check: non-owners get 404

### Phase 2: Konva Canvas + Drag/Resize
**Scope**: Replace static image with interactive Konva canvas. Add layer selection, drag, resize.

**New dependency:** `npm install react-konva konva`

**Files to create:**
- `src/lib/carousel/template-layers.ts` — `TEMPLATE_LAYERS` constant with all 25 template layer definitions
- `src/components/carousel-editor/KonvaCanvas.tsx` — Konva `<Stage>` with layer rendering
- `src/components/carousel-editor/KonvaLayer.tsx` — Individual draggable/resizable layer (Text, Image, or Rect)
- `src/components/carousel-editor/useEditorState.ts` — Custom hook managing editor state (selected slide, selected layer, overrides, dirty tracking)

**Files to modify:**
- `src/components/carousel-editor/EditorCanvas.tsx` — Swap `<img>` for `<KonvaCanvas>`
- `src/components/carousel-editor/PropertiesPanel.tsx` — Add numeric position/size inputs, bind to selected layer
- `src/types/database.ts` — Add `layer_overrides` to `CarouselSlideCopy`, add `SlideLayerOverride` type

**Key behaviors:**
- Click a layer on canvas → selected in properties panel
- Drag a layer → local state updates, properties panel syncs
- Resize text layer → `fontSize` scales proportionally
- Resize image/shape layer → `width`/`height` change
- Properties panel numeric input → canvas updates
- Slide thumbnail gets yellow "modified" dot when layers move from defaults

**Layer rendering strategy:**
- `type: 'image'` with `imageSource: 'input'` → Load from `carousel_copy.slides[i].content.image_url` or `generated_image_urls[i]`
- `type: 'image'` with `imageSource: 'static'` → Load from `staticAssetUrl`
- `type: 'text'` → Konva `<Text>` with font, size, color from template def
- `type: 'shape'` → Konva `<Rect>` or `<Image>` (for gradient PNGs)

**Overlapping layers:**
- Click cycles through overlapping layers (click again to select next layer behind)
- Or: layer dropdown in properties panel to select by name

**Boundary constraints:**
- Snap guides at canvas center (540, 675) with 5px snap threshold
- Layers CAN be dragged outside canvas bounds (ComfyUI supports negative coords)
- Visual dashed border shows canvas boundary

**Acceptance Criteria:**
- [ ] Konva canvas renders all template layers for a slide at correct positions
- [ ] Layers are draggable with instant position update
- [ ] Text layers resize by scaling font size
- [ ] Image/shape layers resize by changing width/height
- [ ] Properties panel shows/edits x, y, width, height, fontSize for selected layer
- [ ] Snap guides appear at canvas center lines
- [ ] Scale factor adjusts on viewport resize
- [ ] End slide layers render but are not interactive

### Phase 3: Backend Override Pipeline + Save/Render
**Scope**: Wire overrides through the entire pipeline. Add save and re-render.

**Files to create:**
- `src/app/api/carousel/[runId]/save-overrides/route.ts` — PATCH endpoint for saving layer_overrides without re-rendering
- Supabase migration: `update_slide_overrides` SQL function

**Files to modify:**
- `src/app/api/carousel/[runId]/render-slide/route.ts` — Accept + pass `layer_overrides`
- VPS `main.py` — Accept + pass `layer_overrides` to workflow builder subprocess
- VPS `carousel_workflow_builder.js` — Add `applyOverride()` helper, merge overrides in all 13 `build*Workflow()` functions

**Upload static assets:**
- Upload gradient overlays, banner frames, and other static PNGs from `/home/comfyui/ComfyUI/` to `A47/carousel-assets/` on Supabase Storage

**Save vs Re-render flow:**
- **"Save"** button → `PATCH /save-overrides` → persists `layer_overrides` to DB (fast, no render)
- **"Re-render Slide"** button → saves overrides + triggers ComfyUI render (10-30s)
- **"Re-render All Modified"** button → sequential queue of all modified slides

**Re-render UX:**
- Loading spinner on the re-rendering slide's thumbnail
- Canvas stays interactive (user can switch to other slides while rendering)
- On completion: thumbnail updates, "Last rendered" mini-preview updates
- On failure: toast error, slide stays marked as "modified"

**Acceptance Criteria:**
- [ ] "Save" persists layer_overrides to DB without triggering render
- [ ] "Re-render Slide" sends overrides to VPS and ComfyUI applies them
- [ ] Rendered output matches Konva preview positions (within acceptable tolerance)
- [ ] "Re-render All Modified" queues and renders all modified slides sequentially
- [ ] Progress indicator shows which slide is currently rendering
- [ ] Concurrent-write safe: two saves to different slides don't overwrite each other
- [ ] Overrides survive page reload (loaded from DB on mount)
- [ ] Storage path uses `GraphicEdits/{runId}` (not `Graphic/`) to avoid DB trigger

### Phase 4: AI Image Generation + Polish
**Scope**: Integrate SeedreamImageField, add undo/redo, zoom, navigation guards.

**Files to create:**
- `src/components/carousel-editor/useUndoRedo.ts` — Undo/redo hook (per-slide, max 50 steps)

**Files to modify:**
- `src/components/carousel-editor/PropertiesPanel.tsx` — Integrate `SeedreamImageField` for image slides
- `src/components/carousel-editor/EditorToolbar.tsx` — Wire undo/redo buttons, zoom controls
- `src/components/carousel-editor/KonvaCanvas.tsx` — Add zoom (Ctrl+scroll), undo/redo integration
- `src/components/carousel-editor/CarouselEditor.tsx` — Add `beforeunload` guard, Next.js router guard

**Undo/redo:**
- Per-slide action stack (switching slides doesn't reset)
- Actions: layer move, layer resize, text edit, image change
- Re-render is NOT undoable (it's a backend action)
- Max 50 steps per slide

**Zoom:**
- Ctrl+scroll / pinch to zoom (0.25x to 2x range)
- Zoom buttons in toolbar (+, −, fit-to-screen)
- Properties panel always shows 1080x1350 coordinates regardless of zoom

**Navigation guards:**
- `beforeunload` event when unsaved changes exist
- "Discard changes?" confirmation on "Back to Carousel" click
- Auto-save overrides on slide switch (save-on-switch, no render)

**Acceptance Criteria:**
- [ ] AI image generation works from properties panel
- [ ] New AI image immediately appears on Konva canvas
- [ ] Undo reverses last drag/resize/text edit
- [ ] Redo re-applies undone action
- [ ] Zoom in/out works via scroll and toolbar buttons
- [ ] Browser close with unsaved changes shows warning
- [ ] Back navigation with unsaved changes shows confirmation

---

## Scope Reduction Opportunities (from Simplicity Review)

The following items are recommended to CUT from v1 to reduce complexity by ~35-45%:

| Feature | Recommendation | Rationale |
|---------|---------------|-----------|
| **Snap guides** | Cut from v1 | Nice-to-have. Users can use numeric inputs in properties panel for precise positioning. |
| **Zoom controls** | Cut from v1 | Fixed scale-to-fit is sufficient. Zoom adds complexity (scroll handling, viewport offset). |
| **Undo/redo** | Cut from v1 | "Reset to defaults" button per-layer is simpler. Full undo/redo is a command-pattern feature. |
| **3-panel layout** | Simplify to 2-panel | Properties panel can be a floating popover on layer select. Reduces layout complexity. |
| **`update_slide_overrides` SQL function** | Use standard read-modify-write | Single-user app. JSONB path updates are overkill. Standard update with `is_current` check is fine. |
| **"Re-render All Modified"** | Cut from v1 | Users can re-render one slide at a time. Batch render adds queue management complexity. |
| **25 templates** | Start with 5 | Extract TEMPLATE_LAYERS for 5 most-used templates. Add remaining incrementally. |

**Decision**: These are recommendations — the plan keeps the full scope but marks these as deferrable. Implement the simplest version first.

---

## Alternative Approaches Considered

### 1. Fabric.js instead of Konva.js
Fabric.js has a richer object model and built-in serialization. Rejected because: heavier bundle (120KB vs 65KB), more complex API for our simple use case, Konva's React integration (`react-konva`) is more natural for this Next.js app.

### 2. CSS-based positioning instead of Canvas
Use absolute-positioned `<div>` elements instead of a `<canvas>`. Rejected because: no built-in transform handles, harder to implement precise resize/rotate, worse performance for complex templates with many layers.

### 3. Store layer definitions in Supabase instead of client-side constant
Populate `layout_config`/`layer_config` columns on `carousel_templates`. Rejected for v1 because: adds migration + backfill step, workflow builder remains the source of truth anyway, risk of two sources of truth drifting. Can revisit in v2 if template changes become more frequent.

### 4. Server-side rendered preview instead of Konva
Generate a low-res preview on each edit via a fast ComfyUI render. Rejected because: even "fast" renders take 5-10 seconds, making drag-and-drop unusable.

---

## Acceptance Criteria

### Functional Requirements
- [ ] Full-page editor loads at `/dashboard/carousel/[runId]/edit`
- [ ] All slides visible in left strip; click to select
- [ ] Konva canvas renders all template layers for selected slide
- [ ] All layers are draggable and resizable
- [ ] Text layer resize changes font size proportionally
- [ ] Properties panel shows position/size/font for selected layer
- [ ] Text content editable in properties panel
- [ ] AI image generation works from properties panel
- [ ] "Save" persists overrides to DB (no render)
- [ ] "Re-render Slide" applies overrides via ComfyUI
- [ ] "Re-render All Modified" batch renders all changed slides
- [ ] Undo/redo for drag, resize, and text edit actions
- [ ] Zoom in/out (0.25x to 2x)
- [ ] End slides are read-only
- [ ] Navigation guards for unsaved changes

### Non-Functional Requirements
- [ ] Desktop-only (min 1200px width)
- [ ] Canvas re-renders on viewport resize (maintains aspect ratio)
- [ ] Concurrent-safe writes via JSONB path updates
- [ ] Storage uses `GraphicEdits/{runId}` for re-renders
- [ ] No console errors in production

### Quality Gates
- [ ] All existing carousel tests still pass
- [ ] New component tests for useEditorState, useUndoRedo hooks
- [ ] Manual test: edit 3 slides, re-render, verify output matches preview
- [ ] Manual test: open editor, resize browser, verify canvas scales correctly
- [ ] Manual test: close browser with unsaved changes, verify warning appears

---

## Risk Analysis & Mitigation

### Storage Risks

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| **Storage trigger collision** — re-render accidentally uses `Graphic/` path | Very Low | Critical (data loss — overwrites all edited slides) | `GraphicEdits/` is hardcoded in render-slide route. Add comment explaining why. Never change. |
| **Orphaned storage files** — each re-render creates new PNG, old never deleted | High | Low (storage bloat, ~200KB/file) | Add cleanup job in v2. Not urgent. |
| **Static asset CDN failure** — Supabase Storage down → Konva can't render layers | Low | Medium (broken preview) | Show placeholder rect on load failure. Browser caches after first load. |

### Code & Architecture Risks

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| Template layer definitions drift from workflow builder | Medium | High (wrong positions) | Add a note in both files referencing each other; consider a sync script in v2 |
| Konva preview looks too different from ComfyUI render | Medium | Medium (confusing UX) | Load same web font (Inter); wait for `document.fonts.ready`; accept ~5% variance; show "Last rendered" thumbnail |
| `carousel_workflow_builder.js` override merge breaks templates | Low | High (broken renders) | Apply override merge to one template first, test, then roll out to all 25 |
| Concurrent writes overwrite overrides | Low (single-user app) | High (data loss) | JSONB path updates or row-level `FOR UPDATE` lock |
| Large Konva bundle affects page load | Low | Low | `next/dynamic({ ssr: false })` + React.lazy for editor page |
| **Konva SSR crash** — importing Konva in server component | Medium (easy mistake) | High (page 500s) | `next/dynamic({ ssr: false })` wrapper is mandatory. Document in component header comment. |
| **Race conditions** — 11 identified (see Race Conditions section) | Medium | Medium-High | AbortController, refs for callbacks, dirty flags, stale-slide guards |
| **Shell injection via CLI args** | Low | Critical (RCE on VPS) | Pass `layer_overrides` inside existing JSON blob, not as separate CLI arg |

---

## Dependencies & Prerequisites

1. **react-konva + konva** npm packages (new dependency)
2. **Static layer assets** uploaded to Supabase Storage (`A47/carousel-assets/`)
3. **Supabase SQL function** `update_slide_overrides` created via migration
4. **VPS access** for modifying `main.py` and `carousel_workflow_builder.js`
5. **Template layer extraction** from `carousel_workflow_builder.js` → `template-layers.ts`

---

## References & Research

### Internal References
- Brainstorm: [2026-03-04-carousel-visual-editor-brainstorm.md](../brainstorms/2026-03-04-carousel-visual-editor-brainstorm.md)
- Current modal: `src/components/carousel/SlideEditModal.tsx`
- Render-slide route: `src/app/api/carousel/[runId]/render-slide/route.ts`
- Template limits route: `src/app/api/carousel/[runId]/template-limits/route.ts`
- Carousel display: `src/components/history/FinalContentDisplay.tsx`
- AI image generation: `src/components/carousel/SeedreamImageField.tsx`
- Types: `src/types/database.ts` (CarouselCopy, CarouselSlideCopy)
- VPS workflow builder: `carousel_workflow_builder.js` (25 templates, 13 build functions)
- VPS Python proxy: `main.py` on 72.62.254.27:8200
- Past solution: `docs/solutions/integration-issues/carousel-render-slide-wrong-vps-endpoint.md`

### Institutional Learnings Applied
- **Two render backends**: Carousel uses ComfyUI endpoint (`:8200/api/comfyui/render-slide`), NOT the Figma endpoint
- **Storage path**: `GraphicEdits/{runId}` for re-renders to avoid `on_graphic_image_upload` DB trigger
- **Field name alignment**: Input keys must exactly match template expectations (silent failure on mismatch)
- **End slides**: `slide_type === 'end_slide'` has no dynamic inputs — skip edit UI
- **Fire-and-forget + polling**: Standard pattern for async renders in this codebase
- **AbortController**: Always use on fetch calls; cleanup in useEffect unmount
- **Konva SSR**: Must use `next/dynamic({ ssr: false })` in `'use client'` wrapper (from `docs/solutions/`)
- **Keep-alive rendering**: Use CSS `display: none` not conditional rendering for panels that need state preservation
- **Ref pattern for async**: Use refs for values needed in async callbacks to avoid stale closures
- **Callbacks over context**: Prefer callback props for panel communication (less re-render overhead)

### Relevant Solution Docs
- `docs/solutions/integration-issues/carousel-render-slide-wrong-vps-endpoint.md` — Storage path distinction
- `docs/N8N-INTEGRATION.md` (lines 68-83) — Trigger mechanism and fire-and-forget pattern
- `docs/ARCHITECTURE.md` (lines 675-687) — Storage trigger diagram
