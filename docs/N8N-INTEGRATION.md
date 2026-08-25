# A47 Media Workbench - n8n Webhook Integration for Image Generation

*Last Updated: February 11, 2026*

## Overview

This document covers the integration of n8n webhooks into A47 Media Workbench for automatic image generation of graphic content formats (carousels, infographics, etc.). The architecture uses a **fire-and-forget** pattern with a **Postgres DB trigger** for image URL population and **progressive polling** in the UI.

---

## Integration Status

| Component | Status | Notes |
|-----------|--------|-------|
| Server-side API route (fire-and-forget) | Complete | Sends payload, returns immediately |
| Client-side webhook utility | Complete | Triggers from Step 6 after content generation |
| DB trigger for image URLs | Complete | Auto-populates `generated_image_urls` on storage upload |
| Progressive polling in Step 6 | Complete | Shows "X of Y" progress with image thumbnails |
| n8n workflow | Complete | Generates images, uploads to Supabase Storage |
| End-to-end flow | Complete | Tested with Carousel 5, 7, and 10 formats |

---

## Architecture

```
Step 6 (Generate Content)
    │
    ├── 1. generateContent() → creates carousel_structure + carousel_copy
    │
    ├── 2. triggerGraphicGenerationWebhook() → fire-and-forget
    │       │
    │       ▼
    │   /api/webhook/n8n-images (server-side proxy, CORS bypass)
    │       │
    │       ▼
    │   n8n Workflow (generates images, uploads to Supabase Storage)
    │       │
    │       ▼
    │   Supabase Storage: A47/Graphic/{run_id}-slide-{n}.png
    │       │
    │       ▼
    │   DB Trigger: on_graphic_image_upload
    │       │
    │       ▼
    │   content_outputs.generated_image_urls (auto-populated)
    │
    └── 3. Polling loop → reads generated_image_urls → shows "X of Y" progress
            │
            ▼
        All images arrived → 'ready' state → display in gallery
```

**Why fire-and-forget?**
- Image generation takes 2-3 minutes per run
- Blocking the user on a synchronous call creates poor UX
- DB trigger ensures reliable URL population without n8n callback dependency
- Progressive polling shows images as they arrive

**Why server-side proxy?**
- Bypasses CORS restrictions (browser cannot call n8n directly)
- Keeps webhook URL and secrets server-side

---

## DB Trigger Mechanism

### Trigger: `on_graphic_image_upload`

Fires AFTER INSERT on `storage.objects` when images are uploaded to `A47/Graphic/`.

**Trigger function** (`public.handle_graphic_image_upload()`):
1. Filters for bucket `A47` with name starting with `Graphic/`
2. Extracts run_id UUID from filename pattern `Graphic/{uuid}-...`
3. Aggregates ALL image URLs for that run_id, ordered by `created_at ASC`
4. Updates `content_outputs.generated_image_urls` for the matching run (`is_current = true`)
5. Uses `SECURITY DEFINER` to write to `public.content_outputs` from a trigger on `storage.objects`

**Key design decisions:**
- Re-aggregates ALL images on each upload (always complete and ordered)
- `ORDER BY created_at ASC` (n8n generates in slide sequence, chronological = correct)
- No count-gating (populates immediately on first upload, updates on subsequent)

---

## Progressive Polling

Step 6 polls `content_outputs.generated_image_urls` after triggering the webhook:

**State transitions:**
```
generateContent() completes:
  → Images in DB: count >= expected  → 'ready' (skip webhook/polling)
  → Images in DB: count > 0         → 'polling' (skip webhook, resume with partial)
  → Images in DB: count === 0       → 'polling' (trigger webhook, start polling)

During polling:
  → count >= expected → 'ready'
  → count < expected  → stay 'polling', update display progressively
  → elapsed >= 180s   → 'timeout' (shows partial count)
```

**UI features:**
- Count-based progress bar (`imageCount / expectedSlideCount`)
- Banner: "Generating slide images — 3 of 10" with elapsed time
- 48x48 image thumbnails with green checkmark when ready
- Grey placeholder with spinner for pending images
- Timeout banner: "7 of 10 images generated — some are still processing"

---

## Files

### `/src/lib/webhooks/n8n.ts`

Client-side webhook utility:

```typescript
export interface GraphicWebhookPayload {
  runId: string
  newsId: string
  newsTitle: string
  formatSpecName: string
  storyboard: GraphicStructure
  narrativeStrategy: string[]
  triggeredAt: string
}

export interface WebhookImageResult {
  success: boolean
  error?: string
}

export async function triggerGraphicGenerationWebhook(
  payload: GraphicWebhookPayload
): Promise<WebhookImageResult>
```

### `/src/app/api/webhook/n8n-images/route.ts`

Server-side API route:
- Receives payload from frontend
- Calls n8n webhook (fire-and-forget, does not wait for response)
- Returns `{ success: true }` immediately

---

## n8n Webhook Configuration

**Webhook URL:**
```
https://n8n.srv1078519.hstgr.cloud/webhook/e88c07f6-e6f0-49b1-a975-7045cd901d4a
```

**Environment variable:** `N8N_GRAPHIC_WEBHOOK_URL`

**Payload sent to n8n:**
```json
{
  "runId": "uuid",
  "newsId": "uuid",
  "newsTitle": "Article headline",
  "formatSpecName": "Carousel 10",
  "storyboard": {
    "visual_hierarchy": { ... },
    "slides_or_sections": [ ... ],
    "design_specs": { ... }
  },
  "narrativeStrategy": ["point 1", "point 2"],
  "triggeredAt": "2026-02-10T15:30:00.000Z"
}
```

**n8n workflow behavior:**
1. Receives payload
2. Queries `content_outputs` for `carousel_structure` and `carousel_copy` using `runId`
3. Generates images for each slide
4. Uploads to Supabase Storage at `A47/Graphic/{runId}-slide-{n}.png`
5. DB trigger auto-populates `generated_image_urls` on each upload

---

## Integration Progress Log

### Phase 1 (Jan 30, 2025): Initial Setup
- Created webhook utility and server-side API proxy
- Implemented multi-format response handling (ZIP, PNG, JPEG, JSON URLs)
- Built image gallery UI with download functionality

### Phase 2 (Feb 2, 2025): Webhook Timing Fix
- Moved webhook trigger from Step 6 (storyboard) to Step 7 (content generation)
- Fixed timing issue where webhook fired before carousel data existed
- Added `runId` to payload so n8n can query carousel data

### Phase 3 (Feb 9, 2025): Fire-and-Forget + DB Trigger
- Replaced blocking webhook call with fire-and-forget pattern
- Created DB trigger `on_graphic_image_upload` on `storage.objects`
- Backfilled 10 existing runs with correct image URLs
- Added progressive polling with "X of Y" progress

### Phase 4 (Feb 9, 2026): Webhook URL Update
- Updated webhook URL to `e88c07f6-e6f0-49b1-a975-7045cd901d4a`

---

## Testing Checklist

- [x] API route compiles without errors
- [x] n8n webhook receives payload from real UI flow
- [x] n8n generates images and uploads to Supabase Storage
- [x] DB trigger populates `generated_image_urls` correctly
- [x] Progressive polling shows images as they arrive
- [x] "X of Y" progress display works
- [x] Timeout handling shows partial count
- [ ] Download individual images
- [ ] Download all images
- [ ] Test with different carousel formats (5, 7, 10)

---

## Known Issues & Notes

1. **CORS**: Direct browser calls to n8n fail. The server-side API route solves this.

2. **Supabase storage URLs**: Images are stored at:
   ```
   A47/Graphic/{runId}-slide-{n}.png
   ```

3. **n8n empty response for test payloads**: n8n returns empty for curl/test payloads — requires full real payloads from the UI flow.

---

## Future Improvements

1. ~~**Non-blocking webhook**~~: Done (fire-and-forget + DB trigger + polling)
2. ~~**Environment variable**~~: Done (`N8N_GRAPHIC_WEBHOOK_URL`)
3. ~~**Progress indicator**~~: Done ("X of Y" with progressive thumbnails)
4. **Error UI**: Show user-friendly error if image generation fails
5. **Retry logic**: Automatic retry on transient failures

---

## Dependencies

```json
{
  "jszip": "^3.10.1"
}
```

Used for extracting images from ZIP files (when n8n returns ZIP format — legacy support).

---

## Related Files

- `/src/components/wizard/Step6GenerateContent.tsx` - Triggers webhook after content generation, polls for images
- `/src/components/wizard/ContentWizard.tsx` - Manages wizard state
- `/src/types/database.ts` - `GraphicStructure` type definition
- `/src/lib/webhooks/n8n.ts` - Webhook client utility
