# Carousel Rendering

Reference for carousel image generation and the live text editor. For general architecture, see [ARCHITECTURE.md](./ARCHITECTURE.md).

**Last Updated**: March 5, 2026

---

## Two Separate Rendering Systems

| System | Endpoint | Purpose |
|--------|----------|---------|
| ComfyUI (carousel slides) | `POST /api/comfyui/render-slide` | Per-slide re-render via VPS :8200 -> ComfyUI :8188 |
| Figma backend (user templates) | `POST /api/a47/render` | User-uploaded Figma templates only |

**NEVER call `/api/a47/render` for carousel slides.**

---

## Key Files

| File | Purpose |
|------|---------|
| `src/components/carousel-editor/CarouselEditor.tsx` | Main editor orchestrator (text-free BG fetch, Konva canvas) |
| `src/components/carousel-editor/PropertiesPanel.tsx` | Right panel: text fields, SeedreamImageField, re-render button |
| `src/components/carousel-editor/KonvaCanvas.tsx` | Konva-based slide canvas (baked + live text mode) |
| `src/components/carousel/SeedreamImageField.tsx` | 3-tab image selector: Current, AI Generate, Upload Your Own |
| `src/app/api/carousel/upload-image/route.ts` | User image upload (FormData -> Supabase `ai-generated-images/uploads/`) |
| `src/app/api/carousel/[runId]/render-slide/route.ts` | Per-slide re-render (VPS ComfyUI proxy) |
| `src/app/api/carousel/[runId]/save-overrides/route.ts` | Save carousel copy edits (text + layer overrides + image_url) |
| `src/app/api/webhook/n8n-callback/route.ts` | n8n callback: persists URLs + injects sourceImageUrls |
| `src/lib/templates/template-layers.ts` | Template layer definitions for Konva live text rendering |

---

## Critical Gotchas

### Workflow Builder
- **Static registry**: `carousel_workflow_builder.js` on VPS maps 25 template IDs to ComfyUI workflow JSON.
- Adding a new carousel template to Supabase alone is NOT enough -- must also add to JS file on VPS and restart FastAPI server.

### Storage Path Routing
- **Initial renders**: `Graphic/{runId}/` -- triggers `on_graphic_image_upload` DB trigger.
- **Per-slide re-renders**: `GraphicEdits/{runId}/` -- bypasses trigger, preserves positional array updates.
- See `docs/solutions/integration-issues/carousel-render-slide-wrong-vps-endpoint.md`.

### Field Name Alignment
- `carousel_copy.slides[i].content` keys must exactly match workflow builder input keys.
- Mismatches are silently ignored -- no error, just blank values rendered.

### End Slides
- `slide_type === 'end_slide'` slides have no text inputs.
- Hide edit buttons and skip render requests for them.

### Webhook
- Trigger condition uses `isCarouselFormat` check (not `graphic_structure` existence).
- `storyboard` field in webhook payload is optional -- n8n queries `content_outputs` by `runId` directly.
- `/api/webhook/n8n-images/route.ts` queries `runs` table (NOT `content_runs` -- doesn't exist).

### Image Upload
- 3-tab selector: Current | AI Generate | Upload Your Own
- Upload: JPEG/PNG/WebP, 5MB max, HEIC-specific error message for iPhone users.
- Uploads to Supabase `ai-generated-images/uploads/{userId8}_{timestamp}.{ext}`.

### n8n Callback
- Accepts `{ runId, imageUrls, sourceImageUrls }`.
- `sourceImageUrls` = Seedream AI-generated URLs from `image_automation` bucket.
- Injected into `carousel_copy.slides[i].content.image_url` for live text mode.
- Auth: `N8N_CALLBACK_SECRET` Bearer token (skipped if not configured for local dev).

### Content Quality
- **Character limits**: Enforced server-side via `enforceTextLimits()`. Char limits > word counts.
- **Smart trim**: Sentence boundary > word boundary > hard cut. `credit` field never trimmed.
- **Credit fields**: Always "A47 News" (hardcoded in prompt, excluded from trimming).
- **Carousel storage**: Uses `carousel_structure` + `carousel_copy` JSONB columns (`content` column is null).
