---
title: "feat: Add Seedance 1.5 Reference Image Support"
type: feat
status: completed
date: 2026-03-16
---

# feat: Add Seedance 1.5 Reference Image Support

Add an optional "reference image" upload to the AI Video Generator. The image influences video style/subject without constraining start or end frames — sent to BytePlus API as an image content item **without a `role` field**.

**Brainstorm**: `docs/brainstorms/2026-03-16-seedance-reference-image-brainstorm.md`

## Acceptance Criteria

- [x] User can upload a reference image via a third `FrameUploadSlot` in the form
- [x] Reference image is validated server-side with `isValidFrameUrl()`
- [x] `submitSeedanceJob()` sends reference image in content array without `role` field
- [x] Queue drain (`drainPendingJobs`) passes `referenceImageUrl` through to provider
- [x] DELETE handler cleans up reference image from Supabase storage
- [x] Retry ("Try Again") prefills the reference image from failed video's options
- [x] Submit button disabled while reference image is uploading
- [x] Server rejects `lastFrameUrl` without `firstFrameUrl` with a clear 400 error
- [x] `npm run build` passes

## Implementation Checklist

All changes follow the established first/last frame pattern exactly.

### 1. Type interfaces

#### `src/lib/ai/ai-video-providers.ts` — SeedanceOptions (line 36-45)

- [x] Add `referenceImageUrl?: string` to `SeedanceOptions` interface

#### `src/lib/ai/ai-video-models.ts` — SeedanceFormOptions (line 68-76)

- [x] Add `referenceImageUrl?: string` to `SeedanceFormOptions` interface

### 2. Provider — content array

#### `src/lib/ai/ai-video-providers.ts` — submitSeedanceJob (lines 71-83)

- [x] Add reference image to content array **before** frame images, **without** `role`:

```typescript
// Reference image — no role field (influences style/subject)
if (options.referenceImageUrl) {
  content.push({ type: 'image_url', image_url: { url: options.referenceImageUrl } })
}
```

Insert before the `firstFrameUrl` block (line 74). Order: reference → first_frame → last_frame → text.

### 3. POST handler — validation & passthrough

#### `src/app/api/ai-videos/route.ts`

- [x] Extract `referenceImageUrl` from `safeOptions` (after line 141):

```typescript
const referenceImageUrl = (typeof safeOptions.referenceImageUrl === 'string' && safeOptions.referenceImageUrl) || undefined
```

- [x] Add to validation block (line 143-145) — include `referenceImageUrl` in the `isValidFrameUrl` check
- [x] Add server-side validation: reject `lastFrameUrl` without `firstFrameUrl` with 400 error
- [x] Pass `referenceImageUrl` to `seedanceOpts` (after line 248)

### 4. Queue drain — passthrough

#### `src/lib/ai/drain-pending-jobs.ts` (after line 93)

- [x] Add extraction block for `referenceImageUrl`:

```typescript
if (typeof opts.referenceImageUrl === 'string' && opts.referenceImageUrl) {
  seedanceOpts.referenceImageUrl = opts.referenceImageUrl
}
```

### 5. DELETE handler — cleanup

#### `src/app/api/ai-videos/[id]/route.ts` (line 228)

- [x] Add `'referenceImageUrl'` to the cleanup loop:

```typescript
for (const key of ['firstFrameUrl', 'lastFrameUrl', 'referenceImageUrl'] as const) {
```

### 6. Frontend — form state & UI

#### `src/components/ai-videos/VideoGeneratorForm.tsx`

- [x] Add state: `referenceImageUrl` / `setReferenceImageUrl` / `isUploadingRef` / `setIsUploadingRef` (after line 139)
- [x] Extend `handleFrameUpload` to accept `'reference'` slot (or add separate handler)
- [x] Add prefill in `useEffect` (after line 161):

```typescript
if (prefillData.options?.referenceImageUrl) setReferenceImageUrl(prefillData.options.referenceImageUrl as string)
```

- [x] Include `referenceImageUrl` in submit payload `options` (line ~200)
- [x] Reset `referenceImageUrl` and `isUploadingRef` after submit (line ~210)
- [x] Add `isUploadingRef` to submit button disabled condition (line ~369)
- [x] Add third `FrameUploadSlot` with label "Reference" and helper text "Influences visual style and subject"
- [x] Place reference slot visually separated from first/last frame slots (above or below with distinct label)

### 7. Build verification

- [x] `npm run build` passes clean

## Files Changed Summary

| File | Change |
|------|--------|
| `src/lib/ai/ai-video-providers.ts` | Add `referenceImageUrl` to interface + content array |
| `src/lib/ai/ai-video-models.ts` | Add `referenceImageUrl` to `SeedanceFormOptions` |
| `src/app/api/ai-videos/route.ts` | Extract, validate, pass through `referenceImageUrl`; reject last-frame-without-first |
| `src/lib/ai/drain-pending-jobs.ts` | Extract `referenceImageUrl` from stored options |
| `src/app/api/ai-videos/[id]/route.ts` | Add to cleanup loop in DELETE handler |
| `src/components/ai-videos/VideoGeneratorForm.tsx` | New state, upload slot, prefill, reset, disabled guard |

## What Does NOT Change

- Upload endpoint (`upload-frame/route.ts`) — generic, already handles any image
- Credit billing — reference images don't affect cost
- Database schema — stored in existing `options` JSONB
- Webhook handler — no change to completion flow
- Queue system — reference image is just another option in the payload
- Polling handler — no change needed

## References

- Brainstorm: `docs/brainstorms/2026-03-16-seedance-reference-image-brainstorm.md`
- API test results: 11 curl tests documented in brainstorm
- Existing frame pattern: `VideoGeneratorForm.tsx:136-139` (state), `route.ts:140-145` (validation), `[id]/route.ts:224-238` (cleanup)
- SSRF protection: `ai-video-providers.ts:20-27` (`isAllowedVideoUrl`), `route.ts:26-29` (`isValidFrameUrl`)
- Related PR: #119 (queue system, still open)
