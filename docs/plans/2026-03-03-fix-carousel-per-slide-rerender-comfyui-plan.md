---
title: "fix: Per-Slide Carousel Re-render via Direct ComfyUI"
type: fix
status: completed
date: 2026-03-03
brainstorm: docs/brainstorms/2026-03-03-carousel-per-slide-rerender-fix-brainstorm.md
---

# fix: Per-Slide Carousel Re-render via Direct ComfyUI

## Overview

The per-slide re-render feature (from the carousel editing plan) returns 502 because the `render-slide` API route calls the Figma VPS at `:8200`, but carousel slides are rendered by **ComfyUI** at `:8188` via n8n. Fix this by adding a ComfyUI proxy endpoint on the VPS and porting the n8n workflow builder into a callable module.

**Root cause**: `render-slide` sends `template_id: "breaking_news_neutral"` to the Figma backend, which only knows about user-uploaded Figma templates — not carousel templates.

**Fix**: Route per-slide re-renders through ComfyUI directly, bypassing n8n. The 144KB n8n workflow builder JS already maps all 21 carousel template_ids to ComfyUI workflow JSON — we port it to the VPS and expose a simple proxy endpoint.

---

## Technical Approach

### Architecture

```
BEFORE (broken):
SlideEditModal → /api/carousel/[runId]/render-slide → VPS :8200 /api/a47/render → 502

AFTER (fixed):
SlideEditModal → /api/carousel/[runId]/render-slide
  → VPS :8200 /api/comfyui/render-slide  (NEW proxy endpoint)
    → buildWorkflow(templateId, inputs)  (ported from n8n)
    → POST localhost:8188/prompt          (ComfyUI)
    → poll /history/{id}                  (ComfyUI)
    → GET /view?filename=...             (download rendered image)
    → upload to Supabase                 (permanent URL)
  ← { image_url }
  → update content_outputs atomically
← { image_url, carousel_copy }
```

### Key Design Decisions

1. **Proxy lives on the Figma VPS at `:8200`** — the render-slide route already talks to `FIGMA_API_URL`. Adding a new endpoint (`/api/comfyui/render-slide`) on the same FastAPI server keeps infrastructure simple. ComfyUI at `:8188` is reached via `localhost` from the same VPS.

2. **Workflow builder runs on the VPS** — the Figma API token stays server-side (never sent to Vercel). The Next.js route sends `{ templateId, inputs }` to the proxy; the proxy runs `buildWorkflow()`, submits to ComfyUI, polls, downloads, uploads, and returns the final Supabase URL.

3. **Logo URL injected server-side** — the render-slide Next.js route reads the publisher's logo from `brand_kits` and injects it into inputs before sending to the proxy. Fallback to default A47 logo.

4. **Hide Edit on end slides** — end slides (`end_slide_1` through `end_slide_4`) have no dynamic text inputs. Hide the Edit button for `slide_type === 'end_slide'`.

---

## Implementation Phases

### Phase 0: Pre-work (Investigation)

Resolve these before starting implementation:

1. **Find VPS FastAPI source code**: SSH into VPS (`72.62.254.27`), locate the FastAPI server serving `:8200`. Check `/opt/`, `/home/comfyui/`, `pm2 list`, or `systemctl` to find the source directory. This determines where to add the new endpoint.

2. **Verify ComfyUI `/history` response shape**: Hit `GET http://72.62.254.27:8188/history` (or run a test prompt) and capture the JSON response structure. The n8n workflow has parsing logic at the "Submit Prompt" node we can reference — confirm the output path to extract `filename` from the response.

3. **Verify field name alignment**: Query 3-5 actual `carousel_copy` rows from Supabase and compare field names against the workflow builder's `TEMPLATES` dictionary inputs. If they already match, skip the `normalizeInputs()` function in Phase 4.

4. **Verify DB trigger doesn't match `GraphicEdits/`**: Read the actual `on_graphic_image_upload` trigger SQL in Supabase (Dashboard → Database → Functions → `handle_graphic_image_upload` or via `pg_catalog`). Confirm it only matches paths starting with `Graphic/` and not `GraphicEdits/`. Test by uploading a dummy file to `A47/GraphicEdits/test.png` and confirming no trigger fires.

#### Acceptance Criteria
- [x] VPS FastAPI source directory identified
- [x] ComfyUI `/history` response shape documented
- [x] Field name alignment confirmed (match or mismatch list)
- [x] DB trigger confirmed to NOT match `GraphicEdits/` path prefix

---

### Phase 1: VPS Proxy Endpoint

**Modified file**: VPS FastAPI server (at `72.62.254.27:8200`)

Add a new endpoint that accepts carousel template_id + inputs, builds a ComfyUI workflow, submits it, polls for completion, downloads the rendered image, uploads to Supabase, and returns the permanent URL.

```python
# POST /api/comfyui/render-slide
# Request:
{
  "template_id": "breaking_news_neutral",
  "inputs": {
    "headline": "New Headline Text",
    "subtitle": "Updated subtitle",
    "credit": "A47 News",
    "logo_url": "https://...supabase.co/.../logo.png",
    "image_url": "https://...supabase.co/.../seedream.png"  // optional
  },
  "storage_config": {
    "supabase_url": "https://...",
    "supabase_key": "...",
    "bucket": "A47",
    "path_prefix": "GraphicEdits/{runId}"
  }
}

# Response:
{ "image_url": "https://...supabase.co/.../rendered_slide.png" }
```

**Steps inside the proxy**:
1. Load the ported workflow builder module
2. Call `buildWorkflow(template_id, inputs)` → ComfyUI workflow JSON
3. `POST http://localhost:8188/prompt` with the workflow → get `prompt_id`
4. Poll `GET http://localhost:8188/history/{prompt_id}` every 2s (max 60s timeout)
5. On success: extract `filename` from `outputs.save.images[0]`
6. Download image via `GET http://localhost:8188/view?filename={name}&type=output`
7. Upload image bytes to Supabase Storage at `{path_prefix}/slide_{position}_{timestamp}.png` (uses `GraphicEdits/` prefix to avoid trigger — see Risk Mitigation below)
8. Return the public Supabase URL

**Environment variables on VPS**:
- `FIGMA_TOKEN` — moved from hardcoded value in workflow builder
- `FIGMA_FILE_KEY` — the Figma file key (currently `3aDOpv6Q8fdxo7LCfkXAnh`)

#### Acceptance Criteria
- [x] `POST /api/comfyui/render-slide` endpoint exists on VPS `:8200`
- [x] Accepts `template_id` + `inputs` + `storage_config`
- [x] Calls ComfyUI at `localhost:8188`, polls for completion
- [x] Downloads rendered image, uploads to Supabase, returns permanent URL
- [x] Timeout after 60s with meaningful error message
- [x] Returns 400 for unknown template_id, missing required inputs
- [x] Returns 502 for ComfyUI connection failures
- [x] Figma token read from environment variable (not hardcoded)

---

### Phase 2: Port Workflow Builder to VPS

**New file on VPS**: `workflow_builder.js` (alongside FastAPI server, called via `node` subprocess)

Port the n8n workflow builder JavaScript to a standalone module callable by the proxy endpoint. Keep as JavaScript — the 144KB of template configs and 13 build functions are battle-hardened in n8n and should not be manually rewritten in Python. Extract:

1. **`TEMPLATES` object** — 21 template configurations with Figma node IDs, positions, dimensions, workflow types
2. **`buildWorkflow()` function** — routes to the correct builder based on `workflow_type`
3. **13 `build*Workflow()` functions** — `buildTextOnlyWorkflow`, `buildImageBasedWorkflow`, `buildMaskedImageWorkflow`, `buildImageWithGradientWorkflow`, `buildSpeakerQuoteWorkflow`, `buildImageWithShapeWorkflow`, `buildQuoteTextOnlyWorkflow`, `buildComponentBasedWorkflow`, `buildTimelineIntroWorkflow`, `buildTimelineSlideWorkflow`, `buildCircularMaskWorkflow`, `buildTextOnlyDynamicWorkflow`, `buildWeatherOverlayWorkflow`, `buildEndSlideWorkflow`
4. **Helper functions** — `hexToInt()`, `addOutputNodes()`, `getFontPath()`, `getFont()`
5. **`FONT_INFO` object** — font name → file path mappings
6. **Config** — `figma_token`, `figma_file_key`, `fonts_folder` from env vars

**What to remove**:
- All n8n-specific code (`$('Loop Over Items1')`, `$input.first()`, `$json`)
- The n8n entry point mapping section
- The local testing section at the bottom

**What to keep as-is**:
- The `TEMPLATES` dictionary (critical — contains all Figma node IDs)
- All `build*Workflow()` functions (pure logic, no n8n deps)
- All ComfyUI node configurations (`FigmaLayerLoader`, `FigmaTextWrapper`, etc.)

The VPS runs Python (FastAPI). The proxy endpoint calls the JS workflow builder via `node` subprocess — `subprocess.run(['node', 'workflow_builder.js', json.dumps(args)])` → parse stdout JSON. This avoids rewriting 144KB of tested code.

#### Acceptance Criteria
- [x] `buildWorkflow(templateId, inputs)` callable from the VPS proxy
- [x] All 21 templates produce valid ComfyUI workflow JSON
- [x] Figma token + file key read from env vars
- [x] No n8n-specific references remain
- [x] Font paths resolve correctly on the VPS (`/home/comfyui/ComfyUI/fonts`)

---

### Phase 3: Update Next.js render-slide Route

**Modified file**: `src/app/api/carousel/[runId]/render-slide/route.ts`

Changes:
1. **Replace VPS call target**: Change from `FIGMA_API_URL/api/a47/render` to `FIGMA_API_URL/api/comfyui/render-slide`
2. **Inject `logo_url`**: Read publisher's brand kit logo from DB, inject into inputs
3. **Inject `credit` fallback**: Ensure `credit` field defaults to "A47 News" if missing
4. **Build correct `storage_config`**: Use `bucket: 'A47'` and `path_prefix: 'GraphicEdits/{runId}'` — intentionally different from n8n's `Graphic/` to avoid the `on_graphic_image_upload` DB trigger (see Risk Mitigation)
5. **Increase timeout**: Set fetch timeout to 90s (ComfyUI render + upload can take 30-60s)

```typescript
// 1. Fetch logo URL from brand_kits
const { data: brandKit } = await serviceClient
  .from('brand_kits')
  .select('logo_url')
  .eq('publisher_id', user.id)
  .single()

const logoUrl = brandKit?.logo_url || DEFAULT_LOGO_URL

// 2. Build inputs with injected fields
const enrichedInputs = {
  ...inputs,
  logo_url: logoUrl,
  credit: inputs.credit || 'A47 News',
}

// 3. Call ComfyUI proxy (not Figma render)
const vpsRes = await fetch(`${FIGMA_API_URL}/api/comfyui/render-slide`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    template_id: templateId,
    inputs: enrichedInputs,
    storage_config: {
      supabase_url: process.env.NEXT_PUBLIC_SUPABASE_URL,
      supabase_key: process.env.SUPABASE_SERVICE_ROLE_KEY,
      bucket: 'A47',
      path_prefix: `GraphicEdits/${runId}`,
    },
  }),
  signal: AbortSignal.timeout(90_000),
})
```

#### Acceptance Criteria
- [x] Route calls `/api/comfyui/render-slide` instead of `/api/a47/render`
- [x] Logo URL fetched from `brand_kits` table with fallback to default A47 logo
- [x] Credit defaults to "A47 News" if not in inputs
- [x] Storage config uses `A47` bucket + `GraphicEdits/{runId}` path (avoids `on_graphic_image_upload` trigger)
- [x] Fetch timeout set to 90s
- [x] Error messages distinguish ComfyUI errors from network errors

---

### Phase 4: Hide Edit on End Slides + Field Name Safety

**Modified file**: `src/components/history/FinalContentDisplay.tsx`

Add a check to hide Edit buttons on end slides:

```typescript
// Determine if a slide is editable
const isSlideEditable = (slideIndex: number) => {
  if (!isEditable) return false
  const structure = carouselStructure?.slides?.[slideIndex]
  if (!structure) return false
  return structure.slide_type !== 'end_slide'
}
```

Apply `isSlideEditable(i)` instead of bare `isEditable` for each Edit button.

**Conditionally modified file**: `src/app/api/carousel/[runId]/render-slide/route.ts`

If Phase 0 investigation #3 reveals field name mismatches, add normalization here. Skip if names already match.

#### Acceptance Criteria
- [x] Edit button hidden on end slides (`slide_type === 'end_slide'`)
- [x] Edit button still visible on intro and content slides
- [x] Field names confirmed to match workflow builder expectations (or normalization added)
- [ ] Re-render works for text-only templates (no `image_url`) — needs manual test
- [ ] Re-render works for image-based templates (with `image_url`) — needs manual test

---

## Alternative Approaches Considered

| Approach | Why Rejected |
|----------|-------------|
| Call n8n for single-slide re-render | n8n doesn't support single-slide re-renders; would need workflow modifications |
| Port workflow builder to Next.js (Vercel) | Figma token would need to be a Vercel env var and sent in ComfyUI workflow JSON plaintext. Security risk. |
| Text-only editing (skip re-render) | Users want to see visual changes immediately after editing text |
| Full n8n migration | Too large scope for a bug fix. Planned as follow-up. |
| Build a new rendering engine (HTML/Puppeteer) | Would need to recreate all 21 template designs. ComfyUI already renders them correctly. |

---

## Acceptance Criteria

### Functional Requirements
- [ ] User can click Edit on a carousel slide, modify text, and re-render — image updates in 5-30s
- [ ] Re-rendered slide image replaces the original in the gallery
- [ ] Edited text + image persisted to `content_outputs` in Supabase
- [ ] Logo appears correctly on all re-rendered slides
- [ ] End slides do not show Edit button
- [ ] Seedream-generated images work as inputs for image-based templates

### Non-Functional Requirements
- [ ] Per-slide re-render completes in < 60s (including ComfyUI render + Supabase upload)
- [ ] Figma API token never exposed to Vercel/client
- [ ] ComfyUI connection failure returns clear 502 error message
- [ ] Unknown template_id returns clear 400 error message

### Quality Gates
- [ ] Manual test: edit text on a text-only template (e.g., `breaking_news_text`), verify re-render
- [ ] Manual test: edit text on an image-based template (e.g., `breaking_news_neutral`), verify re-render with image
- [ ] Manual test: generate Seedream image, use in re-render, verify composited result
- [ ] Manual test: ComfyUI down → clear error message, retry works when back up
- [ ] Manual test: end slides have no Edit button
- [ ] Manual test: rapid edits on 2+ slides don't lose data

---

## Dependencies & Prerequisites

| Dependency | Status | Notes |
|------------|--------|-------|
| ComfyUI at `72.62.254.27:8188` | Running | Same VPS as Figma backend |
| Figma VPS at `72.62.254.27:8200` | Running | FastAPI server, adding new endpoint |
| n8n workflow JSON | Available | `A47 comfy ui VPS V2 testing.json` locally |
| Figma API token | Available | Long-lived, move to VPS env var |
| ComfyUI custom nodes | Installed | `FigmaLayerLoader`, `FigmaTextWrapper`, `FigmaTemplateProcessor` already on VPS |
| Fonts on VPS | Available | `/home/comfyui/ComfyUI/fonts/` |
| Supabase `A47` bucket | Exists | Same bucket, but edits use `GraphicEdits/` prefix (not `Graphic/`) to avoid DB trigger |
| `brand_kits` table | Exists | Has `logo_url` column |
| SlideEditModal | Built | Already working, just needs backend fix |
| SeedreamImageField | Built | Already working (`/api/generate-image`) |

---

## Risk Analysis & Mitigation

### Critical: DB Trigger Race Condition (MITIGATED)

The `on_graphic_image_upload` DB trigger fires AFTER INSERT on `storage.objects` when images are uploaded to `A47/Graphic/`. It:
1. Filters for bucket `A47` with name starting with `Graphic/`
2. Extracts `run_id` UUID from the path
3. Re-aggregates **ALL** images for that run_id (ordered by `created_at ASC`)
4. **Overwrites** `content_outputs.generated_image_urls` entirely

If re-rendered images were uploaded to `Graphic/{runId}/...`, the trigger would fire and race with the render-slide route's positional array update — potentially appending the new image at the end (wrong position) or overwriting the route's update entirely.

**Mitigation**: Upload re-rendered images to `GraphicEdits/{runId}/` instead of `Graphic/{runId}/`. The trigger only matches paths starting with `Graphic/` — `GraphicEdits/` does not match. This gives the render-slide route full control over the positional array update without interference.

**Result**: `generated_image_urls` will contain a mix of URLs — originals from `Graphic/` (n8n initial render) and edits from `GraphicEdits/` (per-slide re-renders). The frontend renders `<img src={url}>` regardless of path structure, so this works transparently. Both paths are in the same `A47` bucket with the same public read access.

### Other Risks

| Risk | Impact | Mitigation |
|------|--------|------------|
| ComfyUI queue delays | Long render times (30-60s) | 90s timeout + clear "rendering..." UX with spinner |
| Figma API rate limits | Rapid edits fail intermittently | Accept for v1; future: cache Figma layer images on VPS filesystem |
| Template ID mismatch (new templates not in builder) | Specific slides fail to re-render | Return clear error: "Template not supported for editing" |
| Read-modify-write without optimistic locking | If two edits overlap during 30-60s render, last write wins | Acceptable: concurrent same-run edits are rare (single user, single run). No version check needed for v1. |
| VPS proxy deployment | Existing Figma backend affected | Add new endpoint only, no changes to existing routes |
| Service role key in storage_config | Key sent to VPS in request body | Existing pattern (same as Figma render route). VPS is trusted infrastructure. |

---

## File Summary

| File | Action | Phase |
|------|--------|-------|
| VPS: SSH investigation (FastAPI location, ComfyUI response, trigger verification) | **Research** | 0 |
| VPS: new proxy endpoint file | **New** | 1 |
| VPS: `workflow_builder.js` (ported from n8n) | **New** | 2 |
| `src/app/api/carousel/[runId]/render-slide/route.ts` | **Modify** | 3 |
| `src/components/history/FinalContentDisplay.tsx` | **Modify** | 4 |
| VPS `.env` | **Modify** | 1 (add FIGMA_TOKEN, FIGMA_FILE_KEY) |

---

## References & Research

### Internal References
- Brainstorm: `docs/brainstorms/2026-03-03-carousel-per-slide-rerender-fix-brainstorm.md`
- Original plan: `docs/plans/2026-03-03-feat-carousel-slide-editing-and-ai-image-gen-plan.md`
- n8n workflow: `A47 comfy ui VPS V2 testing.json` (local file)
- Figma render proxy pattern: `src/app/api/figma/render/route.ts`
- Fire-and-forget pattern: `docs/solutions/architecture-decisions/fire-and-forget-hero-image-generation.md`
- VPS deploy gotcha: `docs/solutions/build-errors/remotion-deployment-stale-source-overwrite.md`
- n8n callback handler: `src/app/api/webhook/n8n-callback/route.ts`
- Existing render-slide route: `src/app/api/carousel/[runId]/render-slide/route.ts`
- SlideEditModal: `src/components/carousel/SlideEditModal.tsx`
- SeedreamImageField: `src/components/carousel/SeedreamImageField.tsx`
- FinalContentDisplay: `src/components/history/FinalContentDisplay.tsx`

### External References
- ComfyUI API: `POST /prompt`, `GET /history/{id}`, `GET /view?filename=...&type=output`
- ComfyUI custom nodes: `FigmaLayerLoader`, `FigmaTextWrapper`, `FigmaTemplateProcessor`
