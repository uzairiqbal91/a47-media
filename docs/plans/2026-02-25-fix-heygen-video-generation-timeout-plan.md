---
title: "fix: HeyGen Video Generation 5-Minute Timeout"
type: fix
status: active
date: 2026-02-25
---

# fix: HeyGen Video Generation 5-Minute Timeout

## Overview

The HeyGen video generation feature times out after exactly 5 minutes, showing the message *"Timed out after ~5 minutes. Try checking later."* — even though HeyGen may still be processing the video successfully in the background. This is a **hardcoded polling limit** in the frontend code, not a server or HeyGen issue.

## Plain-English Explanation

Here's what's happening:

1. **You click "Generate Video"** — the app sends your script and avatar choice to HeyGen's servers.
2. **HeyGen starts making your video** — this happens on HeyGen's side and can take anywhere from 2 to 10+ minutes depending on complexity, server load, and your HeyGen plan tier.
3. **The app checks on progress every 3 seconds** — it asks HeyGen "is the video done yet?" in a loop.
4. **After 100 checks (~5 minutes), the app gives up** — it stops asking and shows the timeout error, even if HeyGen is still working on your video and would have finished in another minute or two.

Think of it like ordering food at a restaurant: the kitchen is still cooking, but the waiter stops checking after exactly 5 minutes and tells you "sorry, your food isn't coming." The food might arrive 30 seconds later — but the waiter already gave up.

**The video is NOT lost.** HeyGen is likely still processing it. The problem is purely that the app stops waiting too soon.

## Root Cause

**File**: `src/components/video/VideoWizardModal.tsx`, lines 267–330

```typescript
const maxAttempts = 100  // ← hardcoded limit

while (attempts < maxAttempts && !controller.signal.aborted) {
  // ... polls HeyGen every 3 seconds ...
  await new Promise((r) => setTimeout(r, 3000))  // ← 3s between checks
  attempts++
}

if (attempts >= maxAttempts) {
  setVideoError('Timed out after ~5 minutes. Try checking later.')  // ← this is what you see
}
```

**The math**: 100 attempts × 3 seconds each = 300 seconds = **exactly 5 minutes**.

HeyGen's documentation indicates video generation can take **2–10+ minutes** depending on video length, avatar complexity, and server load. The 5-minute cap is too short for many real-world videos.

## Proposed Solution

Increase the polling timeout to **10 minutes** and add a user-friendly progress indicator so people know the app is still waiting.

### Changes

#### 1. Increase max polling time (`VideoWizardModal.tsx`)

```typescript
// BEFORE
const maxAttempts = 100  // ~5 min

// AFTER
const maxAttempts = 200  // ~10 min
```

This doubles the wait time to 10 minutes, which covers the vast majority of HeyGen video generation times.

#### 2. Show elapsed time during polling (`GenerateStep.tsx`)

Add a simple timer so the user can see "Generating video... 2m 34s" instead of just a spinner. This reassures them the app is still working and hasn't frozen.

#### 3. Improve the timeout message

If it does eventually time out at 10 minutes, change the message to something more helpful:

```
"Still processing — HeyGen is taking longer than expected.
Your video may still complete. Check the Videos tab in a few minutes."
```

This tells the user their video isn't lost and where to find it when it's ready.

### What this does NOT change

- No backend/server changes needed
- No HeyGen API changes needed
- No database changes needed
- The existing "get videos" list page already shows completed HeyGen videos, so users can always find their video there even if the wizard times out

## Acceptance Criteria

- [ ] Polling timeout increased from 5 minutes to 10 minutes in `VideoWizardModal.tsx`
- [ ] Elapsed time counter shown during polling (e.g., "Generating video... 3m 12s")
- [ ] Timeout error message updated to be more helpful and reassuring
- [ ] Existing video list page continues to show completed videos (no regression)

## Risk Assessment

**Very low risk.** This change only affects how long the frontend waits before giving up. It doesn't change any API calls, server logic, or database operations. The worst case is the user waits an extra 5 minutes before seeing a timeout on a genuinely failed video — and even then, they get a clear message.

## Sources

- **Root cause file**: `src/components/video/VideoWizardModal.tsx:267-330`
- **UI display**: `src/components/video/steps/GenerateStep.tsx`
- **Related pattern**: `docs/solutions/architecture-decisions/fire-and-forget-hero-image-generation.md` (polling best practices)
