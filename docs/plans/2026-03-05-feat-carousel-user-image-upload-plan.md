---
title: "feat: Carousel User Image Upload"
type: feat
status: completed
date: 2026-03-05
brainstorm: docs/brainstorms/2026-03-05-carousel-user-image-upload-brainstorm.md
---

# feat: Carousel User Image Upload

## Overview

Add an "Upload Your Own" tab to the existing `SeedreamImageField` component so users can upload their own images for carousel slides. The uploaded image flows through the same `onImageSelect(url)` callback as AI-generated images, keeping the downstream flow (re-render, text-free BG, live text mode) unchanged.

## Problem Statement

Users can only get slide images via AI generation (Seedream). They cannot use their own photos, brand assets, or specific images from the news story. This limits creative control and forces reliance on AI-generated images that may not match the story.

## Proposed Solution

Add a third tab to `SeedreamImageField` with a click-to-browse + drag-and-drop upload zone. A new API route handles the server-side upload to the existing `ai-generated-images` Supabase bucket.

## Technical Approach

### Key Decisions (from brainstorm)

| Decision | Choice |
|----------|--------|
| UI location | 3rd tab in SeedreamImageField |
| Storage | `ai-generated-images` bucket, `uploads/{userId8}_{timestamp}.{ext}` prefix |
| Limits | 5MB max, JPEG/PNG/WebP |
| Cropping | None (ComfyUI handles scaling) |
| Supabase client | `createServiceClient()` (matches generate-image route for same bucket) |
| Rate limiting | None initially (uploads are cheap; add if abuse detected) |
| HEIC | Reject with helpful error message |
| Progress UI | Simple spinner (matches existing patterns) |
| Upload history | None — show last uploaded image as preview only |

### Architecture

```
User drops/selects image file
    ↓
Client-side validation (type, size)
    ↓
POST /api/carousel/upload-image (FormData)
    ↓
Server: auth check → validate → upload to Supabase
    ↓
Returns { image_url: publicUrl }
    ↓
onImageSelect(url) → same flow as AI generation
    ↓
slide.content.image_url updated → text-free BG cache cleared → canvas refreshes
```

## Implementation Phases

### Phase 1: API Route

Create `src/app/api/carousel/upload-image/route.ts`

- [x] Auth check via `createClient()` for user identity
- [x] Parse FormData, get `file` field
- [x] Validate file type: `image/jpeg`, `image/png`, `image/webp` — reject others with specific error (mention HEIC conversion for iPhone users)
- [x] Validate file size: `<= 5 * 1024 * 1024` bytes
- [x] Convert to `Uint8Array` via `arrayBuffer()`
- [x] Upload to `ai-generated-images` bucket via `createServiceClient()` at path `uploads/{userId8}_{timestamp}.{ext}`
- [x] Get public URL via `getPublicUrl()`
- [x] Return `{ image_url: publicUrl }`
- [x] Handle errors: 401 (unauth), 400 (bad file), 500 (upload failed)

**Reference pattern:** `src/app/api/brand-kit/avatar/route.ts` (FormData → validate → Supabase upload → return URL)

**Reference pattern:** `src/app/api/generate-image/route.ts` (same bucket, `createServiceClient()`, public URL return)

### Phase 2: SeedreamImageField Upload Tab

Modify `src/components/carousel/SeedreamImageField.tsx`

- [x] Add state: `isUploading`, `uploadError`, `uploadedPreviewUrl`
- [x] Add third tab: "Upload Your Own" with `Upload` icon from lucide-react
- [x] Tab content: drop zone with hidden `<input type="file">` (Pattern A from `BrandKitAvatar.tsx`)
- [x] `accept="image/jpeg,image/png,image/webp"` on the file input
- [x] Click-to-browse: click on drop zone triggers file input click
- [x] Drag-and-drop: `onDragOver`, `onDragLeave`, `onDrop` handlers (Pattern B from `DocumentUploadZone.tsx`)
- [x] Client-side validation before upload: check file.type and file.size, show inline error
- [x] Upload handler: `POST /api/carousel/upload-image` with FormData
- [x] Loading state: spinner inside drop zone during upload
- [x] Success: set `uploadedPreviewUrl`, call `onImageSelect(url)`
- [x] Error: show error message inline (red banner matching existing pattern)
- [x] Show uploaded image preview thumbnail after success
- [x] Format hint text: "JPEG, PNG, or WebP — max 5 MB"

**Visual states for drop zone:**
1. Default: dashed border, icon + "Drop image here or click to browse"
2. Drag hover: highlighted border (`border-primary bg-primary/5`)
3. Uploading: spinner + "Uploading..."
4. Success: thumbnail preview of uploaded image
5. Error: red error message

### Phase 3: Verify Downstream Compatibility

No code changes expected — just verification:

- [x] Verify `handleFieldChange('image_url', url)` in `CarouselEditor.tsx` correctly clears text-free BG cache
- [x] Verify `save-overrides` route persists `content.image_url` when user saves
- [x] Verify re-render sends the uploaded image URL to VPS ComfyUI
- [x] Verify the `SlideEditModal.tsx` also works (same `SeedreamImageField` component, different parent callback)

## Acceptance Criteria

- [ ] "Upload Your Own" tab appears in SeedreamImageField when slide requires image
- [ ] Users can click to browse or drag-and-drop an image file
- [ ] JPEG, PNG, WebP accepted; other formats rejected with clear error message
- [ ] Files over 5MB rejected with clear error message
- [ ] Uploaded image appears in "Current Image" tab after upload
- [ ] Re-render slide uses the uploaded image
- [ ] Text-free BG mode works with uploaded images (live text editing)
- [ ] Upload persists after save (survives page reload)
- [ ] Works in both PropertiesPanel and SlideEditModal contexts

## Files to Create/Modify

| File | Action | Description |
|------|--------|-------------|
| `src/app/api/carousel/upload-image/route.ts` | **Create** | FormData upload → Supabase → return public URL |
| `src/components/carousel/SeedreamImageField.tsx` | **Modify** | Add "Upload Your Own" tab with drop zone |

## References

- **Upload pattern:** [BrandKitAvatar.tsx](src/components/brand-kit/BrandKitAvatar.tsx) — hidden input + button
- **Drop zone pattern:** [DocumentUploadZone.tsx](src/components/rag/DocumentUploadZone.tsx) — drag-and-drop
- **Same bucket upload:** [generate-image route](src/app/api/generate-image/route.ts) — `ai-generated-images` bucket, `createServiceClient()`
- **FormData gotcha:** `docs/solutions/logic-errors/heygen-formdata-empty-strings-silent-failure.md` — never use `value || ''` for required fields
- **Brainstorm:** `docs/brainstorms/2026-03-05-carousel-user-image-upload-brainstorm.md`
