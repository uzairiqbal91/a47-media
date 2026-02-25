---
title: HeyGen Video Save Failure - Silent 400 Error from Empty FormData Fields
date: 2026-02-25
category: logic-errors
severity: high
component: VideoWizardModal
symptoms:
  - Video appears to generate successfully after 10-15 minutes
  - POST /api/videos returns 400 Bad Request
  - Error never shown to user interface
  - Video not persisted to database
  - Closing modal loses generated video permanently
root_cause: "saveVideo() sent empty strings for required FormData fields (avatar, news_id) via `value || ''` pattern, triggering API validation rejection"
tags:
  - video-generation
  - form-validation
  - error-handling
  - heygen-integration
  - silent-failure
status: documented
---

# HeyGen Video Save Failure - Silent 400 Error from Empty FormData Fields

## Problem

After a user waited 10-15 minutes for HeyGen to generate a video, the save to database silently failed with a **400 Bad Request**. The user saw "Video generated successfully!" while the video was never persisted. Closing the modal or navigating away lost the video forever.

**Console errors observed:**
```
POST http://localhost:3000/api/videos 400 (Bad Request)
[VideoWizard] Save error: Error: Failed to save video
```

## Root Cause

Two interconnected bugs:

### 1. Empty strings in FormData for required fields

In `src/components/video/VideoWizardModal.tsx`, the `saveVideo()` function used the `value || ''` pattern:

```typescript
// BEFORE — sends empty string when value is null
formData.append('avatar', wizardData.avatarId || '')   // null → ''
formData.append('news_id', articleId || '')              // null → ''
```

The API route in `src/app/api/videos/route.ts` treated empty strings as falsy:

```typescript
if (!avatar || !platform || !title || !news_id || !videoUrl) {
  return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
}
```

Empty string `''` is falsy in JavaScript, so the check correctly rejected it — but the error message was generic ("Missing required fields") with no indication of which field.

### 2. Silent catch block

The `saveVideo()` catch block only logged to console, never setting any UI state:

```typescript
catch (err) {
  console.error('[VideoWizard] Save error:', err)
  // No UI state update — user sees nothing
}
```

The `GenerateStep` component showed "Video generated successfully!" because the video *did* generate — the save failure was invisible.

## Investigation Steps

1. **Console error** → `POST /api/videos 400` confirmed the save was failing
2. **API route review** → Two 400 paths: missing fields (line 24) or failed video download (line 32)
3. **FormData inspection** → `wizardData.avatarId || ''` sends empty string when `avatarId` is null
4. **Catch block review** → Only `console.error`, no `setSaveError` or user-facing notification

## Solution

### Fix 1: Prevent empty strings and add pre-save validation

```typescript
// AFTER — guard required fields, only append optionals when present
if (!wizardData.avatarId) {
  setSaveError('Missing avatar selection. Please try generating again.')
  return
}

formData.append('avatar', wizardData.avatarId)    // Always has value (guarded above)
formData.append('platform', 'heygen')
formData.append('title', articleTitle || 'Generated Video')
if (articleId) formData.append('news_id', articleId)  // Only append if present
```

### Fix 2: API returns specific missing field names

```typescript
// AFTER — tells you exactly what's missing
const missing: string[] = []
if (!avatar) missing.push('avatar')
if (!platform) missing.push('platform')
if (!title) missing.push('title')
if (!videoUrl) missing.push('video_url')
if (missing.length > 0) {
  return NextResponse.json({ error: `Missing required fields: ${missing.join(', ')}` }, { status: 400 })
}
```

`news_id` was also removed from the required check — videos don't need a linked article.

### Fix 3: Surface save errors to the user

Added `saveError` and `generatedVideoUrl` state so the error banner can show:
- The specific error message from the API
- A "Retry Save" button
- A "Download Now" fallback link (before the HeyGen URL expires)

```typescript
// Error banner in GenerateStep
{saveError && (
  <div className="w-full rounded-lg border border-destructive/20 bg-destructive/5 p-4">
    <p className="text-sm font-medium text-destructive">Save failed</p>
    <p className="text-xs text-muted-foreground">{saveError}</p>
    <Button onClick={onRetrySave}>Retry Save</Button>
    <a href={generatedVideoUrl} download><Button>Download Now</Button></a>
    <p className="text-[10px]">The video link will expire.</p>
  </div>
)}
```

### Fix 4: Close confirmation during generation

```typescript
const handleClose = () => {
  if (generatingVideo || pollingVideo) {
    if (!window.confirm('Your video is still being generated. If you close now, you may lose it.')) {
      return
    }
  }
  // ... cleanup
}
```

### Fix 5: Auto-switch to "My Videos" tab after save

Changed `VideoStudio` Tabs from uncontrolled (`defaultValue`) to controlled (`value` + `onValueChange`), switching to the library tab on successful save.

## Files Modified

| File | Change |
|------|--------|
| `src/app/api/videos/route.ts` | Specific field error messages, `news_id` optional, storage cleanup on delete |
| `src/components/video/VideoWizardModal.tsx` | Pre-save guard, no empty strings, `saveError`/`generatedVideoUrl` state, retry handler, close confirmation |
| `src/components/video/steps/GenerateStep.tsx` | Error banner with Retry Save + Download buttons |
| `src/components/video/VideoStudio.tsx` | Controlled tabs, auto-switch to My Videos |
| `src/components/video/VideoLibraryGrid.tsx` | Delete confirmation dialog |
| `src/types/video.ts` | `VideoRecord.news_id` is now `string \| null` |

## Prevention

### The `value || ''` antipattern

Never use `value || ''` when the receiving API treats empty string as falsy/missing. Instead:
- **Required fields**: Guard with an early return before building the request
- **Optional fields**: Only append when present (`if (value) formData.append(...)`)

### Silent catch blocks

For any user-initiated action (save, submit, generate), the catch block **must** update UI state:

```typescript
// BAD
catch (err) { console.error(err) }

// GOOD
catch (err) {
  console.error('[context]', err)
  setErrorState(err instanceof Error ? err.message : 'Operation failed')
}
```

### API error specificity

Always return which fields are missing, not just "missing required fields". This makes debugging instant for both developers and error-surfacing UI.

### Long-running operation recovery

Operations that take 5+ minutes need:
1. **Save the intermediate result** (video URL) in component state before attempting save
2. **Retry mechanism** — button to re-attempt the save
3. **Download fallback** — direct link to the generated content before URLs expire
4. **Close protection** — confirm dialog when closing during in-progress operations

## Related Documentation

- [HeyGen polling timeout fix](../ui-bugs/heygen-polling-false-timeout-error.md) — Polling cap increased from 5 to 10 minutes
- [Error sanitization patterns](../security-issues/inconsistent-error-sanitization-and-auth-guards.md) — API error response conventions
- [Fire-and-forget architecture](../architecture-decisions/fire-and-forget-hero-image-generation.md) — Async polling pattern used by video generation

## Verification

- TypeScript compilation: `npx tsc --noEmit` passes
- Production build: `npm run build` passes
- All 6 files compile without type errors
