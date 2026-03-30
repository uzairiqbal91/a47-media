---
title: "Silent frame drop, memory leaks, and race condition in AI video frame picker"
date: 2026-03-26
problem_type: logic_error
component: frontend_stimulus
root_cause: async_timing
resolution_type: code_fix
severity: high
tags:
  - typescript
  - react
  - ai-videos
  - callback-contravariance
  - memory-leak
  - race-condition
  - code-extraction
  - dead-code
related_files:
  - src/components/ai-videos/VideoHistoryList.tsx
  - src/components/ai-videos/AiVideoStudio.tsx
  - src/components/ai-videos/capture-frame.ts
  - src/components/ai-videos/useRefinementChat.tsx
  - src/app/api/ai-images/route.ts
  - src/lib/ai/ai-image-models.ts
related_docs:
  - docs/solutions/integration-issues/analyze-video-client-side-frame-capture.md
  - docs/solutions/logic-errors/use-callback-stale-closure-video-autosave-failure.md
pr: "156"
---

# Silent frame drop, memory leaks, and race condition in AI video frame picker

## Problem

PR #156 wired a frame picker into the AI video refinement chat. Code review revealed five issues: a TypeScript callback contravariance bug silently dropping the selected frame, a resource leak regression from extracting `captureFrames()` to a shared utility, duplicate upload logic, a React state race condition, and dead code.

## Symptoms

- **P1 (frameBase64 dropped)**: Frame selections made in the `VideoHistoryList` lightbox path were silently ignored. No TypeScript error, no runtime error — `frameBase64` arrived as `undefined` at `handleSubmitRefined`, so the upload step was skipped without indication.

- **P2 (captureFrames regression)**: Orphaned `<video>` elements accumulated in the DOM on every refinement turn. The 15-second timeout was never cleared on success, holding references to the video element.

- **P2 (duplicate upload logic)**: Identical 12-line upload blocks in two handlers. A fix in one copy wouldn't propagate to the other.

- **P2 (isSubmitting race)**: After `await` for frame upload, React could flush `setIsSubmitting(true)` before `handleSubmit()` was called, causing the `if (isSubmitting) return` guard to bail early — silently skipping submission.

## What Didn't Work

**P1 — Wrapper lambda with wrong arity** (`VideoHistoryList.tsx`):
```tsx
// Only forwarded 3 params, silently dropped frameBase64
onSubmitRefined: (video: AiVideoGeneration, prompt: string, options: Record<string, unknown>) => void;
// ...
onSubmitRefined={(video, prompt, options) => {
  setLightboxIndex(null)
  onSubmitRefined(video, prompt, options) // ← frameBase64 never forwarded
}}
```

TypeScript accepted this without error. A 3-param function is assignable to a 4-param callback type (callback contravariance) — the extra argument is simply ignored.

**P2 — Extracted `captureFrames` missing safety guards**:
```ts
// Extracted version — no settled flag, no cleanup, no clearTimeout
vid.onseeked = () => {
  ctx.drawImage(vid, 0, 0, canvas.width, canvas.height)
  frames.push(dataUrl.split(',')[1])
  idx++
  if (idx < timestamps.length) {
    vid.currentTime = timestamps[idx]
  } else {
    resolve(frames)  // ← no clearTimeout, no cleanup, no settled guard
  }
}
setTimeout(() => reject(new Error('Frame capture timeout')), 15000) // ← never cleared
```

**P2 — Premature `setIsSubmitting` before `await`**:
```ts
async function handleSubmitRefined(video, prompt, options, frameBase64?) {
  setIsSubmitting(true)              // ← sets flag
  if (frameBase64) {
    await uploadFrameBase64(...)     // ← React may flush between here...
  }
  handleSubmit(prompt, options)      // ← ...and here; guard fires, submission skipped
}
```

## Solution

**P1 — Forward all 4 params through the wrapper lambda**:
```tsx
// Before
onSubmitRefined: (video: AiVideoGeneration, prompt: string, options: Record<string, unknown>) => void
(video, prompt, options) => { onSubmitRefined(video, prompt, options) }

// After
onSubmitRefined: (video: AiVideoGeneration, prompt: string, options: Record<string, unknown>, frameBase64?: string) => void
(video, prompt, options, frameBase64) => { onSubmitRefined(video, prompt, options, frameBase64) }
```

**P2 — Restore all safety guards in `capture-frame.ts`**:
```ts
let settled = false

function cleanup() {
  vid.onseeked = null
  vid.onloadedmetadata = null
  vid.onerror = null
  vid.src = ''
  vid.load()
}

vid.onseeked = () => {
  if (settled) return              // guard against double-settle
  // ... capture frame ...
  if (idx < timestamps.length) {
    vid.currentTime = timestamps[idx]
  } else {
    settled = true
    clearTimeout(timer)            // clear on success
    cleanup()                      // release media resource
    resolve(frames)
  }
}

vid.onerror = () => {
  if (settled) return
  settled = true
  clearTimeout(timer)
  cleanup()
  reject(new Error('Failed to load video'))
}

const timer = setTimeout(() => {
  if (settled) return
  settled = true
  cleanup()
  reject(new Error('Frame capture timeout'))
}, 15000)
```

**P2 — Extract `uploadFrameBase64()` helper, remove duplicate blocks**:
```ts
async function uploadFrameBase64(frameBase64: string): Promise<string | undefined> {
  try {
    const file = base64ToFile(frameBase64, `ref-${Date.now()}.jpg`)
    const fd = new FormData()
    fd.append('file', file)
    const res = await fetch('/api/ai-videos/upload-frame', { method: 'POST', body: fd })
    if (res.ok) {
      const data = await res.json() as { url?: string }
      return data.url
    }
  } catch { /* silent fail — generate without reference */ }
  return undefined
}

// Both handlers now delegate:
const referenceImageUrl = frameBase64 ? await uploadFrameBase64(frameBase64) : undefined
handleSubmit({ prompt, model, options: { ...options, ...(referenceImageUrl ? { referenceImageUrl } : {}) } })
```

**P2 — Remove premature `setIsSubmitting`, let `handleSubmit` own the flag**:
```ts
// Before: setIsSubmitting(true) before handleSubmit (race)
// After: removed — handleSubmit sets isSubmitting internally
async function handleSubmitRefined(video, prompt, options, frameBase64?) {
  const referenceImageUrl = frameBase64 ? await uploadFrameBase64(frameBase64) : undefined
  handleSubmit(...)  // handleSubmit manages isSubmitting
}
```

**P3 — Dead code removed**: `captureAndUploadFrame` (exported, never imported), `_size` param in `generateSingleImage`, `MAX_DAILY_GENERATIONS`.

## Why This Works

**TypeScript callback contravariance**: A function with fewer parameters is assignable to a function type with more parameters — this is intentional type system behavior. The caller may pass 4 arguments, but a function that ignores the 4th is still type-safe. The only defense is explicit arity matching in wrapper lambdas.

**Extraction without behavioral audit**: The `settled` flag, `cleanup()`, and `clearTimeout()` existed in the original inline closure because they close over `vid` and `timer`. When the function was lifted out, only the happy-path behavior was carried over. The safety guards, being defensive rather than functional, were easy to miss. The browser's `onseeked` fires repeatedly as `currentTime` changes — without the `settled` guard, each seek on a reused element could re-resolve the already-settled promise.

**React async state flush**: `setState` calls before an `await` may be batched and flushed during the `await`. By the time it resolves, downstream code reading that state sees the updated value, triggering guards unexpectedly.

## Prevention

### Against callback arity bugs (contravariance)

1. **Type the wrapper explicitly** — spell out all parameters in the lambda, don't let TypeScript silently widen the type.

2. **Lint rule**: Enable `@typescript-eslint/no-unused-vars` with `args: 'all'` and `argsIgnorePattern: '^_'` — unused lambda parameters become errors.

3. **Test the boundary**: Assert that wrapped callbacks receive all expected arguments:
```ts
it('forwards frameBase64 through lightbox wrapper', () => {
  const spy = jest.fn()
  render(<VideoHistoryList onSubmitRefined={spy} ... />)
  // simulate lightbox submission with all 4 args
  act(() => submit(video, 'prompt', {}, 'base64data'))
  expect(spy).toHaveBeenCalledWith(video, 'prompt', {}, 'base64data')
})
```

### Against extraction regressions (missing guards)

1. **Checklist for async resource extraction**: When extracting a Promise-based function using browser resources (`<video>`, `<canvas>`, `AudioContext`), verify: (a) settled flag or AbortController, (b) clearTimeout on all paths, (c) explicit resource teardown.

2. **Mark inline closures before extraction**:
```ts
// SAFETY: settled/cleanup/clearTimeout required — see extraction checklist
const captureFrames = (): Promise<string[]> => new Promise(...)
```

### Against duplicate async blocks

Extract shared async logic *before* the second handler is written. Any copy-pasted `await fetch(...)` block is a red flag in code review.

### Against `isSubmitting` races

Never call `setState(true)` before an `await` if a downstream function reads that same state. Either pass the flag as a direct argument, or let the function that owns the guard also own the flag. See also: [use-callback-stale-closure-video-autosave-failure.md](../logic-errors/use-callback-stale-closure-video-autosave-failure.md) for the related ref pattern fix.
