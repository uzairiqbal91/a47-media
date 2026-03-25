---
title: AI Image Studio — BytePlus Seedream 5.0 Integration
date: 2026-03-17
category: integration-issues
tags:
  - byteplus-seedream
  - image-generation
  - image-to-image
  - batch-processing
  - rate-limiting
  - concurrency
  - ssrf
  - supabase-storage
severity: N/A
component: ai-images
related_files:
  - src/app/api/ai-images/route.ts
  - src/app/api/ai-images/[id]/route.ts
  - src/app/api/ai-images/upload-reference/route.ts
  - src/app/dashboard/ai-images/page.tsx
  - src/components/ai-images/AiImageStudio.tsx
  - src/components/ai-images/ImagePromptBar.tsx
  - src/components/ai-images/ImageGrid.tsx
  - src/components/ai-images/ImageCard.tsx
  - src/components/ai-images/ImageLightbox.tsx
  - src/lib/ai/ai-image-models.ts
  - supabase/migrations/20260316_create_ai_image_generations.sql
  - supabase/migrations/20260316_ai_images_storage_policies.sql
---

# AI Image Studio — BytePlus Seedream 5.0 Integration

## Overview

Full-stack text-to-image generation page at `/dashboard/ai-images` using BytePlus Seedream 5.0 Lite (`seedream-5-0-260128`). Gallery-first masonry layout, batch generation (1-4 images), lightbox viewer, image-to-image reference support, per-user concurrency + daily rate limiting. Built for hackathon (Mar 28, ~600 users).

**Branch**: `feat/ai-image-studio`

## Architecture

### Frontend
- **Page**: SSR auth check + initial fetch (`.limit(50)`)
- **AiImageStudio**: Orchestrator with optimistic shimmer placeholders, full refresh after generation
- **ImagePromptBar**: Sticky bar with `forwardRef` + `setPrompt()` for retry. Size/batch dropdowns, advanced options (negative prompt, watermark), reference image upload
- **ImageGrid**: CSS masonry (`columns-2 sm:columns-3 lg:columns-4`)
- **ImageCard**: 3 states — processing (shimmer), failed (retry), completed (hover actions)
- **ImageLightbox**: Full-screen, keyboard nav, download/copy/reference/retry/delete

### Backend
- **POST `/api/ai-images`**: Validate → concurrency check (max 4) → rate limit (20/day) → insert pending rows → parallel `Promise.allSettled()` Seedream calls → download/reupload → update DB
- **GET `/api/ai-images`**: History + remaining daily count
- **DELETE `/api/ai-images/[id]`**: RLS ownership + storage + DB delete
- **POST `/api/ai-images/upload-reference`**: FormData → validate (JPEG/PNG/WebP, 10MB) → Supabase storage

### Database
- **Table**: `ai_image_generations` with RLS (4 policies, all `auth.uid() = publisher_id`)
- **Indexes**: publisher history, rate-limit count, batch grouping
- **Storage**: `ai-generated-images` bucket, public read, user-scoped upload/delete

## Key Implementation Details

### Seedream API Call

```typescript
body: JSON.stringify({
  model: 'seedream-5-0-260128',
  prompt: prompt.trim(),
  size,                    // '2K' | '1024x1024' | '1440x720' | '720x1440'
  response_format: 'url',
  sequential_image_generation: 'disabled',
  stream: false,
  watermark,
  ...(negativePrompt ? { negative_prompt: negativePrompt.trim() } : {}),
  ...(referenceImageUrl ? { image: referenceImageUrl } : {}),
})
```

**Response path**: `data?.data?.[0]?.url` (unlike video's `data.content.video_url`)

### Image-to-Image Reference Flow

1. User uploads via file input → `/api/ai-images/upload-reference` → Supabase `{userId}/ref_{timestamp}.{ext}`
2. URL stored in component state, shown as thumbnail
3. On generate: `reference_image_url` sent in POST body
4. Backend validates URL is from Supabase (SSRF guard via `isAllowedReferenceUrl()`)
5. Passed as `image` field to Seedream API

### Storage Path Pattern

`{publisherId}/{imageId}.{ext}` — e.g. `f4331081-.../ec37a8ee-...jpg`

## Gotchas Found

### 1. API Key Fallback Chain (P1)

**Problem**: Code checked `BYTEPLUS_MODELARK_API_KEY || ARK_API_KEY` but env only had `BYTEPLUS_API_KEY`. Result: 503.

**Fix**: Added `|| process.env.BYTEPLUS_API_KEY` to match the video code pattern:
```typescript
const ARK_API_KEY = process.env.BYTEPLUS_MODELARK_API_KEY || process.env.ARK_API_KEY || process.env.BYTEPLUS_API_KEY
```

### 2. Reference Image Not Passed to API (P1)

**Problem**: `reference_image_url` stored in DB and displayed in UI, but never sent to Seedream API. Image-to-image silently ignored.

**Fix**: Added `referenceImageUrl` param to `generateSingleImage()` and spread as `{ image: referenceImageUrl }` in request body.

**Rule**: When adding API parameters, trace the full path: UI → API route → external API call.

### 3. Merge Conflict Markers After Rebase

**Problem**: Rebasing onto updated `upstream/main` left `<<<<<<< Updated upstream` markers in DashboardHeader.tsx and DashboardNav.tsx. Nav structure had changed (navItems moved to NavSheetContent.tsx).

**Fix**: Resolved conflicts, added AI Images entry to the new NavSheetContent.tsx.

**Rule**: After rebase, always grep for conflict markers before testing.

## Prevention Strategies

### Environment Variable Consistency
- Always use three-level fallback chain for BytePlus API keys across all integrations
- Test with each fallback level independently
- Document in CLAUDE.md env vars table

### End-to-End Parameter Tracing
For every new API parameter, verify at three points:
1. Network tab — does browser request include it?
2. Server logs — does backend forward it?
3. External API — does provider receive and process it?

### Merge Safety
```bash
# After rebase, check for conflict markers
grep -rn "<<<<<<< " src/ --include="*.ts" --include="*.tsx"
```

### Intentional Feature Omissions
Document when a feature is deliberately NOT implemented. For AI Images: no global queue (unlike video), because Seedream API is fast (~15s) with no documented concurrent limit.

## Related Documentation

- `docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md` — P1/P2 checklist (maxDuration, RLS, stale cleanup)
- `docs/solutions/security-issues/ai-video-api-concurrency-rate-limiting.md` — DB-backed concurrency pattern
- `docs/solutions/integration-issues/byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md` — SSRF allowlist strategy
- `docs/solutions/integration-issues/byteplus-queue-buffer-concurrent-limit-management.md` — Global queue (video-only)

## Configuration

| Variable | Default | Purpose |
|----------|---------|---------|
| `BYTEPLUS_MODELARK_API_KEY` | — | Primary Seedream API key (falls back to `ARK_API_KEY`, then `BYTEPLUS_API_KEY`) |
| `MAX_USER_CONCURRENT_IMAGES` | 4 | Per-user concurrent generation limit |
| `MAX_DAILY_GENERATIONS` | 20 | Daily rate limit (constant in `ai-image-models.ts`) |

## Testing Checklist

- [x] Single image generation → completed + public URL
- [x] Batch (2-4) → parallel processing
- [x] Reference image upload + use in generation
- [x] Negative prompt + watermark → passed to API
- [x] Concurrency limit (max 4) → 429
- [x] Daily rate limit (max 20) → 429
- [x] Delete → storage + DB removed
- [x] Retry → prompt refilled, lightbox closed
- [x] Lightbox keyboard nav
- [x] RLS → users only see own images
- [x] SSRF → reference URL validated, CDN URL validated
