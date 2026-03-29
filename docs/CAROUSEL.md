# Carousel Rendering

Reference for carousel image generation and the live text editor. For general architecture, see [ARCHITECTURE.md](./ARCHITECTURE.md).

**Last Updated**: March 27, 2026

---

## Three Rendering Flows

| Flow | Templates | Image Gen | Composition | Editor |
|------|-----------|-----------|-------------|--------|
| **A47 Templates** (standard) | 25 named templates on VPS (`breaking_news_text`, `news_carousel_1`, etc.) | Seedream 4.5 via n8n | VPS ComfyUI | VPS text-free BG + Konva text overlay |
| **Custom Figma Templates** | User-uploaded Figma templates (UUID IDs in `figma_templates` table) | Seedream 5.0 (direct BytePlus API) | Server-side sharp (`composeSlideServer`) | Konva `FigmaSlideDisplay` |
| **Infographic** | N/A (single AI-generated image) | Gemini 3 Pro via OpenRouter | N/A | N/A |

---

## A47 Template Flow (Standard)

### Pipeline
```
Wizard → /api/runs/[id]/content (carousel copy via Claude Sonnet 4.5)
     → /api/webhook/n8n-images (triggers n8n workflow)
     → n8n: Image Prompter (Claude Sonnet 4.5) → Seedream 4.5 → upload
     → n8n: ComfyUI render (VPS) → compose slides
     → n8n callback → save generated_image_urls to DB
     → Frontend polls → shows composed slides
```

### AI Models
| Role | Model | Via |
|------|-------|-----|
| Text copy generation | Claude Sonnet 4.5 | OpenRouter |
| Template selection | Claude Sonnet 4.5 | OpenRouter (GENERATE_CAROUSEL_STRUCTURE_DYNAMIC) |
| Image prompt generation | Claude Sonnet 4.5 | n8n Image Prompter node |
| Image generation | Seedream 4.5 (`seedream-4-5-251128`) | n8n → BytePlus ModelArk |

### Key Files
| File | Purpose |
|------|---------|
| `src/app/api/runs/[id]/content/route.ts` | Content generation (standard carousel path, lines 638-867) |
| `src/app/api/webhook/n8n-images/route.ts` | Trigger n8n image workflow |
| `src/app/api/webhook/n8n-callback/route.ts` | n8n callback: persists URLs + injects sourceImageUrls |
| `src/components/carousel-editor/CarouselEditor.tsx` | Editor orchestrator (VPS text-free BG + Konva) |
| `src/components/carousel-editor/KonvaCanvas.tsx` | Konva-based slide canvas (baked + live text mode) |
| `src/app/api/carousel/[runId]/render-slide/route.ts` | Per-slide re-render (VPS ComfyUI proxy) |
| `src/lib/templates/template-layers.ts` | Template layer definitions for Konva live text rendering |

---

## Custom Figma Template Flow

### Pipeline
```
Wizard → User selects custom templates per slide (slideTemplateAssignments in run metadata)
     → /api/runs/[id]/content (Figma template path — copy only, no structure AI needed)
         - Fetches Figma template layers from DB
         - Claude Sonnet 4.5 generates text copy respecting layer field names + limits
         - normalizeFigmaSlideContent() aligns AI field names to template input_names
         - enforceTextLimits() trims text to max_characters/max_words
         - Saves carousel_copy with figma_template_mode: true
     → Step6 triggers /api/runs/[id]/render-figma-slides
         - Fetches lens/brand voice (tone_style, brand_voice, content_goals, target_audience, editorial_perspective)
         - For slides with image layers: Claude Sonnet 4.5 generates image prompt → Seedream 5.0 generates image
         - composeSlideServer (sharp) composites all layers: background + image + text + decoratives + overlays
         - Uploads composed PNGs to Supabase → saves as generated_image_urls
         - Also saves source image URLs into carousel_copy.slides[i].content.image_url
     → Frontend: FigmaSlideDisplay renders via Konva (history page + editor)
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
| `src/components/carousel-editor/CarouselEditor.tsx` | Editor: uses FigmaSlideDisplay for Figma mode (skips VPS) |
| `src/components/history/FinalContentDisplay.tsx` | History page: renders FigmaSlideDisplay for Figma carousels |

### DB Tables
| Table | Purpose |
|-------|---------|
| `figma_templates` | Template metadata (name, width, height, background, thumbnail) |
| `figma_template_layers` | Template layers (type, position, size, inputName, requiresInput, fillColor) |

### Layer Types
`text` | `image` | `decorative` | `overlay` | `shape`

---

## Shared Components

### Key Files (both flows)
| File | Purpose |
|------|---------|
| `src/components/carousel-editor/PropertiesPanel.tsx` | Right panel: text fields, SeedreamImageField, re-render button |
| `src/components/carousel/SeedreamImageField.tsx` | 3-tab image selector: Current, AI Generate, Upload Your Own |
| `src/app/api/carousel/upload-image/route.ts` | User image upload (FormData -> Supabase) |
| `src/app/api/carousel/[runId]/save-overrides/route.ts` | Save carousel copy edits (text + layer overrides + image_url) |
| `src/lib/templates/enforceTextLimits.ts` | Server-side text trimming (sentence > word > hard cut) |

---

## Critical Gotchas

### A47 Templates (VPS)
- **Static registry**: `carousel_workflow_builder.js` on VPS maps 25 template IDs to ComfyUI workflow JSON.
- Adding a new carousel template to Supabase alone is NOT enough -- must also add to JS file on VPS and restart FastAPI server.
- VPS only knows named templates (`breaking_news_text`, etc.) — Figma UUID templates are NOT registered on VPS.

### Custom Figma Templates
- **No VPS involvement**: Figma templates bypass VPS entirely. Image gen is direct API, composition is server-side sharp.
- **CarouselEditor skips VPS**: `isFigmaMode` flag prevents text-free BG fetch from VPS (would fail with "Unknown template" error).
- **Seedream size constraint**: Both 4.5 and 5.0 require minimum 3,686,400 pixels. Use `size: '2K'` (not `'1024x1024'`).
- **Seedream 5.0 vs 4.5**: 5.0 supports `output_format: 'png'`; 4.5 does not. The `generateSingleImage()` function handles this via `is50` flag.
- **Content field normalization**: AI may return `body` when template expects `body_text`. `normalizeFigmaSlideContent()` handles common aliases.
- **Env var**: `BYTEPLUS_MODELARK_API_KEY` (or `ARK_API_KEY` fallback) must be set for Seedream.

### Storage Path Routing
- **A47 initial renders**: `Graphic/{runId}/` -- triggers `on_graphic_image_upload` DB trigger.
- **A47 per-slide re-renders**: `GraphicEdits/{runId}/` -- bypasses trigger, preserves positional array updates.
- **Figma source images**: `Graphic/{runId}/slide-{n}-source.png` — Seedream-generated photos.
- **Figma composed slides**: `Graphic/{runId}/slide-{n}-composed.png` — full template design with all layers.

### Field Name Alignment
- `carousel_copy.slides[i].content` keys must exactly match workflow builder input keys (A47) or template layer `input_name` values (Figma).
- Mismatches are silently ignored -- no error, just blank values rendered.

### End Slides
- `slide_type === 'end_slide'` slides have no text inputs.
- Hide edit buttons and skip render requests for them.

### Image Upload
- 3-tab selector: Current | AI Generate | Upload Your Own
- Upload: JPEG/PNG/WebP, 5MB max, HEIC-specific error message for iPhone users.
- Uploads to Supabase `ai-generated-images/uploads/{userId8}_{timestamp}.{ext}`.

### n8n Callback (A47 flow only)
- Accepts `{ runId, imageUrls, sourceImageUrls }`.
- `sourceImageUrls` = Seedream AI-generated URLs from `image_automation` bucket.
- Injected into `carousel_copy.slides[i].content.image_url` for live text mode.
- Auth: `N8N_CALLBACK_SECRET` Bearer token (skipped if not configured for local dev).

### Content Quality
- **Character limits**: Enforced server-side via `enforceTextLimits()`. Char limits > word counts.
- **Smart trim**: Sentence boundary > word boundary > hard cut. `credit` field never trimmed.
- **Credit fields**: Always "A47 News" (hardcoded in prompt, excluded from trimming).
- **Carousel storage**: Uses `carousel_structure` + `carousel_copy` JSONB columns (`content` column is null).
- **Figma mode flag**: `carousel_copy.figma_template_mode === true` and `carousel_structure.figma_template_mode === true` distinguish custom template carousels.
