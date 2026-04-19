---
title: "fix: AI video error messaging — clear, actionable errors for editors"
type: fix
status: active
date: 2026-04-17
brainstorm: docs/brainstorms/2026-04-17-ai-video-error-messaging-brainstorm.md
---

# fix: AI Video Error Messaging

Improve error messages so editors understand what went wrong and what to change. Fix file size 413 errors, face rejection messaging, silent failures, and generic catch-alls.

## Implementation

### 1. Fix file size 413 errors

**Problem**: Supabase and Vercel reject oversized uploads with 413, but the user sees a generic error or nothing.

#### `ReferenceUploadZone.tsx` — catch signed URL upload failures

The signed URL upload to Supabase can fail with 413 if file exceeds bucket limit. Currently not caught with a user-friendly message.

```typescript
// After the signed URL upload call, check for 413:
if (uploadError) {
  if (uploadError.message?.includes('413') || uploadError.statusCode === 413) {
    toast.error('File too large', {
      description: `Your file is ${(file.size / 1024 / 1024).toFixed(1)}MB. Maximum is ${MAX_VIDEO_SIZE / 1024 / 1024}MB.`
    })
  } else {
    toast.error('Upload failed', { description: uploadError.message })
  }
}
```

#### `VideoGeneratorForm.tsx` — catch image upload 413

Direct image uploads to the API route can hit Vercel's 4.5MB limit.

```typescript
// When fetch to /api/ai-videos returns 413:
if (res.status === 413) {
  toast.error('Image too large for upload', {
    description: 'Maximum image size is 4MB. Resize or compress the image and try again.'
  })
  return
}
```

**Files**: `src/components/ai-videos/ReferenceUploadZone.tsx`, `src/components/ai-videos/VideoGeneratorForm.tsx`

### 2. Separate face rejection from content policy

**Problem**: `InputImageSensitiveContentDetected` shows as "Content policy violation" — editors think their content is inappropriate when it's just real faces.

#### `video-error-categories.ts` — add face-specific category

Add a new category BEFORE the generic content policy match:

```typescript
// Add before the existing content policy pattern:
{
  patterns: ['face', 'sensitive content detected', 'privacy', 'PrivacyInformation', 'real person'],
  label: 'Real faces not supported',
  suggestion: 'Reference mode doesn\'t support real person photos. Use first & last frame mode instead, or use illustrated/non-photorealistic images.'
}
```

#### `route.ts` — improve BytePlus error translation

In `src/app/api/ai-videos/route.ts` (lines 574-580), the existing translations for `InputImageSensitiveContentDetected` already have a decent message. Ensure it propagates to the DB `error_message` field so `categorizeVideoError()` can match it.

**Files**: `src/lib/ai/video-error-categories.ts`, `src/app/api/ai-videos/route.ts`

### 3. Add raw error detail to failed video cards

**Problem**: "Generation failed" tells editors nothing. Ken needs to see the raw error to diagnose.

#### `VideoLightbox.tsx` — add collapsible technical detail

In the `FailedView` component, add a collapsible section showing `video.error_message` raw:

```tsx
{video.error_message && (
  <details className="mt-3 text-left">
    <summary className="text-xs text-muted-foreground cursor-pointer hover:text-foreground">
      Technical details
    </summary>
    <p className="mt-1 text-xs font-mono text-muted-foreground bg-muted/50 rounded p-2 break-all">
      {video.error_message}
    </p>
  </details>
)}
```

**Files**: `src/components/ai-videos/VideoLightbox.tsx`

### 4. Audit and fix silent failures

**Problem**: Some error paths don't show any toast.

Check these paths:
- [ ] `ReferenceUploadZone.tsx` — all `catch` blocks have `toast.error()`
- [ ] `VideoGeneratorForm.tsx` — all `catch` blocks have `toast.error()`
- [ ] `AiVideoStudio.tsx` — the main submit handler catches all non-2xx responses
- [ ] Polling timeout in `useEffect` — ensure `toast.error()` fires on timeout

**Files**: `src/components/ai-videos/ReferenceUploadZone.tsx`, `src/components/ai-videos/VideoGeneratorForm.tsx`, `src/components/ai-videos/AiVideoStudio.tsx`

### 5. Improve categorizeVideoError suggestions

**Problem**: Suggestions like "Try again" don't help. Make them actionable.

Update `video-error-categories.ts`:

| Current suggestion | Improved suggestion |
|---|---|
| "Try rephrasing — avoid restricted subjects." | "Your prompt or reference image was flagged. Remove any violence, nudity, or copyrighted characters and try again." |
| "Try a simpler prompt or shorter duration." | "Generation took too long. Try a shorter duration (5s), simpler scene, or switch to a different model." |
| "Please try again." (expired) | "This job expired before completing. Try again — if it keeps happening, try a shorter duration." |
| "Try a different model." | "This model is currently unavailable. Switch to Wan 2.7 T2V or another available model." |
| "Please try again." (download error) | "A reference file couldn't be downloaded (URL may have expired). Re-upload your reference and try again." |
| "Try again or simplify your prompt." (catch-all) | "Something went wrong. Check the technical details below, or try a different prompt/model." |

**Files**: `src/lib/ai/video-error-categories.ts`

## Acceptance Criteria

- [ ] File >50MB upload shows "File too large. Your file: XMB. Maximum: 50MB."
- [ ] Image >4MB direct upload shows "Image too large" with size info
- [ ] Face rejection shows "Real faces not supported" (not "Content policy violation")
- [ ] Failed video lightbox shows collapsible "Technical details" with raw error
- [ ] All upload catch blocks have visible toast.error()
- [ ] Every error suggestion tells the user a concrete next step
- [ ] No silent failures on any upload or generation path

## Files to Change

| File | Change |
|---|---|
| `src/lib/ai/video-error-categories.ts` | Add face category, improve suggestions |
| `src/components/ai-videos/VideoLightbox.tsx` | Add collapsible technical details |
| `src/components/ai-videos/ReferenceUploadZone.tsx` | Catch 413, audit silent failures |
| `src/components/ai-videos/VideoGeneratorForm.tsx` | Catch 413 on image upload |
| `src/components/ai-videos/AiVideoStudio.tsx` | Audit error paths |
| `src/app/api/ai-videos/route.ts` | Ensure error messages propagate |

## References

- Brainstorm: `docs/brainstorms/2026-04-17-ai-video-error-messaging-brainstorm.md`
- Error categories: `src/lib/ai/video-error-categories.ts`
- BytePlus error codes: `src/app/api/ai-videos/route.ts:574-580`
- DashScope error codes: `src/lib/ai/dashscope-video-provider.ts:79-90`
- CLAUDE.md AI Videos section
