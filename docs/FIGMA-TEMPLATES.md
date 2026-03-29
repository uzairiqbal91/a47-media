# Figma Templates — Client-Side Konva Rendering

**Last Updated: March 24, 2026**

> Safety-critical gotchas are in the root [CLAUDE.md](../CLAUDE.md). This doc covers the Figma template system implementation. For carousel rendering (ComfyUI-based), see [CAROUSEL.md](./CAROUSEL.md).

---

## Overview

User-uploadable Figma templates rendered client-side via Konva.js canvas. Templates are stored as relational data in `figma_templates` + `figma_template_layers` tables with full RLS. No VPS/ComfyUI dependency for template preview, editing, or PNG export.

**Key URLs**:
- `/dashboard/templates` — Template library (upload, browse, delete)
- `/dashboard/templates?tab=brand-kit` — Brand kit settings
- `/dashboard/templates/[id]` — Template editor (layer properties, automation, preview)
- `/dashboard/templates/[id]/render` — Render page (fill inputs, multi-format preview, PNG download)

---

## User Guide

### Uploading a Template

1. Go to `/dashboard/templates` and click **Upload Template**
2. Export your Figma design as **Plugin JSON** (via the A47 Figma plugin)
3. Drag and drop the JSON file or click to browse
4. The system automatically:
   - Flattens nested Figma frames
   - Detects layer types (text, image, decorative, overlay, shape)
   - Extracts font families, colors, clip masks, border radius
   - Uploads asset PNGs to Supabase storage
   - Creates DB records for the template and all layers

### Editing a Template

1. Click a template card to open the editor
2. **Left panel**: Layer list — click to select, drag to reorder, toggle visibility
3. **Center**: Live Konva canvas preview — click layers to select, drag to reposition
4. **Right panel**: Layer properties
   - **Type**: Text Input / Image Placeholder / Decorative
   - **Position & Size**: X, Y, W, H (numeric inputs)
   - **Rotation & Opacity**: Degrees, percentage slider
   - **Automation**: Toggle to make a layer fillable by users. Set variable name (e.g., `{{headline}}`)
   - **Text properties**: Font family, weight, size, color, alignment, line height, letter spacing
   - **Word/Char limits**: Min words, max words, max characters (enforced on render page)
   - **Background color**: Fill color with color picker, clearable

### Rendering & Exporting

1. Click **Render** on a template to open the render page
2. Fill in automated fields (headline, subtitle, credit, etc.)
   - Text areas support manual line breaks (Enter key)
   - Character/word counts shown with limit indicators
3. Choose a **format preset** from the dropdown:

| Format | Size | Ratio |
|--------|------|-------|
| Original | Template native | — |
| Instagram Post | 1080x1080 | 1:1 |
| Instagram Portrait | 1080x1350 | 4:5 |
| Story / Reels / TikTok | 1080x1920 | 9:16 |
| Pinterest Pin | 1000x1500 | 2:3 |
| Facebook Post | 1200x630 | ~1.9:1 |
| X (Twitter) Post | 1600x900 | 16:9 |
| LinkedIn Post | 1200x627 | ~1.9:1 |
| YouTube Thumbnail | 1280x720 | 16:9 |

4. Preview updates live as you type or switch formats
5. Click **Download PNG** to export at the selected format dimensions

### Image Layers

- Paste an image URL in the form for image placeholder layers
- Preview shows the full image with proper dimensions (`object-contain`)
- On canvas, images are cover-cropped to fill the layer bounds
- If the template has clip masks, the image is masked to the Figma-designed shape

---

## Technical Architecture

### Pipeline: Figma JSON → Database → Konva Canvas

```
Figma Plugin JSON
    │
    ▼
flattenPluginJson()          — Flatten nested frames, resolve transforms
    │
    ▼
detectLayers()               — Classify nodes as text/image/decorative/overlay/shape
    │                          Extract fonts, colors, clip bounds, gradients
    ▼
convertFigmaToTemplate()     — Map detected layers to DB schema
    │                          Upload asset PNGs to Supabase storage
    ▼
INSERT figma_templates       — Template metadata (name, dimensions, background)
INSERT figma_template_layers — Layer data (position, fonts, colors, clip bounds)
    │
    ▼
mapDbToTemplate()            — Convert DB rows → FigmaCanvasTemplate type
    │
    ▼
KonvaTemplateRenderer        — Client-side Konva.js canvas rendering
    │                          Live preview, format adaptation, PNG export
    ▼
exportPng()                  — stage.toDataURL() at full resolution
```

### Key Files

| File | Purpose |
|------|---------|
| **Pipeline** | |
| `src/lib/figma/flatten-plugin-json.ts` | Flatten nested Figma frames, resolve absolute positions |
| `src/lib/figma/layer-detector.ts` | TypeScript port of Python layer detector — classify nodes, extract properties |
| `src/lib/figma/template-converter.ts` | Convert detected layers to DB schema, upload assets |
| `src/lib/figma/svg-parser.ts` | Parse SVG paths from Figma for shape detection |
| **Types & API** | |
| `src/lib/figma/types.ts` | `Layer`, `FigmaCanvasTemplate`, `DbFigmaTemplate`, `DbFigmaTemplateLayer`, `mapDbToTemplate()` |
| `src/lib/figma/api.ts` | `getTemplate()`, `getTemplates()`, `deleteTemplate()` — fetch from API routes |
| `src/lib/figma/template-storage.ts` | localStorage overrides for editor ↔ render page sync, automation config encoding |
| **Components** | |
| `src/components/figma/KonvaTemplateRenderer.tsx` | Core canvas renderer — format adaptation, clip masks, auto-scale text, PNG export |
| `src/components/figma/DynamicForm.tsx` | Auto-generated input form from layer metadata (text areas, image URL, char/word limits) |
| `src/components/figma/LayerProperties.tsx` | Right panel — position, size, font, color, automation, limits |
| `src/components/figma/LayerList.tsx` | Layer list with visibility toggles |
| `src/components/figma/CanvasPreview.tsx` | Editor canvas wrapper |
| `src/components/figma/DragDropZone.tsx` | File upload drag-and-drop |
| `src/components/figma/TemplateCard.tsx` | Template library card |
| `src/components/figma/EditorToolbar.tsx` | Editor toolbar (undo, redo, zoom) |
| **Hooks** | |
| `src/hooks/useCanvasViewport.ts` | Canvas pan/zoom state |
| `src/hooks/useEditorHistory.ts` | Undo/redo stack for layer edits |
| `src/hooks/useEditorKeyboard.ts` | Keyboard shortcuts (delete, undo, redo) |
| **API Routes** | |
| `src/app/api/figma/templates/route.ts` | GET (list all), POST (create from plugin JSON) |
| `src/app/api/figma/templates/[id]/route.ts` | GET (single), PUT (update), DELETE (with storage cleanup) |
| `src/app/api/figma/image-proxy/route.ts` | CORS proxy for external image URLs (auth required, SSRF protection) |
| **Pages** | |
| `src/app/dashboard/templates/page.tsx` | Template library page |
| `src/app/dashboard/templates/[id]/page.tsx` | Template editor page |
| `src/app/dashboard/templates/[id]/render/page.tsx` | Render page with format presets |

### Database Schema

#### `figma_templates`
```sql
id              UUID PRIMARY KEY
user_id         UUID REFERENCES auth.users(id)
name            TEXT NOT NULL
width           INTEGER NOT NULL
height          INTEGER NOT NULL
background_type TEXT        -- 'solid' | 'gradient' | 'none'
background_color TEXT       -- hex color
background_stops JSONB      -- gradient stops array
preview_url     TEXT        -- Supabase storage URL
created_at      TIMESTAMPTZ
updated_at      TIMESTAMPTZ
```

#### `figma_template_layers`
```sql
id              UUID PRIMARY KEY
template_id     UUID REFERENCES figma_templates(id) ON DELETE CASCADE
layer_key       TEXT NOT NULL     -- unique within template
layer_order     INTEGER NOT NULL
layer_type      TEXT NOT NULL     -- 'text' | 'image' | 'decorative' | 'overlay' | 'shape'
name            TEXT NOT NULL
x, y            NUMERIC NOT NULL
width, height   NUMERIC NOT NULL
opacity         NUMERIC DEFAULT 1
rotation        NUMERIC DEFAULT 0
visible         BOOLEAN DEFAULT true
requires_input  BOOLEAN DEFAULT false
input_name      TEXT              -- variable name for automation
fill_color      TEXT              -- hex color for shapes/backgrounds
clip_bounds     JSONB             -- {x, y, width, height} from parent FRAME
border_radius   NUMERIC
gradient_stops  JSONB
-- Text fields
font_family     TEXT
font_weight     INTEGER
font_size       NUMERIC
text_color      TEXT
text_align      TEXT              -- 'left' | 'center' | 'right'
line_height     NUMERIC
letter_spacing  NUMERIC
text_content    TEXT
min_words       INTEGER
max_words       INTEGER
max_characters  INTEGER
```

**RLS**: Both tables have row-level security — users can only access their own templates (`user_id = auth.uid()`).

**Storage**: Assets stored in `figma_templates` bucket at `{user_id}/{template_id}/assets/{filename}`. Preview images at `{user_id}/{template_id}/preview.png`.

---

## Rendering Engine — KonvaTemplateRenderer

### Format Adaptation (`adaptLayerToFormat`)

When rendering at different dimensions than the template's native size, layers are adapted using **pure proportional mapping**:

```
scaleX = targetWidth / nativeWidth
scaleY = targetHeight / nativeHeight
sizeScale = Math.min(scaleX, scaleY)

Position: x * scaleX, y * scaleY  (per-axis, maintains relative position)
```

**Size scaling rules**:
| Layer Type | Condition | Width/Height Scaling | Reason |
|------------|-----------|---------------------|--------|
| Text (plain) | — | Per-axis (`scaleX`, `scaleY`) | Text reflows to fill available space |
| Text (with fillColor) | — | Uniform (`sizeScale`) | Banner/label preserves proportions |
| Image | — | Per-axis | Fills allocated area |
| Decorative/Shape | Small (≤50% of canvas) | Uniform (`sizeScale`) | Logos, icons preserve aspect ratio |
| Decorative/Shape | Large (>50% of canvas) | Per-axis | Background graphics fill canvas area |
| Overlay | — | Per-axis | Covers canvas area |

### Text Rendering

- **Auto-scale**: Binary search (`fitTextToBox`) finds largest fontSize fitting within layer bounds
- **Wrapping**: `wrap="char"` — breaks at character boundaries for long strings, spaces for normal text
- **Clipping**: Text wrapped in `<Group>` with `clipX/clipY/clipWidth/clipHeight` — never overflows layer bounds
- **Font loading**: Google Fonts loaded dynamically based on layer `fontFamily` + `fontWeight`

### Image Rendering

- **Asset images** (decorative PNGs): Rendered at layer bounds, clipped to visible area
- **User images** (requiresInput): Cover-cropped to fill visible area, masked with asset alpha if available
- **Clip bounds**: From parent FRAME with `clipsContent` — proportionally mapped, not passed through `adaptLayerToFormat`
- **Image proxy**: External URLs proxied through `/api/figma/image-proxy` for CORS bypass
- **Smoothing**: `imageSmoothingQuality: 'high'` (bicubic interpolation) for upscaled images

### PNG Export

```typescript
const dataUrl = rendererRef.current.exportPng(pixelRatio)
```

- Stage renders at `scale` (fit to container), export compensates: `pixelRatio = (1/scale) * requestedRatio`
- Default `requestedRatio = 1` → exact template dimensions
- `requestedRatio = 2` → 2x supersampling (retina)

---

## Critical Gotchas

### Layer Types
- **5 types**: `text`, `image`, `decorative`, `overlay`, `shape`
- `overlay` = gradient overlays (e.g., bottom fade). Rendered as PNG with opacity.
- `shape` = converted frames/lines with `fillColor`. Can be PNG (assetUrl) or simple Rect fallback.

### fill_color
- Extracted from Figma `node.fill_color || node._fillColor` in layer-detector
- Text layers with `fillColor` get a colored `Rect` behind them (banner/label style)
- Shapes use `fillColor` for simple rect fallback when no asset PNG exists

### ClipBounds
- Come from parent FRAME with `clipsContent` in Figma
- Always mapped proportionally using direct math (NOT through `adaptLayerToFormat`)
- Stored as `{x, y, width, height}` in JSONB column

### Oversized Layers
- Figma often exports layers larger than the canvas (negative x/y, extending beyond bounds)
- Pure proportional mapping preserves these — Konva canvas clips naturally
- No fill-canvas heuristics — removed to prevent false positives

### Template vs Carousel Templates
- `figma_templates` table = User-uploaded templates (this system, Konva rendering)
- `templates` table = Carousel templates (ComfyUI rendering, used by Create tab)
- These are **completely separate systems** with different tables, rendering engines, and workflows

### Body Size Limit
- `50mb` configured in `next.config.js` (`serverActions.bodySizeLimit` + `proxyClientMaxBodySize`)
- Required for large Figma plugin JSON uploads with embedded asset data

---

## Relationship to Carousel System

The Figma template system is independent from the carousel content generation pipeline:

| Aspect | Figma Templates | Carousel Templates |
|--------|----------------|-------------------|
| DB Table | `figma_templates` + `figma_template_layers` | `templates` |
| Rendering | Client-side Konva.js | VPS ComfyUI |
| Template Source | User uploads (Figma plugin JSON) | Pre-built, hardcoded on VPS |
| Image Generation | None (user provides images) | Seedream AI via n8n |
| Export | Client-side PNG download | Server-side rendered + stored in Supabase |
| Use Case | Custom branded graphics | Automated carousel generation |


**Future**: The Figma template rendering could replace ComfyUI for carousel slide compositing, keeping Seedream for AI image generation only.
