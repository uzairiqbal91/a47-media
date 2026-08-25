---
title: AI video error messaging — actionable errors for editors
type: ui_bug
status: solved
date: 2026-04-17
component: /dashboard/ai-videos
tags: [ai-videos, error-handling, ux, seedance, byteplus]
---

# AI Video Error Messaging Improvements

## Problem

Editors saw cryptic or generic errors when video generation failed:
- "Content policy violation" for face rejections (misleading — editors thought their content was inappropriate)
- No 413 handling — oversized uploads failed silently or showed "Upload failed"
- "Generation failed" catch-all with no actionable suggestion
- Refine button visible but feature not ready for users

## Solution

### 1. Face rejection separated from content policy

**Before**: `InputImageSensitiveContentDetected` → "Content policy violation"
**After**: → "Real faces not supported" + "Seedance 2.0 does not allow real human faces in reference uploads. Use illustrated, cartoon, or non-photorealistic images instead."

Added as a separate category in `video-error-categories.ts` BEFORE the generic content policy match. Pattern order matters — face-specific patterns (`sensitivecontent`, `privacyinformation`, `real person face`) must match first.

### 2. 413 file size errors caught

Added explicit `res.status === 413` checks in:
- `ReferenceUploadZone.tsx` — image, audio, and video upload paths
- `VideoGeneratorForm.tsx` — first/last frame image upload
- `AiVideoStudio.tsx` — main submit handler

Each shows the actual file size vs the limit: "Image too large (6.2MB). Maximum is 4MB."

### 3. Improved error suggestions

Every category now has an actionable next step instead of generic "Try again":

| Category | Old suggestion | New suggestion |
|---|---|---|
| Content policy | "Try rephrasing — avoid restricted subjects." | "Remove any violence, nudity, or copyrighted characters and try again." |
| Timeout | "Try a simpler prompt or shorter duration." | "Try a shorter duration (5s), simpler scene, or switch to a different model." |
| Model unavailable | "Try a different model." | "Switch to Wan 2.7 T2V or another available model." |
| Download error | "Please try again." | "Re-upload your reference and try again." |
| Catch-all | "Try again or simplify your prompt." | "Something went wrong. Try a different prompt/model." |

### 4. New categories added

- **Real faces not supported** — Seedance 2.0 face detection
- **Invalid resolution** — reference video pixel count out of range
- **Reference file expired** — CDN URL expired before download
- **File too large** — 413 / payload too large errors

### 5. Refine button hidden

`{false && ...}` gate in `VideoLightbox.tsx` — code preserved, button not rendered. Re-enable by removing the `false &&`.

## Files Changed

- `src/lib/ai/video-error-categories.ts` — new categories, improved suggestions
- `src/components/ai-videos/ReferenceUploadZone.tsx` — 413 catches on all upload paths
- `src/components/ai-videos/VideoGeneratorForm.tsx` — 413 catch on frame upload
- `src/components/ai-videos/AiVideoStudio.tsx` — 413 catch on submit
- `src/components/ai-videos/VideoLightbox.tsx` — hidden refine button
- `src/app/api/ai-videos/route.ts` — updated face rejection error message

## Key Gotcha

Pattern order in `video-error-categories.ts` matters. Face rejection patterns contain "sensitive" which would also match the content policy category. Face category MUST come first in the array.
