---
title: "feat: Live Client-Side Text Rendering for Carousel Editor"
type: feat
status: completed
date: 2026-03-04
related: docs/brainstorms/2026-03-04-live-text-rendering-brainstorm.md
---

# Live Client-Side Text Rendering for Carousel Editor

## Overview

Split the carousel rendering pipeline so ComfyUI renders text-free backgrounds and Konva renders text client-side with visible fill. This enables real-time drag/resize previews — when users move a text layer, the text actually moves. Final "Re-render Slide" still uses ComfyUI with `layer_overrides` for pixel-perfect output.

## Problem Statement

Text is baked into the ComfyUI-rendered PNG. Dragging a text layer's hit box doesn't move the visible text. Users see the outline move but the actual headline stays put — making positional editing impossible to preview.

## Proposed Solution

### Architecture: Two-Mode Canvas

```
BAKED MODE (current / fallback):
  Background: Full ComfyUI render (text baked in)
  Konva text: fill="transparent" (invisible hit areas)
  Purpose: Initial display, fallback if text-free BG fails

LIVE TEXT MODE (new):
  Background: Text-free ComfyUI render (overlays + logo, no text)
  Konva text: fill={def.defaultColor} (visible, draggable)
  Purpose: Real-time drag/resize preview
```

### Data Flow

```
Editor opens
  → Fire background fetch: POST render-slide with omit_text=true
  → Show baked image (BAKED MODE)
  → When text-free BG arrives + fonts loaded → swap to LIVE TEXT MODE
  → User drags text → Konva text moves in real-time
  → User clicks "Re-render Slide" → VPS renders with layer_overrides
  → New baked image returns → invalidate text-free cache → back to BAKED MODE briefly
  → Text-free BG re-fetches in background → swap to LIVE TEXT MODE again
```

## Technical Approach

### Phase 1: VPS — `omit_text` flag in workflow builder

Add `omit_text` support to `carousel_workflow_builder.js` so ComfyUI can render backgrounds without text.

**What `omit_text` strips:** Only `FigmaTextWrapper` nodes and their corresponding `FigmaTemplateProcessor` composite steps. All other layers stay (banner_frame, gradient_overlay, logo, shapes) — they provide the readability surface for client-rendered text.

#### carousel_workflow_builder.js

- [x] Modify `buildWorkflow(templateId, inputs)` signature to `buildWorkflow(templateId, inputs, options)` where `options = { omit_text?: boolean, layer_overrides?: Record<string, LayerOverride> }`
- [x] In each template builder function, wrap text node creation in `if (!options.omit_text) { ... }` guards
- [x] When `omit_text=true`, connect the output node to the last non-text composite step (e.g., after banner_frame or logo composite)
- [x] Test with one template first (`breaking_news_sad`) before applying to all 25+

#### comfyui_carousel_endpoint.py

- [x] Add `omit_text: bool = False` to `CarouselRenderRequest` Pydantic model
- [x] Pass `omit_text` flag through to `carousel_workflow_builder.js` invocation
- [x] When `omit_text=true`, use storage subfolder `GraphicEdits/{runId}/textfree/` to avoid overwriting baked images

### Phase 2: VPS — `layer_overrides` support in workflow builder

Enable the "Re-render Slide" flow to use user's repositioned text coordinates.

#### carousel_workflow_builder.js

- [x] Accept `layer_overrides` in `options` parameter (e.g., `{ text_box: { x: 100, y: 200, width: 800, height: 300 } }`)
- [x] Before creating `FigmaTemplateProcessor` for each text layer, check if an override exists for that layer name
- [x] If override exists: use `override.x` / `override.y` for `image_x` / `image_y`, use `override.width` for `max_width` on the `FigmaTextWrapper`
- [x] If no override: use template defaults (current behavior)

#### comfyui_carousel_endpoint.py

- [x] Add `layer_overrides: dict = None` to `CarouselRenderRequest` Pydantic model
- [x] Pass `layer_overrides` through to workflow builder

### Phase 3: Next.js API — Pass flags to VPS

#### src/app/api/carousel/[runId]/render-slide/route.ts

- [x] Add `omit_text` to Zod request schema: `omit_text: z.boolean().optional().default(false)`
- [x] Pass `omit_text` in VPS request body alongside existing fields
- [x] Pass `layer_overrides` in VPS request body (already accepted but ignored by VPS — now VPS will use it)

### Phase 4: Client — Font preloading

Ensure Konva canvas can render text with correct fonts before enabling live text mode.

#### src/components/carousel-editor/CarouselEditor.tsx

- [x] Add font preloading on mount using `document.fonts.load()`:
  ```tsx
  const [fontsReady, setFontsReady] = useState(false)
  useEffect(() => {
    Promise.all([
      document.fonts.load('400 48px "Inter"'),
      document.fonts.load('700 48px "Inter"'),
      document.fonts.load('700 36px "Saira SemiCondensed"'),
      document.fonts.load('500 15px "Montserrat"'),
    ]).then(() => setFontsReady(true))
      .catch(() => setFontsReady(true)) // proceed even if some fonts fail
  }, [])
  ```
- [x] Add `@font-face` declarations for Saira SemiCondensed and Montserrat in the editor page or a CSS file (Inter is already loaded via Tailwind/next-font)

### Phase 5: Client — Text-free background fetching + state management

#### src/components/carousel-editor/CarouselEditor.tsx

- [x] Add state: `textFreeImageUrls: Record<number, string>` — keyed by slide index
- [x] Add state: `textFreeFetchingSlides: Set<number>` — tracks in-flight requests
- [x] Add `abortControllerRef` for text-free fetches (abort on slide switch / unmount)
- [x] On `selectedSlideIndex` change (and on mount for slide 0):
  - Skip if slide is an end slide (`slide.slide_type === 'end_slide'`)
  - Skip if already cached in `textFreeImageUrls[slideIndex]`
  - Abort any in-flight text-free fetch for a different slide
  - Fire `POST /api/carousel/{runId}/render-slide` with `{ ...currentInputs, omit_text: true }`
  - On success: store URL in `textFreeImageUrls[slideIndex]`
- [x] Invalidate cache entry when:
  - User clicks "Re-render Slide" (clear `textFreeImageUrls[slideIndex]`, re-fetch after re-render completes)
  - User changes `image_url` via SeedreamImageField (clear entry)
- [x] Derive `isLiveTextMode` for current slide: `fontsReady && textFreeImageUrls[selectedSlideIndex] != null`
- [x] Pass `textFreeImageUrl` and `isLiveTextMode` as props through `EditorCanvas` to `KonvaCanvas`

#### src/components/carousel-editor/EditorCanvas.tsx

- [x] Accept new props: `textFreeImageUrl?: string`, `isLiveTextMode: boolean`
- [x] Pass through to `KonvaCanvas`

### Phase 6: Client — KonvaCanvas live text rendering

#### src/components/carousel-editor/KonvaCanvas.tsx

- [x] Accept new props: `textFreeImageUrl?: string`, `isLiveTextMode: boolean`
- [x] Background image selection: use `textFreeImageUrl` when in live text mode, else `imageUrl` (baked)
- [x] Load both images using `useImage` hook (baked always loads; text-free loads when URL provided)
- [x] Text fill: when `isLiveTextMode`, use `def.defaultColor ?? '#F5F6FC'` instead of `"transparent"`
- [x] Text opacity: when `isLiveTextMode`, set `opacity={1}` (already the case)

**Example change in text layer rendering:**
```tsx
<Text
  // ... existing props
  fill={isLiveTextMode ? (def.defaultColor ?? '#F5F6FC') : 'transparent'}
  fontStyle={def.defaultFontWeight ?? 'normal'}
  lineHeight={def.defaultLineHeight ?? 1.2}
/>
```

### Phase 7: Template layer definitions — Add font weight + line height

#### src/lib/carousel/template-layers.ts

- [x] Add `defaultFontWeight?: string` to `TemplateLayerDef` interface (e.g., `'bold'`, `'600'`, `'normal'`)
- [x] Add `defaultLineHeight?: number` to `TemplateLayerDef` interface (ratio, e.g., `1.2`)
- [x] Populate values for each template by cross-referencing `carousel_workflow_builder.js` `DEFAULT_FONTS` and `FONT_INFO`
- [x] Key font weights from VPS:
  - `text_box` / `headline`: SairaSemiCondensed-Bold → `'bold'`
  - `credit`: Montserrat-Medium → `'500'`
  - `subtitle` / `subheadline`: Inter → `'normal'` or `'600'`
  - `banner`: SairaSemiCondensed-Bold → `'bold'`

## Acceptance Criteria

### Functional

- [x] Opening the editor triggers a text-free background fetch for the active slide
- [x] When text-free BG loads and fonts are ready, canvas swaps to live text mode
- [x] In live text mode, dragging a text layer moves the visible text in real-time
- [x] In live text mode, resizing a text layer reflows text within new bounds
- [x] In live text mode, editing text in properties panel updates the canvas text instantly
- [x] "Re-render Slide" sends `layer_overrides` to VPS and produces a pixel-perfect image with text at updated positions
- [x] Switching slides shows baked image until that slide's text-free BG loads
- [x] End slides skip text-free BG fetching entirely
- [x] If text-free BG fails to load, editor gracefully degrades to baked mode (current behavior)
- [x] Cache is invalidated when re-rendering or changing the slide image

### Non-Functional

- [x] Text-free BG fetch uses AbortController — aborts on slide switch and editor unmount
- [x] No duplicate fetches for the same slide
- [x] Font preloading completes before enabling live text mode
- [x] Text wrapping is approximately correct (minor line-break differences vs ComfyUI are acceptable)

## Dependencies & Risks

### Dependencies

- VPS access to deploy workflow builder changes (`carousel_workflow_builder.js`)
- VPS access to deploy endpoint changes (`comfyui_carousel_endpoint.py`)
- Google Fonts availability for Saira SemiCondensed and Montserrat (or self-host)

### Risks

- **Text wrapping parity**: Konva and ComfyUI will produce slightly different line breaks. Mitigated by accepting approximate preview (final render is pixel-perfect).
- **VPS render time**: Text-free BG render takes 10-30 seconds per slide. Mitigated by progressive loading (show baked image immediately, swap when ready).
- **Font loading failure**: If a font fails to load, Konva falls back to system font. Mitigated by allowing live text mode even with partial font loading.

## Implementation Order

1. **Phase 7** (template-layers.ts) — Add fontWeight + lineHeight fields
2. **Phase 1** (VPS omit_text) — Single template first, then all
3. **Phase 2** (VPS layer_overrides) — Enable position-aware re-renders
4. **Phase 3** (API route) — Pass new flags to VPS
5. **Phase 4** (Font preloading) — CSS + document.fonts.load()
6. **Phase 5** (State management) — textFreeImageUrls + fetch logic
7. **Phase 6** (KonvaCanvas) — Visible text fill + background swap

## References

- Brainstorm: `docs/brainstorms/2026-03-04-live-text-rendering-brainstorm.md`
- VPS workflow builder: `worker/deploy/vps-comfyui/carousel_workflow_builder.js`
- VPS endpoint: `worker/deploy/vps-comfyui/comfyui_carousel_endpoint.py`
- API route: `src/app/api/carousel/[runId]/render-slide/route.ts`
- KonvaCanvas: `src/components/carousel-editor/KonvaCanvas.tsx`
- CarouselEditor: `src/components/carousel-editor/CarouselEditor.tsx`
- EditorCanvas: `src/components/carousel-editor/EditorCanvas.tsx`
- Template layers: `src/lib/carousel/template-layers.ts`
- Fire-and-forget pattern: `docs/solutions/architecture-decisions/fire-and-forget-hero-image-generation.md`
- Carousel routing fix: `docs/solutions/integration-issues/carousel-render-slide-wrong-vps-endpoint.md`
