---
title: "Fix Video Save 400 Error & Ensure Video Persistence"
type: fix
status: completed
date: 2026-02-25
---

# Fix Video Save 400 Error & Ensure Video Persistence

## Overview

When a user generates a HeyGen avatar video (which can take 10-15 minutes), the video appears in the wizard modal but **fails to save** to the database. A `POST /api/videos` call returns a 400 Bad Request error. This means the generated video is lost if the user closes the modal or navigates away — there is no record of it in the "My Videos" tab.

This plan fixes the save error, adds proper error recovery, and ensures all generated videos reliably persist in the "My Videos" tab.

## Plain-English Explanation

**What's happening:**
- You clicked "Generate Video" and waited ~15 minutes for HeyGen to create the video
- The video was successfully created — you can see it playing in the wizard
- Behind the scenes, the app tried to save that video to your account, but it hit an error (a "400 Bad Request")
- Because the save failed silently (no error message shown to you), the video was never stored in your "My Videos" tab
- If you close the wizard or leave the page, that video is gone forever

**Why it's happening (the 400 error):**
The save process requires five pieces of information: the video file URL, your avatar choice, the platform name, a title, and the article ID. The error occurs when one of these is missing or empty. The most likely culprits are:
1. The `avatar` field being empty (if the wizard state didn't carry forward properly)
2. The video URL from HeyGen expiring before the app could download it
The error message in the console (`POST /api/videos 400`) confirms this — the server rejected the save request.

**Is 15 minutes normal?**
Yes, HeyGen video generation typically takes 5-15 minutes depending on video length, avatar complexity, and HeyGen's server load. The app currently polls for up to ~10 minutes. If your video took 15 minutes, it may have actually timed out and then completed — meaning the save never even got a chance to run.

## Problem Statement

Three interconnected issues need fixing:

1. **400 Save Error**: `POST /api/videos` returns 400 because of field validation failures — the error is caught but never shown to the user
2. **Silent Failure**: The `saveVideo()` catch block only logs to console; the user sees "Video generated successfully!" while the save has actually failed
3. **No Recovery Path**: If save fails, there is no "Retry Save" button, no download prompt, and no warning that closing the modal will lose the video

## Root Cause Analysis

**File: `src/app/api/videos/route.ts`** — Two places return 400:

```
Line 24: if (!avatar || !platform || !title || !news_id || !videoUrl)
         → Returns { error: 'Missing required fields' }

Line 32: if (!videoResponse.ok)
         → Returns { error: 'Failed to download video' }
```

**File: `src/components/video/VideoWizardModal.tsx`** — The `saveVideo` function (line 337-364):

```typescript
// Line 343: avatar becomes '' if wizardData.avatarId is null → FALSY → triggers 400
formData.append('avatar', wizardData.avatarId || '')

// Line 346: news_id becomes '' if articleId is null → FALSY → triggers 400
formData.append('news_id', articleId || '')
```

**Most likely cause**: Either `wizardData.avatarId` or `articleId` is null/empty at save time, making `avatar` or `news_id` an empty string, which fails the `!avatar || !news_id` check.

**Secondary cause**: HeyGen video URL TTL expiration — if the video took 15 minutes and the URL expired by the time the save runs.

## Proposed Solution

### Phase 1: Fix the 400 Error (Critical)

#### 1a. Improve API validation — return specific missing fields

**File: `src/app/api/videos/route.ts`**

Change the generic "Missing required fields" to report exactly which fields are missing. This makes debugging instant.

```typescript
// BEFORE (line 24)
if (!avatar || !platform || !title || !news_id || !videoUrl) {
  return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
}

// AFTER
const missing = []
if (!avatar) missing.push('avatar')
if (!platform) missing.push('platform')
if (!title) missing.push('title')
if (!videoUrl) missing.push('video_url')
// news_id is now optional (see 1b)
if (missing.length > 0) {
  return NextResponse.json({ error: `Missing required fields: ${missing.join(', ')}` }, { status: 400 })
}
```

#### 1b. Make `news_id` optional in the API

Videos don't strictly require an article link. Remove `news_id` from the required validation. Pass `null` to the DB insert if not provided.

```typescript
// In the insert object:
news_id: news_id || null,
```

> **Note**: Check if the `videos` table has a `NOT NULL` constraint on `news_id`. If so, run a migration: `ALTER TABLE videos ALTER COLUMN news_id DROP NOT NULL;`

#### 1c. Prevent empty strings in FormData

**File: `src/components/video/VideoWizardModal.tsx`**

```typescript
// BEFORE
formData.append('avatar', wizardData.avatarId || '')
formData.append('news_id', articleId || '')

// AFTER — don't append empty strings for optional fields
if (wizardData.avatarId) formData.append('avatar', wizardData.avatarId)
if (articleId) formData.append('news_id', articleId)
```

But `avatar` IS required, so add a guard before save:

```typescript
if (!wizardData.avatarId) {
  console.error('[VideoWizard] Cannot save: missing avatarId')
  setSaveError('Missing avatar selection. Please try generating again.')
  return
}
```

### Phase 2: Surface Save Errors to the User

#### 2a. Add save error state

**File: `src/components/video/VideoWizardModal.tsx`**

Add a `saveError` state and a `videoUrl` state (to keep the HeyGen URL available for retry/download):

```typescript
const [saveError, setSaveError] = useState<string | null>(null)
const [generatedVideoUrl, setGeneratedVideoUrl] = useState<string | null>(null)
```

In `pollVideoStatus`, when the video completes, store the URL:

```typescript
if (statusData.data?.video_url) {
  setGeneratedVideoUrl(statusData.data.video_url)
  await saveVideo(videoId, statusData.data.video_url, statusData.data.thumbnail_url)
}
```

In `saveVideo`, surface the error:

```typescript
catch (err) {
  console.error('[VideoWizard] Save error:', err)
  setSaveError('Failed to save video to your library. You can retry or download it directly.')
}
```

#### 2b. Add "Retry Save" and "Download" buttons to GenerateStep

**File: `src/components/video/steps/GenerateStep.tsx`**

When `saveError` is set, show an error banner with recovery options:

- **"Retry Save"** button — calls `saveVideo()` again
- **"Download Video"** link — opens the HeyGen URL in a new tab so the user can manually save it
- **Warning text**: "This video link will expire. Please save or download it now."

#### 2c. Pass save state to GenerateStep

Add new props to `GenerateStep`:

```typescript
interface GenerateStepProps {
  // ... existing props
  saveError: string | null
  onRetrySave: () => void
  generatedVideoUrl: string | null
}
```

### Phase 3: Prevent Accidental Video Loss

#### 3a. Add close confirmation during generation

When the user tries to close the modal while video is generating or polling, show a confirmation:

```typescript
const handleClose = () => {
  if (pollingVideo || generatingVideo) {
    if (!window.confirm('Your video is still being generated. If you close now, you may lose it. Are you sure?')) {
      return
    }
  }
  // ... existing close logic
}
```

#### 3b. Auto-switch to "My Videos" tab after successful save

**File: `src/components/video/VideoStudio.tsx`**

After `onVideoSaved` fires (which calls `router.refresh()`), automatically switch the active tab to "library" so the user sees their new video.

Change from uncontrolled to controlled Tabs:

```typescript
const [activeTab, setActiveTab] = useState(initialTab)

const handleVideoSaved = useCallback(() => {
  router.refresh()
  setActiveTab('library') // Switch to My Videos
}, [router])

// In JSX:
<Tabs value={activeTab} onValueChange={setActiveTab}>
```

### Phase 4: Quality-of-Life Improvements

#### 4a. Show source article in "My Videos" cards

The `news_id` is stored but never displayed. Show the article title on video cards so users know which article each video was generated from.

#### 4b. Add delete confirmation dialog

**File: `src/components/video/VideoLibraryGrid.tsx`**

Before deleting a video, show a confirmation: "Delete this video? This cannot be undone."

#### 4c. Clean up storage on delete

**File: `src/app/api/videos/route.ts`** (DELETE handler)

Extract the storage file path from the `video_url` and delete the file from the Supabase `videos` bucket alongside the DB record.

## Acceptance Criteria

### Must-Have (Phase 1-2)
- [x] `POST /api/videos` returns specific missing field names in the error response
- [x] `news_id` is optional — videos can be saved without a linked article
- [x] Save errors are shown to the user with a clear message (not just console logs)
- [x] "Retry Save" button appears when save fails
- [x] "Download Video" fallback link appears when save fails
- [x] Successfully saved videos appear in the "My Videos" tab

### Should-Have (Phase 3)
- [x] Closing the modal during generation shows a confirmation dialog
- [x] After successful save, the tab auto-switches to "My Videos"

### Nice-to-Have (Phase 4)
- [ ] Video cards in "My Videos" show the source article title
- [x] Delete confirmation dialog before removing a video
- [x] Delete also removes the video file from Supabase storage

## Files to Modify

| File | Changes |
|------|---------|
| `src/app/api/videos/route.ts` | Fix validation (specific errors, optional news_id), add storage cleanup on delete |
| `src/components/video/VideoWizardModal.tsx` | Add saveError/generatedVideoUrl state, fix FormData, add close confirmation, pass retry handler |
| `src/components/video/steps/GenerateStep.tsx` | Add error banner with Retry Save + Download buttons |
| `src/components/video/VideoStudio.tsx` | Controlled tabs, auto-switch to library after save |
| `src/components/video/VideoLibraryGrid.tsx` | Add delete confirmation dialog |
| `src/types/video.ts` | Make `news_id` optional in `VideoRecord` type |

**Possible migration**: If `videos.news_id` has a `NOT NULL` constraint, add:
```sql
ALTER TABLE videos ALTER COLUMN news_id DROP NOT NULL;
```

## Risk Assessment

| Risk | Likelihood | Impact | Mitigation |
|------|-----------|--------|------------|
| `news_id` has NOT NULL constraint | Medium | Blocks Phase 1b | Check DB schema first, add migration if needed |
| HeyGen URL expiration on retry | Low | User loses video | "Download Video" link as immediate fallback |
| `wizardData.avatarId` is null at save time | Medium | 400 error | Add pre-save validation guard |
| Breaking existing videos in "My Videos" | Low | Display bugs | `news_id` change is backward-compatible (existing records have values) |

## Implementation Order

1. **Start with the API fix** (`route.ts`) — specific error messages + optional `news_id`
2. **Fix the FormData** in `VideoWizardModal.tsx` — prevent empty strings
3. **Add save error state + retry** — surface errors to user
4. **Update GenerateStep** — error banner with Retry + Download
5. **Add close confirmation** — prevent accidental loss
6. **Auto-switch tab** — controlled Tabs in VideoStudio
7. **Nice-to-haves** — delete confirmation, storage cleanup, article title on cards
