# Brainstorm: User Image Upload for Carousel Slides

**Date**: 2026-03-05
**Status**: ready-for-plan

## What We're Building

A third tab ("Upload Your Own") in the existing `SeedreamImageField` component that lets users upload their own image to replace the AI-generated or current slide image. The uploaded image flows through the same `onImageSelect(url)` callback as AI-generated images, so the rest of the carousel editor (re-render, text-free BG fetch, live text mode) works identically.

## Why This Approach

The SeedreamImageField already has a two-tab pattern (Current Image | Generate with AI) with a clean `onImageSelect` callback. Adding a third tab is the simplest path — no new components, no new data flow, just a new upload mechanism that produces a URL.

Users need this because:
- AI-generated images don't always match the story
- News articles often have specific photos the user wants to use
- Brand teams have their own asset libraries

## Key Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| UI location | 3rd tab in SeedreamImageField | Reuses existing component, same callback pattern |
| Storage bucket | `ai-generated-images` (existing) | No new bucket/RLS needed; use `uploads/` path prefix to distinguish |
| File path convention | `uploads/{userId8}_{timestamp}.{ext}` | Matches existing `gen_{userId8}_{timestamp}.{ext}` pattern |
| File limits | 5MB max, JPEG/PNG/WebP | Same as avatar uploads, covers all practical use cases |
| Image editing | None (upload as-is) | ComfyUI handles compositing/scaling; YAGNI on cropping |
| API route | `POST /api/carousel/upload-image` | FormData upload, returns public URL |
| Auth | User client (RLS) via `createClient()` | User-initiated upload, standard auth pattern |

## Implementation Shape

### New API Route: `/api/carousel/upload-image`
- Accept FormData with `file` field
- Validate: auth, file type (jpeg/png/webp), file size (<=5MB)
- Upload to `ai-generated-images` bucket at `uploads/{userId8}_{timestamp}.{ext}`
- Return `{ image_url: publicUrl }`

### SeedreamImageField Changes
- Add third tab: "Upload Your Own"
- Hidden `<input type="file">` with click-to-browse (Pattern A from codebase)
- Upload state: idle → uploading (spinner) → done (show preview)
- On success: call `onImageSelect(url)` — same as AI generation
- Show uploaded image preview with option to re-upload
- Client-side validation: file type + size before sending

### Data Flow (unchanged downstream)
1. User uploads image → API returns Supabase public URL
2. `onImageSelect(url)` updates `slide.content.image_url` in state
3. Text-free BG cache is cleared (existing `handleFieldChange` logic)
4. Re-render button sends new image_url to VPS ComfyUI
5. Save-overrides persists to DB (existing flow)

## Open Questions

_None — all decisions resolved during brainstorming._
