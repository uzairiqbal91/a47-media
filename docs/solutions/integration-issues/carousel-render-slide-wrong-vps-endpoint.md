---
title: "Carousel per-slide re-render 502 — wrong VPS endpoint (Figma vs ComfyUI)"
date: 2026-03-03
problem_type: integration-issues
component: carousel-render-slide
symptom: "POST /api/carousel/[runId]/render-slide returning 502 because it called /api/a47/render (Figma backend) instead of the ComfyUI proxy"
tags:
  - carousel
  - comfyui
  - render-slide
  - 502
  - n8n
  - workflow-builder
  - fastapi
  - vps
  - supabase
  - db-trigger
related_files:
  - src/app/api/carousel/[runId]/render-slide/route.ts
  - worker/deploy/vps-comfyui/carousel_workflow_builder.js
  - worker/deploy/vps-comfyui/comfyui_carousel_endpoint.py
  - src/components/history/FinalContentDisplay.tsx
---

# Carousel per-slide re-render 502 — wrong VPS endpoint

## Symptom

`POST /api/carousel/[runId]/render-slide` returns 502. The slide edit modal shows a render failure with no image update.

## Root Cause

The route called `FIGMA_API_URL/api/a47/render` — the Figma template renderer. That endpoint only understands user-uploaded Figma plugin JSON. It has **no knowledge of carousel template IDs**, ComfyUI workflows, or the `carousel_copy` content structure.

Carousel templates are rendered by **ComfyUI at `:8188`** via a ported n8n workflow builder that maps 25 carousel template IDs to ComfyUI workflow JSON. There are two completely separate rendering systems on the same VPS:

| Endpoint | Purpose | Template source |
|---|---|---|
| `/api/a47/render` | User-uploaded Figma templates | Figma plugin JSON |
| `/api/comfyui/render-slide` | Carousel templates | ComfyUI + n8n workflow builder |

---

## Solution

Four phases were required.

### Phase 1: Port n8n Workflow Builder to VPS

Extracted the 144KB JavaScript workflow builder from the n8n workflow node "workflow builder v4".

**Changes during extraction:**
- Removed all n8n-specific globals: `$('Loop Over Items1')`, `$input.first()`, `$json`, etc.
- Retained: `TEMPLATES` dict (25 configs with Figma node IDs), `buildWorkflow()` router, 13 `build*Workflow()` functions, `FONT_INFO`, helper functions
- Added a CLI entry point reading JSON from `argv[2]`, outputting workflow JSON to stdout

**Deployment:**
- VPS: `/home/comfyui/ComfyUI/figma_converter/carousel_workflow_builder.js`
- Local reference: `worker/deploy/vps-comfyui/carousel_workflow_builder.js`

### Phase 2: Add VPS Proxy Endpoint

Added `POST /api/comfyui/render-slide` to `/home/comfyui/ComfyUI/figma_converter/main.py`:

```python
@app.post("/api/comfyui/render-slide")
async def render_carousel_slide(req: CarouselRenderRequest):
    # 1. Build ComfyUI workflow JSON via node subprocess
    result = subprocess.run(
        ["node", CAROUSEL_BUILDER_PATH, json.dumps({"template_id": req.template_id, "inputs": req.inputs})],
        capture_output=True, text=True, timeout=10,
    )
    workflow = json.loads(result.stdout)

    # 2. Submit to ComfyUI at localhost:8188
    response = requests.post(f"{COMFYUI_URL}/prompt", json=workflow)
    prompt_id = response.json()["prompt_id"]

    # 3. Poll for completion (reuses existing _poll_and_download helper)
    image_bytes = _poll_and_download(prompt_id, timeout=90)

    # 4. Upload to caller's Supabase bucket
    upload_path = f"{sc['path_prefix']}/{req.template_id}_{timestamp}.png"
    _upload_file(upload_path, image_bytes, "image/png", supa_url, supa_key, bucket)

    return {"image_url": f"{public_url}/{upload_path}"}
```

Reference implementation: `worker/deploy/vps-comfyui/comfyui_carousel_endpoint.py`

### Phase 3: Update Next.js render-slide Route

**File**: `src/app/api/carousel/[runId]/render-slide/route.ts`

```typescript
// Before (broken):
const vpsRes = await fetch(`${FIGMA_API_URL}/api/a47/render`, {
  body: JSON.stringify({ template_id: templateId, ...inputs, storage_config: storageConfig }),
})

// After (fixed):
// Fetch publisher logo from brand_kits
const { data: brandKit } = await serviceClient
  .from('brand_kits').select('logo_url').eq('publisher_id', user.id).maybeSingle()
const logoUrl = brandKit?.logo_url || DEFAULT_LOGO_URL

// Build enriched inputs — logo + credit injected server-side
const enrichedInputs = { ...inputs, logo_url: logoUrl, credit: inputs.credit || 'A47 News' }

const storageConfig = {
  supabase_url: process.env.NEXT_PUBLIC_SUPABASE_URL,
  supabase_key: process.env.SUPABASE_SERVICE_ROLE_KEY,
  bucket: 'A47',
  path_prefix: `GraphicEdits/${runId}`,  // NOT Graphic/ — avoids DB trigger
}

const vpsRes = await fetch(`${FIGMA_API_URL}/api/comfyui/render-slide`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ template_id: templateId, inputs: enrichedInputs, storage_config: storageConfig }),
  signal: AbortSignal.timeout(90_000),  // 90s — ComfyUI render can take 30-60s
})
```

### Phase 4: Hide Edit Button on End Slides

**File**: `src/components/history/FinalContentDisplay.tsx`

Consolidated 3 scattered edit buttons into a single "Edit Slide X" button below the thumbnail strip. Added `slide_type` check — end slides have no editable text content:

```tsx
{isEditable && carouselStructure?.slides?.[currentSlide]?.slide_type !== 'end_slide' && (
  <button onClick={() => setEditingSlide(currentSlide)}>
    <Pencil /> Edit Slide {currentSlide + 1}
  </button>
)}
```

---

## Critical Discovery: DB Trigger + Storage Path Routing

The `on_graphic_image_upload` Supabase trigger fires on INSERT to `storage.objects` when path matches `Graphic/%`. When triggered, it re-aggregates **all** images for the matching `run_id` and **overwrites** the entire `generated_image_urls` array.

If re-renders were stored under `Graphic/`, every per-slide edit would trigger a full re-aggregation, potentially overwriting the positional array update in `render-slide` with wrong ordering.

**Solution**: Use `GraphicEdits/` as the path prefix. Same bucket, same public read access, but does not match the `Graphic/%` trigger pattern.

| Path prefix | Trigger fires? | Who writes |
|---|---|---|
| `Graphic/{runId}/...` | Yes — overwrites `generated_image_urls` | n8n initial bulk generation |
| `GraphicEdits/{runId}/...` | No | Per-slide re-render (positional update) |

---

## Prevention & Gotchas

### 1. Routing rule: Never call `/api/a47/render` for carousel content

The two endpoints are not interchangeable and there's no graceful failure — you'll get 502 or silent corruption. Check before adding any new call to a VPS render endpoint:
- User-uploaded Figma template? → `/api/a47/render`
- Carousel slide from `carousel_copy`? → `/api/comfyui/render-slide`

### 2. Adding new carousel templates requires two updates

The workflow builder on the VPS is a **static registry** — it does not read from Supabase. Adding a template only in Supabase means the UI will show it, but rendering will silently fail.

**Required steps for new templates:**
1. Add to Supabase (`status = 'WORKING'`, valid `selection_criteria`)
2. SSH to VPS and add template config to `carousel_workflow_builder.js` (`TEMPLATES` dict + corresponding `build*Workflow()` function)
3. Restart the FastAPI server (`pkill -f uvicorn`, restart with `nohup python3 -m uvicorn figma_converter.main:app ...`)

### 3. Storage path rule: `Graphic/` vs `GraphicEdits/`

- Initial renders → `Graphic/` (intentionally triggers the DB auto-population)
- Per-slide re-renders → `GraphicEdits/` (intentionally bypasses the trigger)

Accidentally using `Graphic/` for re-renders will cause the trigger to fire and potentially overwrite the entire `generated_image_urls` array with wrong data.

### 4. Field name alignment is exact match, no schema validation

`carousel_copy.slides[i].content` keys must exactly match the workflow builder's expected input keys for that template. Mismatched keys are silently ignored — the rendered slide will show blank/default values with no error.

Different templates use different key names for semantically similar fields (e.g., `headline` vs `title`). Cross-reference `carousel_workflow_builder.js` `TEMPLATES` dict when adding or modifying content fields.

### 5. End slides have no editable content

`slide_type === 'end_slide'` slides have no dynamic text inputs. Do not show an edit button or send render requests for them — the builder ignores the inputs and the render wastes ~30-60s of ComfyUI time.

### 6. Two independent processes on the same VPS

ComfyUI at `:8188` and FastAPI at `:8200` are independent. A crash or restart of one does not affect the other. When debugging render failures, check both processes independently:
```bash
ss -tlnp | grep 8188  # ComfyUI
ss -tlnp | grep 8200  # FastAPI VPS proxy
```

---

## Verification

End-to-end test confirmed: `POST /api/comfyui/render-slide` with `breaking_news_text` template → 968KB PNG returned at `GraphicEdits/test-render/breaking_news_text_1772540731.png` (HTTP 200).

---

## Cross-references

- Plan: `docs/plans/2026-03-03-fix-carousel-per-slide-rerender-comfyui-plan.md`
- Related VPS proxy pattern: `docs/solutions/integration-issues/yt-dlp-native-search-youtube-proxy-migration.md`
- Fire-and-forget + polling pattern: `docs/solutions/architecture-decisions/fire-and-forget-hero-image-generation.md`
- n8n carousel webhook trigger: `docs/AUTOMATION-SCHEDULER.md`
