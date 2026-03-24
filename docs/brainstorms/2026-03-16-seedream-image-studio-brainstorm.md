# Brainstorm: Seedream 5.0 Lite AI Image Studio

**Date:** 2026-03-16
**Status:** Draft
**Context:** Hackathon feature (Mar 28, ~600 users)

---

## What We're Building

A standalone AI image generation studio at `/dashboard/ai-images` powered by BytePlus Seedream 5.0 Lite. Gallery-first layout with a sticky prompt bar, masonry image grid, full lightbox viewer, and batch generation (1-4 images per prompt).

## Why This Approach

- **Gallery-first layout** — images are visual content; maximizing the grid gives users the best browsing experience and makes the tool feel more like a creative studio than a form
- **Seedream 5.0 Lite** — same BytePlus API shape as existing 4.5 endpoint (model ID: `seedream-5-0-260128`), minimal backend changes
- **Reuse existing patterns** — SSRF guard, Supabase re-upload, rate limiting all carry over from `/api/generate-image`

## Key Decisions

### 1. Layout: Gallery-First with Sticky Prompt Bar

```
┌─────────────────────────────────────────────────────┐
│  ┌─────────────────────────────────────────────────┐│
│  │ [Prompt textarea]  [Size ▾] [1-4 ▾] [Generate] ││
│  │ ▸ Advanced options                              ││
│  └─────────────────────────────────────────────────┘│
│                                                     │
│  ┌─────┐ ┌───────┐ ┌─────┐ ┌───────┐               │
│  │     │ │       │ │     │ │       │               │
│  │     │ │       │ │     │ │       │               │
│  └─────┘ │       │ └─────┘ │       │               │
│  ┌───────┘───────┘ ┌─────┐ └───────┘               │
│  │       │ ┌─────┐ │     │ ┌─────┐                 │
│  │       │ │     │ │     │ │     │                 │
│  └───────┘ └─────┘ └─────┘ └─────┘                 │
└─────────────────────────────────────────────────────┘
```

- **Sticky prompt bar** at top (always visible while scrolling)
- **Masonry grid** below — varying heights based on image aspect ratio
- **Responsive**: 4 columns desktop, 3 tablet, 2 mobile
- Newly generated images appear at top with a fade-in animation
- Loading state: shimmer placeholder cards in grid while generating

### 2. Prompt Bar Design

- Expandable textarea (auto-grows, max 3 lines visible)
- **Size dropdown**: Square (1024x1024), Landscape (1440x720), Portrait (720x1440), 2K (default)
- **Batch dropdown**: 1, 2, 3, or 4 images
- **Generate button** with remaining quota badge (e.g., "Generate · 18 left")
- **Collapsible "Advanced options"** accordion:
  - Negative prompt textarea
  - Watermark toggle (default off)

### 3. Image Grid Cards

Each card shows:
- Generated image (lazy loaded, blur-up placeholder)
- Hover overlay with quick actions: Download, Delete, Retry
- Shimmer animation while generating (like AI Videos `InProgressRow`)
- Failed state: red tint overlay with error + retry button

### 4. Full Lightbox

Click any image to open:
- Full-screen dark overlay
- Large image centered
- Prompt text displayed below
- Action bar: Download, Copy URL, Delete, Retry (re-fills prompt bar), Use as Reference
- Left/right arrow navigation between images
- Keyboard: Esc to close, arrow keys to navigate
- Swipe on mobile

### 5. Batch Generation

- 1-4 images per prompt (dropdown in prompt bar)
- Each image = 1 API call to Seedream (sequential or parallel TBD)
- Each image = 1 count toward 20/day rate limit
- Batch of 4 = 4 shimmer cards appear simultaneously
- Each resolves independently (some may fail while others succeed)

### 6. API & Backend

- **Model upgrade**: `seedream-5-0-260128` (was `seedream-4-5-251128`)
- **Same endpoint**: `https://ark.ap-southeast.bytepluses.com/api/v3/images/generations`
- **Same API key**: `BYTEPLUS_MODELARK_API_KEY`
- **Same SSRF guard + Supabase re-upload pattern**
- **Rate limit**: 20/day per user (in-memory, same as current)
- **New**: Accept `size`, `count`, `negative_prompt` from request body
- **New**: Return array of image results for batch

### 7. Storage

- Reuse `ai-generated-images` Supabase bucket
- Path: `gen_{userId}_{timestamp}_{index}.{ext}` (index for batch)
- **DB table**: `ai_image_generations` (id, publisher_id, prompt, negative_prompt, size, status, image_url, reference_image_url, batch_id, credit_cost, error_message, created_at) with RLS on publisher_id
- History loaded from DB with prompt search/filter capability

### 8. Navigation

- Add "AI Images" to sidebar nav (between "AI Videos" and "Help")
- Icon: `ImageIcon` from lucide-react
- Route: `/dashboard/ai-images`

## Resolved Questions

1. **DB table** — Use `ai_image_generations` table (like `ai_video_generations`). Stores prompt, size, status, image_url. Enables search/filter by prompt, proper history with metadata.
2. **Parallel batch** — Fire all API calls concurrently with `Promise.allSettled()`. Each image resolves independently in the grid (some may fail while others succeed). Check BytePlus docs for concurrent limits.
3. **Include image-to-image** — "Use as Reference" is in scope. Upload a reference image → send to Seedream API for guided generation. Adds a reference image upload zone to the prompt bar (optional).

## Out of Scope (Hackathon)

- Image editing / inpainting
- Style presets / prompt templates
- Sharing / public gallery
- Integration with carousel editor (future)
- Credit-based billing (keeping flat 20/day for simplicity)
