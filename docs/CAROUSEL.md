# Carousel Rendering

Reference for carousel image generation and the live text editor. For general architecture, see [ARCHITECTURE.md](./ARCHITECTURE.md).

**Last Updated**: April 8, 2026

> ⚠️ **LARGELY RETIRED (Jul 20, 2026 — plan `2026-07-20-003`).** The Figma template engine this doc describes has been removed: the `system_templates`/`figma_templates`/`system_template_layers`/`figma_template_layers`/`templates` tables (drop staged in `supabase/prepared/PREPARED_20260720_drop_figma_template_tables.sql`), `composeSlideServer`, the Konva `FigmaSlideDisplay` editor, `CarouselEditor`, the `scripts/rebuild-system-templates.ts` / `migrate-a47-templates.ts` seeders, and the `/api/social-post/*` "Social Post Creator" routes are all deleted. The Seedream-native graphics path (`render-native-graphic`, `infographic-image`, and the server-side text overlays) is what survives and is unaffected. The only carousel routes still live are `/api/carousel/[runId]/render-slide` and `/api/carousel/upload-image`, KEPT solely for the external n8n pipeline. Treat the flows below as historical.

---

## Three Rendering Flows

| Flow | Templates | Image Gen | Composition | Editor |
|------|-----------|-----------|-------------|--------|
| **A47 System Templates** | 27 system templates in `system_templates` DB table (rebuilt from Figma JSONs via `scripts/rebuild-system-templates.ts`) | Seedream 5.0 (direct BytePlus API) | Server-side sharp (`composeSlideServer`) | Konva `FigmaSlideDisplay` |
| **Custom Figma Templates** | User-uploaded Figma templates (UUID IDs in `figma_templates` table) | Seedream 5.0 (direct BytePlus API) | Server-side sharp (`composeSlideServer`) | Konva `FigmaSlideDisplay` |
| **Social Post Creator** | Auto-generated branded template (1080x1350, brand colors) or user-selected saved template | Seedream 5.0 with **reference images** (uploaded product photos as ref) + brand visual context | Client-side Konva only (no server composition) | Konva `FigmaSlideDisplay` + `CarouselEditor` |

All flows use the **same rendering pipeline** — no VPS, no n8n, no ComfyUI. The only difference is which DB table the template is loaded from and how images are generated.

---

## User Flow

### Create Screen (Wizard)
```
1. User selects article + lens + format (carousel)
2. User assigns templates to slides (A47 system or custom Figma)
3. Wizard Step 6: "Generate Content"
   → /api/runs/[id]/content generates AI text copy
   → /api/runs/[id]/render-figma-slides generates images + composes slides
   → Frontend polls for composed slide images
4. Generation complete → user reviews the result
5. User clicks "Edit" to open the carousel editor
```

### Edit Screen (Carousel Editor)
```
1. Editor loads template + layers from DB (system_templates or figma_templates)
2. Slides render via Konva (FigmaSlideDisplay → KonvaTemplateRenderer)
3. User can:
   - Edit text fields (headline, subtitle, credit, etc.)
   - Replace images (Current / AI Generate / Upload)
   - Navigate slides via SlideStrip
4. Save → /api/carousel/[runId]/save-overrides persists changes
```

### Key Principle
**Generate first, then review, then edit.** The create screen generates everything (text + images + composed slides). The edit screen lets the user review and refine.

---

## A47 System Template Flow

### Pipeline
```
Wizard → /api/runs/[id]/content (AI generates carousel copy via Claude Sonnet 4.5)
         - AI selects from 27 system templates (breaking_news_*, news_carousel_*, etc.)
         - Claude Sonnet 4.5 generates text copy respecting template field names + text limits
         - enforceTextLimits() trims text to max_characters/max_words
         - Credit field forced to "A47 News" (not AI-generated)
         - Saves carousel_copy + carousel_structure to content_outputs
     → Step6 triggers /api/runs/[id]/render-figma-slides
         - Loads templates from system_templates + system_template_layers
         - Fetches lens/brand voice for image prompt context
         - For slides with image layers: Claude Sonnet 4.5 generates image prompt → Seedream 5.0 generates image
         - Images generated with no-text safeguard (positive prompt suffix + negative_prompt)
         - composeSlideServer (sharp) composites all layers: background + image + text + decoratives
         - Uploads composed PNGs to Supabase → saves as generated_image_urls
     → Frontend polls → shows composed slides → user reviews → clicks Edit
     → Edit page loads template from system_templates by slug
     → Konva renders slides client-side for editing
```

### Template Data
- **27 system templates** stored in `system_templates` + `system_template_layers` tables
- Built from actual Figma JSON exports via `scripts/rebuild-system-templates.ts`
- Layer detection: `flattenPluginJson()` → `detectLayers()` (same pipeline as custom templates)
- Text limits: Exact values from n8n workflow (hardcoded in script, stored in DB)
- Assets: Uploaded to `figma_templates` storage bucket under `system/` prefix
- **No VPS, no n8n, no ComfyUI dependency** — fully self-contained in DB + storage

### Template Categories
| Category | Slugs | Count |
|----------|-------|-------|
| Breaking News | `breaking_news_text`, `breaking_news_sad`, `breaking_news_neutral`, `breaking_news_shape` | 4 |
| News Carousel | `news_carousel_1` through `news_carousel_6` | 6 |
| Lifestyle | `lifestyle_1`, `lifestyle_2` | 2 |
| Timeline | `timeline_1` through `timeline_4` | 4 |
| Circle Shape | `circle_shape_1` through `circle_shape_4` | 4 |
| Weather | `weather_color_overlay` | 1 |
| Instagram | `instagram_post_9`, `instagram_post_12` | 2 |
| End Slide | `end_slide_1` through `end_slide_4` | 4 |

### AI Models
| Role | Model | Via |
|------|-------|-----|
| Text copy generation | Claude Sonnet 4.5 | OpenRouter |
| Template selection | Claude Sonnet 4.5 | OpenRouter (GENERATE_CAROUSEL_STRUCTURE_DYNAMIC) |
| Image prompt generation | Claude Sonnet 4.5 | OpenRouter (`callOpenRouter` with IMAGE_PROMPTER_SYSTEM) |
| Image generation | Seedream 5.0 (`seedream-5-0-260128`) | BytePlus ModelArk (direct API) |

### Key Files
| File | Purpose |
|------|---------|
| `src/app/api/runs/[id]/content/route.ts` | Content generation (standard carousel path) |
| `src/app/api/runs/[id]/render-figma-slides/route.ts` | Image gen (Seedream 5.0) + server-side composition (sharp) |
| `scripts/rebuild-system-templates.ts` | Rebuilds system templates from Figma JSONs |
| `scripts/fix-end-slide-templates.ts` | Copies end slide layers from working figma template |
| `scripts/dump-system-templates-sql.ts` | Generates SQL backup of system template data |
| `supabase/migrations/20260330_a47_system_templates_full.sql` | Table schema |
| `supabase/migrations/20260331_rebuild_system_templates_data.sql` | Data backup (27 templates, 164 layers) |

---

## Custom Figma Template Flow

### Pipeline
```
Wizard → User selects custom templates per slide (slideTemplateAssignments in run metadata)
     → /api/runs/[id]/content (Figma template path — copy only, no structure AI needed)
         - Fetches Figma template layers from figma_template_layers
         - Claude Sonnet 4.5 generates text copy respecting layer field names + limits
         - normalizeFigmaSlideContent() aligns AI field names to template input_names
         - enforceTextLimits() trims text to max_characters/max_words
         - Credit field forced to "A47 News"
         - Saves carousel_copy with figma_template_mode: true
     → Step6 triggers /api/runs/[id]/render-figma-slides
         - Loads templates from figma_templates + figma_template_layers
         - Fetches lens/brand voice for image prompt context
         - For slides with image layers: Claude Sonnet 4.5 generates image prompt → Seedream 5.0 generates image
         - Images generated with no-text safeguard (positive prompt suffix + negative_prompt)
         - composeSlideServer (sharp) composites all layers: background + image + text + decoratives
         - Uploads composed PNGs to Supabase → saves as generated_image_urls
     → Frontend polls → shows composed slides → user reviews → clicks Edit
     → Edit page loads template from figma_templates by slug or UUID
     → Konva renders slides client-side for editing
```

### AI Models
| Role | Model | Via |
|------|-------|-----|
| Text copy generation | Claude Sonnet 4.5 (`anthropic/claude-sonnet-4.5`) | OpenRouter |
| Image prompt generation | Claude Sonnet 4.5 (`anthropic/claude-sonnet-4.5`) | OpenRouter (`callOpenRouter` with IMAGE_PROMPTER_SYSTEM) |
| Image generation | Seedream 5.0 (`seedream-5-0-260128`) | BytePlus ModelArk (direct API, `generateSingleImage`) |

### Image Prompt Format
The image prompt uses the same format as the n8n A47 workflow's Image Prompter node:
```
Tone style:
{lens.tone_style}
Brand voice:
{lens.brand_voice}
Content goals:
{lens.content_goals}
Target Audience:
{lens.target_audience}
Editorial Perspective:
{lens.editorial_perspective}

Generate an image prompt based on this news copy:
{visual_description or headline}
```

The system prompt (`IMAGE_PROMPTER_SYSTEM`) includes sensitive topic handling, no-text rules, and style suffix requirements.

### Key Files
| File | Purpose |
|------|---------|
| `src/app/api/runs/[id]/content/route.ts` | Content generation (Figma path, lines 429-636) |
| `src/app/api/runs/[id]/render-figma-slides/route.ts` | Image gen (Seedream 5.0) + server-side composition (sharp) |
| `src/lib/ai/seedream.ts` | Seedream API client with retry logic + SSRF checks |
| `src/lib/figma/compose-slide-server.ts` | Server-side template composition via sharp |
| `src/lib/figma/content-mapper.ts` | `normalizeFigmaSlideContent()` — aligns AI field names to template layers |
| `src/lib/figma/format-for-prompt.ts` | `formatFigmaTemplatesForPrompt()` — builds AI prompt context from templates |
| `src/components/figma/FigmaSlideDisplay.tsx` | Client-side Konva renderer for Figma template slides |
| `src/components/figma/KonvaTemplateRenderer.tsx` | Core Konva canvas (background + layers + text + images) |
| `src/components/carousel-editor/CarouselEditor.tsx` | Editor: uses FigmaSlideDisplay for Figma mode |
| `src/components/history/FinalContentDisplay.tsx` | History page: renders FigmaSlideDisplay for Figma carousels |

### DB Tables
| Table | Purpose |
|-------|---------|
| `system_templates` | A47 system template metadata (27 templates, no publisher_id) |
| `system_template_layers` | A47 system template layers (164 layers) |
| `figma_templates` | User-uploaded template metadata (per-publisher, RLS-protected) |
| `figma_template_layers` | User-uploaded template layers |

### Template Resolution Order
When loading a template by ID/slug:
1. `figma_templates` by UUID (user's own templates)
2. `figma_templates` by slug (user's own templates)
3. `system_templates` by slug (A47 defaults)
4. `system_templates` by UUID (A47 defaults)

### Layer Types
`text` | `image` | `decorative` | `overlay` | `shape`

---

## Shared Components

### Key Files (both flows)
| File | Purpose |
|------|---------|
| `src/components/carousel/SeedreamImageField.tsx` | 3-tab image selector: Current, AI Generate, Upload |
| `src/app/api/generate-image/route.ts` | AI image generation (Seedream 5.0, no-text safeguard) |
| `src/app/api/carousel/upload-image/route.ts` | User image upload (FormData -> Supabase) |
| `src/app/api/carousel/[runId]/save-overrides/route.ts` | Save carousel copy edits (text + layer overrides + image_url) |
| `src/lib/templates/enforceTextLimits.ts` | Server-side text trimming (sentence > word > hard cut) |
| `src/lib/figma/flatten-plugin-json.ts` | Flattens nested Figma frames to absolute coordinates |
| `src/lib/figma/layer-detector.ts` | Classifies flattened nodes into typed layers |
| `src/lib/figma/template-converter.ts` | Orchestrates flatten → detect → upload → DB insert (user templates) |

---

## Critical Gotchas

### Both Flows
- **No VPS, no n8n**: Both A47 and custom templates use the same client-side Konva + server-side sharp pipeline. No external dependencies.
- **Credit field**: Always forced to "A47 News" server-side (both content route paths). AI-generated credit text is overwritten.
- **No-text in images**: Seedream prompts include "No text, no words, no letters" suffix + `negative_prompt` field. Applies to both render-figma-slides and the editor's AI Generate tab.
- **Seedream size constraint**: Requires minimum 3,686,400 pixels. Use `size: '2K'` (not `'1024x1024'`).
- **Content field normalization**: AI may return `body` when template expects `body_text`. `normalizeFigmaSlideContent()` handles common aliases.
- **Env var**: `BYTEPLUS_MODELARK_API_KEY` (or `ARK_API_KEY` fallback) must be set for Seedream.

### Storage Path Routing
- **Source images**: `Graphic/{runId}/slide-{n}-{inputName}.png` — Seedream-generated photos.
- **Composed slides**: `Graphic/{runId}/slide-{n}-composed.png` — full template design with all layers.
- **User uploads**: `ai-generated-images/uploads/{userId8}_{timestamp}.{ext}`.
- **System template assets**: `figma_templates/system/{slug}/assets/{layerKey}.png`.
- **System template previews**: `figma_templates/system/{slug}/preview.png`.

### Field Name Alignment
- `carousel_copy.slides[i].content` keys must exactly match template layer `input_name` values.
- Mismatches are silently ignored -- no error, just blank values rendered.

### End Slides
- `end_slide_1` through `end_slide_4` have text inputs (headline, cta_text, body_text).
- Layers copied from working figma template for visual consistency.

### Image Upload (Editor)
- 3-tab selector: Current | AI Generate | Upload
- Upload: JPEG/PNG/WebP, 10MB max (compressed to 3.5MB client-side), HEIC-specific error message.
- AI Generate: Seedream 5.0 with no-text safeguard, 20/day rate limit.

### Content Quality
- **Character limits**: Enforced server-side via `enforceTextLimits()`. Char limits > word counts.
- **Smart trim**: Sentence boundary > word boundary > hard cut. `credit` field never trimmed.
- **Credit fields**: Always "A47 News" (forced server-side, excluded from trimming).
- **Carousel storage**: Uses `carousel_structure` + `carousel_copy` JSONB columns (`content` column is null).
- **Figma mode flag**: `carousel_copy.figma_template_mode === true` and `carousel_structure.figma_template_mode === true` distinguish custom template carousels.

---

## Social Post Creator Carousel Flow

### Overview
The Social Post Creator (`/dashboard/create` → Social Post tab) provides a streamlined carousel creation flow. Unlike the standard wizard flow (which uses server-side composition), this path is fully client-side rendered via Konva.

### Pipeline
```
1. User picks article/topic + uploads product images (optional)
2. User selects a saved Figma template OR lets the system auto-generate one
3. "Generate Carousel Ideas" → /api/social-post/generate-script
   → AI generates slide concepts (headline + body + image prompts per slide)
   → If no template selected: auto-generates branded template in parallel
      via /api/social-post/generate-template (1080x1350, brand accent colors)
4. User picks a concept → "Create Carousel" → /api/social-post/generate
   → Fetches brand visual context (brand kit + RAG visual style)
   → Image generation (Seedream 5.0):
     a) With product photos: uses them as REFERENCE IMAGES for AI generation
        (each slide gets a unique AI image inspired by the product + slide concept)
     b) Without product photos: generates from concept description + brand style
   → Stores carousel_copy + carousel_structure + generated_image_urls
5. Client renders slides via FigmaSlideDisplay (Konva)
6. User can edit via CarouselEditor (/dashboard/carousel/[runId]/edit)
```

### Image Generation with Reference Images
When the user uploads product photos, they are **not** copy-pasted into slides. Instead:
- Each uploaded photo is passed as a `referenceImageUrls` parameter to Seedream
- The prompt combines: slide-specific concept + brand visual context (guidelines + RAG)
- Seedream generates a **new** image inspired by the reference, matching the slide's theme
- Each slide gets a unique image with different angles/compositions
- If AI generation fails for a slide, falls back to the original product photo
- Brand visual context is fetched from `brand_kits.guidelines` + RAG visual style chunks

### Smart Text Placement
For templates with exactly 2 text input layers (typical headline + body layout):
1. **fillColor heuristic**: If one text layer has `fillColor` (colored background), the shorter text (headline) goes there
2. **Font size heuristic**: Otherwise, shorter text goes to the layer with the bigger `fontSize`
3. Applied in both **display** (`FigmaSlideDisplay.tsx`) and **editor** (`carousel-layer-bridge.ts`) for consistency

### Auto-Generated Template
- Created via `/api/social-post/generate-template` (deterministic, no AI call)
- 1080x1350 portrait (4:5 Instagram ratio)
- Layers: full-bleed background image → gradient overlay → headline (72px, bold) → body text (30px)
- Uses brand accent color from `brand_kits.colors` (first non-white/black color)
- Template slug: `auto-{timestamp}-{random}` — filtered from template picker
- Auto-generated silently during "Generate Ideas" step (parallel with script generation)

### Template Picker
- Shows user's saved Figma templates (excludes `auto-*` slugs)
- Manual selection overrides auto-generation
- "Remove" button clears selection and re-enables auto-generation

### Export Resolution
- Display: container width (e.g. 540px) scaled to fit
- Download: `exportPng(2)` → 1080px wide (540 container x 2 pixelRatio)
- ZIP download: all slides exported at full resolution

### Key Files
| File | Purpose |
|------|---------|
| `src/components/wizard/right-panels/SocialPostInputPanel.tsx` | Carousel creation UI (template selection, idea generation, create) |
| `src/app/api/social-post/generate-script/route.ts` | AI generates slide concepts (headline + body + image prompts) |
| `src/app/api/social-post/generate/route.ts` | Creates carousel: AI images (with ref) + DB rows |
| `src/app/api/social-post/generate-template/route.ts` | Auto-generates branded 1080x1350 template |
| `src/lib/carousel/carousel-layer-bridge.ts` | Converts between DB format and editor Layer[] (with smart text placement) |
| `src/components/figma/FigmaSlideDisplay.tsx` | Client-side Konva renderer (with smart text placement) |
| `src/app/api/figma/templates/route.ts` | Template list API (filters out auto-generated) |

### DB Storage
- **Template**: `figma_templates` + `figma_template_layers` (same as custom Figma templates)
- **Content**: `content_outputs.carousel_copy` (with `figma_template_mode: true`)
- **Images**: `content_outputs.generated_image_urls` (Supabase storage URLs)
- **Slide content keys**: `content.headline`, `content.body`, `content.image`, `content.image_url`

---

## Scripts

| Script | Purpose | Usage |
|--------|---------|-------|
| `scripts/rebuild-system-templates.ts` | Rebuilds all 27 system templates from Figma JSONs | `npx tsx scripts/rebuild-system-templates.ts` |
| `scripts/fix-end-slide-templates.ts` | Copies end slide layers from working figma template | `npx tsx scripts/fix-end-slide-templates.ts` |
| `scripts/dump-system-templates-sql.ts` | Generates SQL backup of current system template data | `npx tsx scripts/dump-system-templates-sql.ts` |
| `scripts/migrate-a47-templates.ts` | Legacy: migrates hardcoded templates to figma_templates | `npx tsx scripts/migrate-a47-templates.ts` |
