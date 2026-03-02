---
title: Video auto-save stale closure - pollVideoStatus captured outdated saveVideo callback
category: logic-errors
severity: high
components:
  - src/components/video/VideoWizardModal.tsx
  - src/app/api/videos/route.ts
tags:
  - react-hooks
  - stale-closure
  - useCallback
  - auto-save
  - polling
  - heygen
date_resolved: 2026-03-02
symptoms:
  - "Video generated successfully but auto-save fails"
  - "Manual 'Retry Save' button works immediately after auto-save failure"
  - "POST /api/videos 500 Internal Server Error on auto-save"
  - "saveError set to 'Missing avatar selection' despite avatar being selected"
root_cause_summary: pollVideoStatus useCallback had empty dependency array [], capturing stale saveVideo from initial render where wizardData.avatarId was null
related_docs:
  - docs/solutions/logic-errors/heygen-formdata-empty-strings-silent-failure.md
  - docs/solutions/ui-bugs/heygen-polling-false-timeout-error.md
  - docs/solutions/ui-bugs/react-accordion-unmount-aborting-async-content-generation.md
  - docs/solutions/integration-issues/heygen-background-type-color-sent-as-video-url.md
---

# Video Auto-Save Stale Closure: pollVideoStatus Captured Outdated saveVideo

## Problem

After HeyGen completed video generation (2-5 minute polling wait), the automatic save to the database failed. The user saw a "Save failed" banner with a "Retry Save" button. Clicking retry immediately saved the video successfully.

This meant every generated video required an extra manual click to save, and users who closed the modal without retrying would lose their video entirely.

## Investigation

1. Traced the auto-save flow: `pollVideoStatus` detects `status === 'completed'` → calls `saveVideo()`
2. Traced the retry flow: `handleRetrySave` → calls `saveVideo()` — same function, but it works
3. Compared dependency arrays:
   - `pollVideoStatus`: `useCallback(..., [])` — **empty deps**
   - `handleRetrySave`: `useCallback(..., [..., saveVideo])` — **includes saveVideo**
4. Realized `pollVideoStatus` captured the initial `saveVideo` from first render
5. Initial `saveVideo` closed over `DEFAULT_WIZARD_DATA` where `avatarId: null`
6. Guard clause `if (!wizardData.avatarId)` triggered → set `saveError` without calling API

## Root Cause

Classic React **stale closure** bug.

**The dependency chain:**

```
pollVideoStatus (deps: [])
  └── captures saveVideo from FIRST render
        └── captures wizardData from FIRST render
              └── avatarId: null (DEFAULT_WIZARD_DATA)
```

**Timeline:**

1. Component mounts → `pollVideoStatus` created with `[]` deps, captures initial `saveVideo`
2. Initial `saveVideo` closes over `DEFAULT_WIZARD_DATA` where `avatarId: null`
3. User selects avatar → `wizardData.avatarId = 'avatar123'` → new `saveVideo` created
4. User clicks Generate → polling starts (2-5 minutes)
5. HeyGen completes → `pollVideoStatus` calls its **stale** `saveVideo`
6. Stale `saveVideo` checks `!wizardData.avatarId` → sees `null` → sets error, returns

```typescript
// pollVideoStatus — frozen from first render
const pollVideoStatus = useCallback(
  async (videoId: string) => {
    // ... polling loop ...
    if (status === 'completed') {
      await saveVideo(videoId, ...)  // ← STALE: from first render
    }
  },
  []  // ← empty deps = never updated
)

// saveVideo — recreated when wizardData changes, but pollVideoStatus doesn't see updates
const saveVideo = useCallback(
  async (videoId, videoUrl, thumbnailUrl) => {
    if (!wizardData.avatarId) {  // ← stale closure sees null
      setSaveError('Missing avatar selection...')
      return
    }
    // ... actual save logic never reached
  },
  [wizardData, articleTitle, articleId, onVideoSaved]
)
```

**Why retry worked:** `handleRetrySave` included `saveVideo` in its deps, so it always called the current version with the correct `wizardData`.

## Solution

Used a **ref pattern** to let `pollVideoStatus` always access the latest `saveVideo` without changing its dependency array (which would restart the polling loop).

**1. Added `saveVideoRef` (`VideoWizardModal.tsx`)**

```typescript
const saveVideoRef = useRef<(videoId: string, videoUrl: string, thumbnailUrl?: string) => Promise<void>>(
  async () => {}
)
```

**2. Keep ref synced with latest `saveVideo`**

```typescript
useEffect(() => { saveVideoRef.current = saveVideo }, [saveVideo])
```

**3. Call through ref in `pollVideoStatus`**

```typescript
// BEFORE
await saveVideo(videoId, statusData.data.video_url, statusData.data.thumbnail_url)

// AFTER
await saveVideoRef.current(videoId, statusData.data.video_url, statusData.data.thumbnail_url)
```

**4. Made API route fault-tolerant (`api/videos/route.ts`)**

Secondary fix: the Supabase storage re-upload was also failing and blocking the save entirely. Made it best-effort with fallback to the original HeyGen URL.

```typescript
// BEFORE — fatal error if upload fails
const { error: uploadError } = await serviceClient.storage.from('videos').upload(...)
if (uploadError) {
  return NextResponse.json({ error: 'Failed to upload video' }, { status: 500 })
}

// AFTER — fallback to original URL
let finalVideoUrl = videoUrl
try {
  // ... attempt re-upload ...
  if (uploadError) {
    console.warn('[videos] Storage upload failed, using original URL:', uploadError.message)
  } else {
    finalVideoUrl = urlData.publicUrl
  }
} catch (uploadErr) {
  console.warn('[videos] Re-upload failed, using original URL:', uploadErr)
}
// DB insert always proceeds with finalVideoUrl
```

## Verification

- Auto-save now calls `saveVideoRef.current(...)` which always points to latest `saveVideo`
- Latest `saveVideo` has current `wizardData` with the user's actual avatar selection
- Guard clause passes → API call proceeds → video saved to database
- User sees "Video generated and saved!" without needing to retry

## Prevention

### Rules for `useCallback` with async/polling operations

1. **Never use empty `[]` deps on `useCallback` that calls other callbacks** — it freezes all function references from the first render
2. **Use refs for functions called from long-running async operations** — the ref pattern (`useRef` + `useEffect` sync) lets polling access latest function without restarting the loop
3. **Enable `react-hooks/exhaustive-deps` as an ESLint error** — catches missing dependencies at lint time
4. **Pass data as parameters, not via closure** — if a polling function needs `avatarId`, pass it explicitly rather than closing over `wizardData`

### Code review checklist

- [ ] Does every `useCallback`/`useEffect` list all referenced variables in its dependency array?
- [ ] Are long-running async operations (polling, intervals) accessing callbacks via refs?
- [ ] Does `eslint react-hooks/exhaustive-deps` report zero warnings?
- [ ] Would this code still work correctly if the user changes state during the async operation?
