---
title: "feat: Frame Picker for Visual Reference on Refine → Generate"
type: feat
status: completed
date: 2026-03-26
brainstorm: docs/brainstorms/2026-03-26-frame-picker-reference-image-brainstorm.md
supersedes: docs/plans/2026-03-26-feat-retain-visual-context-refine-to-generate-plan.md
solution: docs/solutions/ui-bugs/refine-prompt-frame-picker-collapsed-prompt.md
---

# feat: Frame Picker for Visual Reference on Refine → Generate



## Overview

Upgrades the automatic 25%-frame capture (Phase 1) into a user-facing 3-frame thumbnail strip. When the AI returns a refined prompt, the UI also shows 3 captured frames from the original video. The user taps the frame that best represents the visual style they want to preserve, then clicks "Generate now." Only the selected frame is uploaded and passed as `referenceImageUrl`.

If no frame is selected, generation proceeds without a reference image (same as pre-Phase-1 behaviour).

---

## Problem Statement

The current implementation silently grabs the frame at 25% of duration — arbitrary and may land on a blurry moment, a title card, or a composition the user doesn't want to carry forward. The user knows which moment has the look they want to keep; no algorithm can infer that.

---

## Proposed Solution

1. **Capture frames eagerly** — when `sendMessage` receives a `refinedPrompt` from the API, immediately call `captureFrames(video.video_url)` in the background and store the result in hook state (`capturedFrames`).
2. **Render thumbnail strip** — in `RefinementChatMessages`, display the 3–4 base64 thumbnails above the "Generate now" button. User taps one; a ring highlight marks the selection.
3. **Upload only the selected frame** on Generate click. Pass the `frameBase64` up the call chain; upload happens in `AiVideoStudio` just before `handleSubmit`.
4. **Remove the silent fallback** — if no frame is selected, generate without `referenceImageUrl` (don't silently grab frame 0).

---

## Technical Approach

### Signature Chain Extension

`onGenerateNow` gains an optional second argument `frameBase64?: string` that threads through every level:

```
RefinementChatMessages.onGenerateNow(prompt, frameBase64?)
  → RefinementPanel.onGenerateNow(prompt, options, frameBase64?)
  → VideoLightbox.onSubmitRefined(video, prompt, options, frameBase64?)
  → AiVideoStudio.handleSubmitRefined(video, prompt, options, frameBase64?)
  → base64ToFile + POST /upload-frame → referenceImageUrl injected
```

For the left-panel path:
```
RefinementChatMessages.onGenerateNow(prompt, frameBase64?)
  → VideoRefinementChat.onComplete(prompt, options, 'generate', frameBase64?)
  → AiVideoStudio.handleRefineComplete(prompt, options, 'generate', frameBase64?)
```

All existing call sites that don't pass `frameBase64` continue to work — optional arg, no breaking change.

### Frame Capture Timing

Frames are captured as a side effect of receiving a `refinedPrompt` message — NOT on "Generate now" click. This means the thumbnails are ready before the user acts, and there's no perceived delay when clicking Generate.

If `captureFrames` fails (CORS, timeout), `capturedFrames` stays empty and the thumbnail strip is simply not rendered. Generation works as before.

### Upload Timing

Upload happens in `AiVideoStudio` when Generate is clicked (after `setIsSubmitting(true)`). Only the selected frame is uploaded — unused frames are never POSTed.

---

## Acceptance Criteria

- [x] When the AI returns a refined prompt, 3 frame thumbnails appear above the "Generate now" button (if `video.video_url` exists and capture succeeds)
- [x] Tapping a thumbnail highlights it with a ring/border; tapping again does nothing (selection stays)
- [x] "Generate now" with a selected frame uploads it and passes `referenceImageUrl` to the new generation
- [x] "Generate now" with no frame selected generates without `referenceImageUrl` (no silent fallback to frame 0)
- [x] If `captureFrames` fails (CORS, timeout, no video_url), no thumbnail strip is rendered and Generate works normally
- [x] Thumbnails are sized appropriately for both 16:9 and 9:16 video aspect ratios
- [x] Both paths work: lightbox refinement panel AND left-panel `VideoRefinementChat`
- [x] The old `captureAndUploadFrame` auto-capture in `handleSubmitRefined` / `handleRefineComplete` is removed

---

## Implementation Plan

### Step 1 — Extend `useRefinementChat` hook state & logic

**File:** `src/components/ai-videos/useRefinementChat.tsx`

Add to hook state:
```typescript
const [capturedFrames, setCapturedFrames] = useState<string[]>([])
const [selectedFrameIndex, setSelectedFrameIndex] = useState<number | null>(null)
```

In `sendMessage`, after receiving `data.refinedPrompt` and pushing the message, trigger frame capture:
```typescript
if (data.refinedPrompt && video.video_url) {
  // Fire-and-forget: frames shown when ready, errors are silent
  captureFrames(video.video_url)
    .then(frames => { setCapturedFrames(frames); setSelectedFrameIndex(null) })
    .catch(() => {})
}
```

Add to the hook's return value:
```typescript
capturedFrames,
selectedFrameIndex,
setSelectedFrameIndex,
```

### Step 2 — Update `RefinementChatMessages` UI

**File:** `src/components/ai-videos/useRefinementChat.tsx` (same file, `RefinementChatMessages` component)

Add to props interface:
```typescript
capturedFrames: string[]
selectedFrameIndex: number | null
onSelectFrame: (idx: number) => void
onGenerateNow: (prompt: string, frameBase64?: string) => void  // was: (prompt: string) => void
```

Above the "Generate now" button, render the thumbnail strip when frames exist:
```tsx
{capturedFrames.length > 0 && (
  <div className="flex gap-1.5 mt-2">
    {capturedFrames.map((frame, idx) => (
      <button
        key={idx}
        type="button"
        onClick={() => onSelectFrame(idx)}
        className={cn(
          "relative rounded overflow-hidden flex-shrink-0 border-2 transition-colors",
          selectedFrameIndex === idx
            ? "border-primary"
            : "border-transparent hover:border-muted-foreground/40"
        )}
        style={{ width: 72, height: 72 / (16/9) }}  // ~72×40.5px for 16:9; adjust for 9:16
      >
        <img
          src={`data:image/jpeg;base64,${frame}`}
          alt={`Frame ${idx + 1}`}
          className="w-full h-full object-cover"
        />
      </button>
    ))}
  </div>
)}
```

Update the "Generate now" button's onClick:
```tsx
onClick={() => {
  const frameBase64 = selectedFrameIndex !== null ? capturedFrames[selectedFrameIndex] : undefined
  onGenerateNow(msg.refinedPrompt!, frameBase64)
}}
```

### Step 3 — Update `VideoRefinementChat.tsx`

**File:** `src/components/ai-videos/VideoRefinementChat.tsx`

Pass new hook state to `RefinementChatMessages`:
```tsx
capturedFrames={capturedFrames}
selectedFrameIndex={selectedFrameIndex}
onSelectFrame={setSelectedFrameIndex}
onGenerateNow={(prompt, frameBase64) => onComplete(prompt, video.options, 'generate', frameBase64)}
```

Update the `onComplete` prop type:
```typescript
onComplete: (prompt: string, options: Record<string, unknown>, action: 'prefill' | 'generate', frameBase64?: string) => void
```

### Step 4 — Update `VideoLightbox.tsx`

**File:** `src/components/ai-videos/VideoLightbox.tsx`

In `RefinementPanel`, pass hook state to `RefinementChatMessages` and extend `onGenerateNow`:
```typescript
// RefinementPanel props:
onGenerateNow: (prompt: string, options: Record<string, unknown>, frameBase64?: string) => void

// Pass new hook state:
capturedFrames={capturedFrames}
selectedFrameIndex={selectedFrameIndex}
onSelectFrame={setSelectedFrameIndex}
onGenerateNow={(prompt, frameBase64) => onGenerateNow(prompt, video.options, frameBase64)}
```

In `VideoLightbox`, thread frame through to `onSubmitRefined`:
```typescript
// Prop type update:
onSubmitRefined: (video: AiVideoGeneration, prompt: string, options: Record<string, unknown>, frameBase64?: string) => void

// Call site update:
onGenerateNow={(prompt, options, frameBase64) => {
  onSubmitRefined(video, prompt, options, frameBase64)
}}
```

### Step 5 — Update `AiVideoStudio.tsx`

**File:** `src/components/ai-videos/AiVideoStudio.tsx`

Remove the `captureAndUploadFrame` import usage from both handlers. Replace with frame upload from the passed `frameBase64`:

```typescript
async function handleSubmitRefined(
  video: AiVideoGeneration,
  prompt: string,
  options: Record<string, unknown>,
  frameBase64?: string
) {
  setIsSubmitting(true)
  let referenceImageUrl: string | undefined
  if (frameBase64) {
    const file = base64ToFile(frameBase64, `ref-${Date.now()}.jpg`)
    const fd = new FormData()
    fd.append('file', file)
    try {
      const res = await fetch('/api/ai-videos/upload-frame', { method: 'POST', body: fd })
      if (res.ok) {
        const data = await res.json() as { url?: string }
        referenceImageUrl = data.url
      }
    } catch { /* silent fail */ }
  }
  handleSubmit(
    { prompt, model: video.model, options: { ...options, ...(referenceImageUrl ? { referenceImageUrl } : {}) } },
    { parentVideoId: video.id }
  )
}
```

Same pattern in `handleRefineComplete` for the `'generate'` branch. Update `onSubmitRefined` prop type on the `VideoLightbox` usage.

Also import `base64ToFile` from `./capture-frame` (remove `captureAndUploadFrame` import).

---

## Files to Change

| File | Type | Change |
|---|---|---|
| `src/components/ai-videos/useRefinementChat.tsx` | Edit | Add `capturedFrames`/`selectedFrameIndex` state; trigger capture on refinedPrompt; expose from hook; add thumbnail strip to `RefinementChatMessages`; extend `onGenerateNow` signature |
| `src/components/ai-videos/VideoRefinementChat.tsx` | Edit | Pass new hook state to RefinementChatMessages; extend `onComplete` signature |
| `src/components/ai-videos/VideoLightbox.tsx` | Edit | Thread `frameBase64` through RefinementPanel → onSubmitRefined; extend prop types |
| `src/components/ai-videos/AiVideoStudio.tsx` | Edit | Replace `captureAndUploadFrame` with `base64ToFile` + upload using passed `frameBase64`; extend handler signatures |
| `src/components/ai-videos/capture-frame.ts` | No change | `captureFrames` and `base64ToFile` already work perfectly |

---

## Thumbnail Aspect Ratio Note

The video aspect ratio (16:9 landscape vs 9:16 portrait) varies. The thumbnail container should use `object-cover` with a fixed size. A safe default: `width: 72px, aspect-ratio: 9/16` (portrait-safe) — or detect from `video.options.aspect_ratio` if that field exists.

---

## Dependencies & Risks

| Risk | Severity | Mitigation |
|---|---|---|
| BytePlus CDN CORS blocks canvas reads | Medium | captureFrames fails silently → no thumbnail strip rendered → generate proceeds normally |
| captureFrames called multiple times (multiple refinement turns) | Low | Reset `capturedFrames` on each new `refinedPrompt` so only the latest is shown |
| Large base64 strings held in React state | Low | 3 frames × ~50KB each = ~150KB max; acceptable |

---

## References

- Brainstorm: `docs/brainstorms/2026-03-26-frame-picker-reference-image-brainstorm.md`
- Frame capture utility: `src/components/ai-videos/capture-frame.ts`
- RefinementChatMessages render: `src/components/ai-videos/useRefinementChat.tsx:258-292`
- RefinementPanel: `src/components/ai-videos/VideoLightbox.tsx:345-396`
- VideoRefinementChat: `src/components/ai-videos/VideoRefinementChat.tsx`
- AiVideoStudio handlers: `src/components/ai-videos/AiVideoStudio.tsx:237-270`
- Upload endpoint: `src/app/api/ai-videos/upload-frame/route.ts`
