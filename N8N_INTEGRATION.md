# n8n Webhook Integration for Image Generation

## Overview

This document covers the integration of n8n webhooks into the Publisher Lens platform to enable automatic image generation for graphic content formats (carousels, infographics, etc.).

---

## Integration Status

| Component | Status | Notes |
|-----------|--------|-------|
| Server-side API route | Complete | Handles multiple response formats |
| Client-side webhook utility | Complete | Calls API route, returns image URLs |
| Step 7 image gallery | Complete | Displays generated images with download |
| n8n workflow (URL format) | Tested | Returns 5 image URLs successfully |
| End-to-end flow | Tested | Working with real content runs |

---

## Architecture

```
┌─────────────────┐     ┌──────────────────────┐     ┌─────────────┐
│  Step 6         │     │  Next.js API Route   │     │  n8n        │
│  (Browser)      │────▶│  /api/webhook/       │────▶│  Workflow   │
│                 │     │  n8n-images          │     │             │
└─────────────────┘     └──────────────────────┘     └─────────────┘
                                   │                        │
                                   │                        ▼
                                   │                 ┌─────────────┐
                                   │                 │  Supabase   │
                                   │                 │  Storage    │
                                   │                 └─────────────┘
                                   │                        │
                                   ▼                        │
                        ┌──────────────────────┐           │
                        │  Step 7              │◀──────────┘
                        │  Image Gallery       │  (Direct URLs)
                        └──────────────────────┘
```

**Why server-side proxy?**
- Bypasses CORS restrictions (browser cannot call n8n directly)
- Handles response format detection (ZIP, PNG, JSON)
- Provides consistent API for the frontend

---

## Files Created/Modified

### 1. `/src/lib/webhooks/n8n.ts` (NEW)

Client-side webhook utility that:
- Calls the server-side API route
- Handles both URL and base64 response formats
- Returns array of image URLs for display

```typescript
export interface GraphicWebhookPayload {
  runId: string
  newsTitle: string
  formatSpecName: string
  storyboard: GraphicStructure
  narrativeStrategy: string[]
  triggeredAt: string
}

export interface WebhookImageResult {
  success: boolean
  images: string[]  // Array of image URLs
  error?: string
}

export async function triggerGraphicGenerationWebhook(
  payload: GraphicWebhookPayload
): Promise<WebhookImageResult>
```

### 2. `/src/app/api/webhook/n8n-images/route.ts` (NEW)

Server-side API route that:
- Receives payload from frontend
- Calls n8n webhook (bypasses CORS)
- Detects response format using magic bytes
- Returns processed images to frontend

**Supported Response Formats:**

| Format | Detection | Handling |
|--------|-----------|----------|
| ZIP | `0x50 0x4B` (PK) | Extract images using JSZip |
| PNG | `0x89 PNG` | Convert to base64 |
| JPEG | `0xFF 0xD8 0xFF` | Convert to base64 |
| JSON (URLs) | Content-Type header | Return URLs directly |

**n8n URL Format Handling:**

```json
// Aggregated format (current n8n setup)
[{ "URL": ["url1", "url2", "url3", "url4", "url5"] }]

// Non-aggregated format (also supported)
[{ "URL": "url1" }, { "URL": "url2" }, ...]

// Flat array format (also supported)
["url1", "url2", "url3", ...]
```

### 3. `/src/components/wizard/Step7GenerateContent.tsx` (MODIFIED)

Added image gallery component that:
- Displays generated images in responsive grid
- Shows "Download" and "Full Size" buttons on hover
- Includes "Download All" button
- Adapts grid layout based on image count

---

## n8n Webhook Configuration

**Webhook URL:**
```
https://n8n.srv1078519.hstgr.cloud/webhook/deb5bb8a-66b8-4cf0-98f9-7e0527bf0d27
```

**Expected Payload:**
```json
{
  "runId": "uuid",
  "newsId": "uuid",
  "newsTitle": "Article headline",
  "formatSpecName": "Carousel",
  "storyboard": {
    "visual_hierarchy": {
      "entry_point": "...",
      "primary_focal_point": "...",
      "flow_direction": "..."
    },
    "slides_or_sections": [
      {
        "slide_number": 1,
        "section_name": "Hook",
        "headline": "...",
        "body_text": "...",
        "visual_description": "...",
        "layout_notes": "..."
      }
    ],
    "design_specs": {
      "color_palette": ["#1E40AF", "#10B981"],
      "typography": "...",
      "icon_style": "..."
    }
  },
  "narrativeStrategy": ["point 1", "point 2"],
  "triggeredAt": "2025-01-30T15:30:00.000Z"
}
```

**Expected Response (JSON with URLs):**
```json
[
  {
    "URL": [
      "https://abivwxmaxgjlhkcgobiz.supabase.co/storage/v1/object/A47/Generation/...",
      "https://abivwxmaxgjlhkcgobiz.supabase.co/storage/v1/object/A47/Generation/...",
      "https://abivwxmaxgjlhkcgobiz.supabase.co/storage/v1/object/A47/Generation/...",
      "https://abivwxmaxgjlhkcgobiz.supabase.co/storage/v1/object/A47/Generation/...",
      "https://abivwxmaxgjlhkcgobiz.supabase.co/storage/v1/object/A47/Generation/..."
    ]
  }
]
```

---

## Integration Progress Log

### Session 1: Initial Setup
- Created plan for n8n webhook integration
- Identified files to create/modify
- Designed payload structure

### Session 2: Implementation
- Created `/src/lib/webhooks/n8n.ts` - webhook utility
- Created `/src/app/api/webhook/n8n-images/route.ts` - API route
- Added JSZip dependency for ZIP extraction
- Implemented format detection (ZIP, PNG, JPEG)

### Session 3: Testing & Refinement
- Tested with real n8n workflow
- Discovered n8n returns PNG directly for some workflows
- Added single image format handling

### Session 4: URL Format Support
- User updated n8n to return Supabase storage URLs
- Updated API route to handle URL arrays directly
- Added support for aggregated URL format: `[{ "URL": ["url1", ...] }]`
- Eliminated need to fetch/convert images (simpler, faster)

### Session 5: UI Gallery
- Added image gallery to Step 7
- Implemented hover overlay with Download/Full Size buttons
- Added "Download All" functionality
- Responsive grid layout (1-3 columns based on count)

### Session 6: Verification
- Tested full flow: Step 1-6 → n8n → 5 images returned
- Confirmed URL format working:
  ```
  [n8n API] Found URL array with 5 items
  [n8n API] Returning 5 image URLs directly
  POST /api/webhook/n8n-images 200 in 203588ms
  ```

---

## Testing Checklist

- [x] API route compiles without errors
- [x] n8n webhook receives payload from real UI flow
- [x] n8n returns 5 image URLs (aggregated format)
- [x] API route parses URLs correctly
- [x] Frontend receives `imageUrls` array
- [x] Images display in Step 7 gallery
- [ ] Download individual images
- [ ] Download all images
- [ ] Test with different n8n response formats (PNG, ZIP)

---

## Known Issues & Notes

1. **n8n empty response for test payloads**: n8n returns empty (size: 0) for curl/test payloads. This is expected - n8n workflow requires full real payloads from the UI flow.

2. **Response time**: Image generation takes 2-3 minutes. The webhook call is blocking, so user waits on Step 6 until images are ready.

3. **CORS**: Direct browser calls to n8n fail due to CORS. The server-side API route solves this.

4. **Supabase storage URLs**: Images are stored in Supabase at:
   ```
   https://abivwxmaxgjlhkcgobiz.supabase.co/storage/v1/object/A47/Generation/
   ```

---

## Future Improvements

1. **Non-blocking webhook**: Make image generation fire-and-forget, poll for completion
2. **Environment variable**: Move webhook URL to `.env.local`
3. **Error UI**: Show user-friendly error if image generation fails
4. **Retry logic**: Automatic retry on transient failures
5. **Progress indicator**: Show generation progress during wait

---

## Dependencies Added

```json
{
  "jszip": "^3.10.1"
}
```

Used for extracting images from ZIP files (when n8n returns ZIP format).

---

## Related Files

- `/src/components/wizard/Step6ReviewStoryboard.tsx` - Triggers webhook on "Approve"
- `/src/components/wizard/ContentWizard.tsx` - Manages `generatedImages` state
- `/src/types/database.ts` - `GraphicStructure` type definition
