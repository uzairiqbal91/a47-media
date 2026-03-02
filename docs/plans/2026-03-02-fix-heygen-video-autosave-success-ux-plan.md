---
title: "fix: HeyGen video auto-save reliability + success UX"
type: fix
status: active
date: 2026-03-02
---

# fix: HeyGen Video Auto-Save Reliability + Success UX

## Overview

The HeyGen video generation flow has three issues that degrade the user experience after a video finishes generating:

1. **Auto-save fails silently** due to a React stale closure bug (already fixed in this session)
2. **No clear success transition** — after save, the modal stays open with no obvious next step
3. **Close guard doesn't cover the save phase** — user can accidentally close during the save without warning

This plan covers the remaining UX improvements (items 2-3) and documents what was already fixed (item 1).

## Problem Statement

A user generates a HeyGen video (2-5 minute wait), the video completes, but:
- The modal stays open showing "Video generated and saved!" with no call-to-action
- The "My Videos" tab has already switched behind the modal, but the user doesn't know
- If the user closes during the brief "Saving..." phase, there's no confirmation dialog — the save may fail silently

## Already Fixed (This Session)

These fixes are already applied in the codebase:

### Fix A: Stale closure auto-save failure
- **File**: `src/components/video/VideoWizardModal.tsx`
- **What**: Added `saveVideoRef` + `useEffect` sync so `pollVideoStatus` always calls the latest `saveVideo`
- **Doc**: `docs/solutions/logic-errors/use-callback-stale-closure-video-autosave-failure.md`

### Fix B: HeyGen background type error
- **Files**: `VideoWizardModal.tsx`, `generate-video/route.ts`, `types/video.ts`
- **What**: Changed fallback background type from `'video'` to `'color'`, restructured payload to use correct field names per type
- **Doc**: `docs/solutions/integration-issues/heygen-background-type-color-sent-as-video-url.md`

### Fix C: API route storage fallback
- **File**: `src/app/api/videos/route.ts`
- **What**: Supabase storage re-upload is now best-effort; falls back to original HeyGen URL if upload fails

## Proposed Solution

### Change 1: Auto-close modal after successful save

**File**: `src/components/video/VideoWizardModal.tsx`

After `onVideoSaved()` fires successfully, start a 2-second timer that auto-closes the modal. This gives the user just enough time to read "Video generated and saved!" before the modal closes and reveals the "My Videos" tab (already switched by `onVideoSaved()`).

**Implementation:**

In `saveVideo` callback, after `onVideoSaved()` (line 378), add:

```typescript
onVideoSaved()
// Auto-close modal after 2 seconds to reveal the library tab
setTimeout(() => {
  handleClose()
}, 2000)
```

**Guard**: Only auto-close if there's no `saveError`. If save fails, keep the modal open for retry.

**Cleanup**: Clear the timeout in `handleClose` to prevent double-close if user manually closes first. Store timeout ID in a ref.

### Change 2: Update success message to indicate library transition

**File**: `src/components/video/steps/GenerateStep.tsx`

Update the success message from generic "Video generated and saved!" to include context about the upcoming transition:

```
Before: "Video generated and saved!"
After:  "Video generated and saved to your library!"
```

The video player and download button remain visible during the 2-second window.

### Change 3: Extend close-confirmation guard to include saving phase

**File**: `src/components/video/VideoWizardModal.tsx`

In `handleClose()` (line 445), extend the confirmation check:

```typescript
// BEFORE
if (generatingVideo || pollingVideo) {

// AFTER
if (generatingVideo || pollingVideo || savingToDb) {
```

This ensures users see the "Are you sure?" dialog if they try to close while the video is being saved to the database.

## Acceptance Criteria

- [ ] After successful auto-save, modal auto-closes after ~2 seconds
- [ ] User sees "Video generated and saved to your library!" during the 2-second window
- [ ] After modal closes, user sees "My Videos" tab with the new video at the top
- [ ] If user manually closes modal before the 2-second timer, no double-close occurs
- [ ] If auto-save fails, modal stays open with error banner and retry button (no auto-close)
- [ ] Close-confirmation dialog appears during the saving phase (not just during generation/polling)
- [ ] Auto-close timeout is cleaned up on component unmount (no memory leak)

## Files to Modify

| File | Change |
|------|--------|
| `src/components/video/VideoWizardModal.tsx` | Add auto-close timer after save, extend close guard to include `savingToDb`, add timeout ref + cleanup |
| `src/components/video/steps/GenerateStep.tsx` | Update success message text |

## Context

- **Related docs**: `docs/solutions/logic-errors/use-callback-stale-closure-video-autosave-failure.md`, `docs/solutions/integration-issues/heygen-background-type-color-sent-as-video-url.md`
- **SpecFlow gaps addressed**: Gap #2 (modal-to-library transition), Gap #3 (close guard during save)
- **SpecFlow gaps deferred**: Gap #4 (double-click prevention — low risk, button already hidden during processing), Gap #5 (URL expiry on retry — covered by expiration warning text), Gap #6 (storage fallback flagging — future improvement)
