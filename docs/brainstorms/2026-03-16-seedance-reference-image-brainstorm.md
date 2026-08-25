---
title: Seedance 1.5 Reference Image Support
type: feat
date: 2026-03-16
status: brainstorm
---

# Seedance 1.5 Reference Image Support

## What We're Building

Add an optional "reference image" upload to the AI Video Generator that influences the video's visual style and subject without constraining the start or end frame. This uses an undocumented but working Seedance 1.5 API feature where an image sent **without a `role` field** acts as a visual reference/influence.

## Why This Approach

### API Test Results (March 16, 2026)

We ran 11 curl tests against the BytePlus Seedance 1.5 API to map valid image role configurations:

| Test | Image Configuration | Result |
|------|-------------------|--------|
| 1 | `role: "reference_image"` | Rejected — "r2v does not support model seedance-1-5-pro" |
| 2 | `role: "subject"` | Rejected — "invalid role specified for image content" |
| 3 | **No role (omitted)** | **Accepted** — video succeeded |
| 4 | `role: "style"` | Rejected — "invalid role" |
| 5 | **No role + first_frame** | **Accepted** — video succeeded |
| 6 | Two no-role images | Rejected — "at most one image content with unspecified role" |
| 7 | `first_frame` only | Accepted |
| 8 | `last_frame` only | Rejected — "last frame cannot be mixed with first frame or reference image" |
| 9 | Text only (baseline) | Accepted |
| 10 | `first_frame` + `last_frame` | Accepted |
| 11 | `last_frame` only (re-test) | Rejected (same error as test 8) |

### Discovered API Constraints

1. **Max 1 no-role image** per request
2. **No-role image can combine** with `first_frame` and/or `first_frame` + `last_frame`
3. **`last_frame` requires `first_frame`** — cannot be used alone
4. **Valid roles for Seedance 1.5**: `first_frame`, `last_frame`, and omitted (no role)
5. **Invalid roles**: `reference_image`, `subject`, `style` (these are for other models like Seedance 1.0 Lite / 2.0)

### Why No-Role Over Named Roles

- `reference_image`, `subject`, `style` are all rejected by Seedance 1.5
- The no-role approach is the only working method for reference images on this model
- Visual comparison of test videos confirmed the no-role image influences the output's visual style and subject matter

## Key Decisions

### 1. Reuse existing upload infrastructure

The existing `upload-frame` endpoint and `FrameUploadSlot` component handle everything needed:
- Same 4MB limit, same MIME types (JPEG/PNG/WebP), same magic byte validation
- Same storage path pattern: `{user_id}/uploads/{timestamp}.{ext}` in `ai_videos` bucket
- Same SSRF validation via `isValidFrameUrl()`

No new API routes or storage buckets needed.

### 2. Backend: Add `referenceImageUrl` to `SeedanceOptions`

**File**: `src/lib/ai/ai-video-providers.ts`

Add optional field to `SeedanceOptions` interface:

```typescript
referenceImageUrl?: string  // optional — influences style/subject without constraining frames
```

In `submitSeedanceJob()`, push reference image to content array **before** frame images, **without** a `role` field:

```typescript
if (options.referenceImageUrl) {
  content.push({ type: 'image_url', image_url: { url: options.referenceImageUrl } })
}
```

BytePlus convention: images before text in the content array. Order: reference → first_frame → last_frame → text.

### 3. Frontend: Third upload slot

**File**: `src/components/ai-videos/VideoGeneratorForm.tsx`

Add a third `FrameUploadSlot` labeled "Reference image" alongside the existing first/last frame slots.

Layout options considered:
- **Option A**: All 3 slots in a row (tight at 380px panel width)
- **Option B**: Reference image above, first/last frame below (chosen — clearer hierarchy)

Reference image is a different concept than frame constraints, so visual separation makes sense.

Helper text: "Influences video style and subject"

### 4. Storage & cleanup on delete

**File**: `src/app/api/ai-videos/[id]/route.ts` (DELETE handler)

The existing cleanup loop at lines 225-238 already handles `firstFrameUrl` and `lastFrameUrl` by checking for `/ai_videos/` in the URL. Add `referenceImageUrl` to the same loop:

```typescript
for (const key of ['firstFrameUrl', 'lastFrameUrl', 'referenceImageUrl'] as const) {
```

### 5. DB: No schema changes

`referenceImageUrl` is stored in the existing `options` JSONB column, same as `firstFrameUrl` and `lastFrameUrl`. No migration needed.

### 6. Form options type

**File**: `src/lib/ai/ai-video-models.ts`

Add `referenceImageUrl?: string` to `SeedanceFormOptions` interface.

### 7. Route handler: Pass through to provider

**File**: `src/app/api/ai-videos/route.ts`

Extract `referenceImageUrl` from `safeOptions` the same way as frame URLs:

```typescript
const referenceImageUrl = (typeof safeOptions.referenceImageUrl === 'string' && safeOptions.referenceImageUrl) || undefined
```

Add validation:
```typescript
if (!isValidFrameUrl(referenceImageUrl, user.id)) {
  return NextResponse.json({ error: 'Reference image URL must be uploaded via the frame upload endpoint' }, { status: 400 })
}
```

Pass to `seedanceOpts`:
```typescript
const seedanceOpts: SeedanceOptions = {
  // ...existing fields
  referenceImageUrl,
}
```

## Open Questions

_None — all questions resolved through API testing._

## What Does NOT Change

- Upload endpoint (`/api/ai-videos/upload-frame`) — reused as-is
- Credit billing — reference images don't affect cost
- SSRF validation — same `isValidFrameUrl()` check
- Video polling/webhook handlers — no change to completion flow
- Queue system — reference image is just another option in the payload
- Database schema — `options` JSONB handles it
