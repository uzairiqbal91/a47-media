---
title: "perf: Carousel Editor Pre-load & Auto-scale Text"
type: perf
status: completed
date: 2026-03-05
brainstorm: docs/brainstorms/2026-03-05-carousel-editor-performance-brainstorm.md
---

# perf: Carousel Editor Pre-load & Auto-scale Text

## Overview

Two performance improvements to the carousel visual editor:

1. **Pre-load text-free backgrounds on editor mount** — eliminate the 5-15s delay and duplicate text (baked + Konva) when users first interact with text layers
2. **Auto-scale text to fit container** — text dynamically shrinks/grows to fill its bounding box instead of using hard-coded font sizes

## Problem Statement

**Duplicate text on drag**: When users drag a text box, they see two copies — baked text in the ComfyUI background image + the Konva text layer. This happens because the text-free background (which hides baked text) is only fetched on-demand when a slide is selected, creating a 5-15 second delay.

**Fixed font sizes**: Font sizes are hard-coded per template layer definition (e.g., headline = 75px). Short text stays small in a large box. Long text overflows and gets silently clipped. No visual feedback.

## Technical Approach

### Key Decisions

| Decision | Choice | Reasoning |
|----------|--------|-----------|
| Pre-load timing | On editor mount, current slide first | Eliminates delay for first interaction |
| Pre-load concurrency | Sequential (1 at a time) | VPS is single machine with ComfyUI — parallel requests just queue |
| User-selected slide priority | Interrupt queue, fetch selected slide first | User's current view is always highest priority |
| Auto-scale direction | Shrink AND grow | Short text fills space, long text fits |
| Auto-scale method | Binary search on fontSize via Konva text measurement | Fast (7 iterations max), uses built-in metrics |
| Auto-scale → VPS sync | Write computed fontSize to `layer_overrides` | Preview must match final render |
| Auto-scale exclusions | Skip credit fields and non-editable layers | Credit text is fixed ("A47 News"), shouldn't grow |
| Font size bounds | Per-layer: max = `defaultFontSize * 1.5`, min = `max(12, defaultFontSize * 0.3)` | Prevents absurd sizes per layer type |
| Cache invalidation | Clear text-free BG after re-render | Prevents stale background after overlay changes |
| Whitespace-only text | Treat as empty, use defaultFontSize | Prevents maxFontSize jump when first character is typed |

### Architecture

```
Editor Mount
    ↓
Font preload (existing, ~2-8s)
    ↓
Pre-load queue starts (new)
    ├─ Fetch text-free BG for slide 0 (current) ← HIGH PRIORITY
    ├─ Fetch text-free BG for slide 1
    ├─ Fetch text-free BG for slide 2
    └─ ... (sequential, skip end slides)
    ↓
User selects slide N
    ├─ If cached → instant live text mode
    └─ If not cached → interrupt queue, fetch slide N first, resume queue

Live Text Mode Active
    ↓
Auto-scale runs for each text layer
    ├─ Binary search: find largest fontSize where text fits bounding box
    ├─ Write computed fontSize to layer_overrides (for VPS sync)
    └─ Recalculate on every text change or box resize
```

## Implementation Phases

### Phase 1: Pre-load Text-Free Backgrounds on Mount

Modify `src/components/carousel-editor/CarouselEditor.tsx`

- [x] Add pre-load queue `useEffect` after font preload (after line 71)
  - Trigger: `fontsReady` becomes true
  - Fetch current slide (`selectedSlideIndex`) first
  - Then iterate remaining non-end-slides sequentially
  - Skip slides with no `image_url` when `requires_image` is true
  - Skip slides with zero text layers (guard: `getTemplateLayers(templateId).filter(l => l.type === 'text').length === 0`)
  - Use `cancelled` flag for cleanup on unmount
- [x] Add priority interruption for user-selected slides
  - When user selects a slide not in `textFreeUrls`, pause the queue
  - Fetch the selected slide immediately
  - Resume queue from where it left off
  - Use a ref (`preloadPriorityRef`) to signal the queue to yield
- [x] Fix `textFreeUrls` dependency issue in `fetchTextFreeBg`
  - Move the "already cached" guard check to use a ref (`textFreeUrlsRef`) instead of state
  - Keep `textFreeUrls` state for rendering only
  - Prevents callback identity changing on every cached URL, which would re-trigger effects
- [x] Invalidate text-free BG cache after re-render
  - In `handleSlideUpdated` (line 235), add: `setTextFreeUrls(prev => { const u = {...prev}; delete u[position]; return u })`
  - Clear `textFreeFailedRef` for that slide
  - The pre-load queue or on-demand fetch will re-fetch automatically
- [x] Add transient failure retry
  - Change `textFreeFailedRef` from permanent to time-based: store `{ slideIndex: failedAt }` timestamps
  - Allow retry after 30 seconds (check `Date.now() - failedAt > 30000`)
- [x] Add loading indicator on canvas
  - When `textFreeFetchingRef.current.has(selectedSlideIndex)`, show a subtle "Preparing live edit..." badge in `EditorCanvas`
  - Use a small overlay with `Loader2` spinner, positioned at top of canvas

**Reference pattern:** Existing `fetchTextFreeBg` function at line 74-151 already has all the guards (in-flight check, cache check, failure check, abort controller). The pre-load queue simply calls this function sequentially for each slide index.

**Stale closure gotcha** (from `docs/solutions/logic-errors/use-callback-stale-closure-video-autosave-failure.md`): Use `useRef` for the `fetchTextFreeBg` reference in the pre-load queue effect, not the callback directly. This prevents the queue from capturing a stale version of the function.

### Phase 2: Auto-Scale Text to Fit Container

Modify `src/components/carousel-editor/KonvaCanvas.tsx`

- [x] Add `fitTextToBox()` utility function
  - Binary search on fontSize using a temporary `Konva.Text` node for measurement
  - Parameters: `text`, `maxWidth`, `maxHeight`, `fontFamily`, `fontStyle`, `lineHeight`, `maxFontSize`, `minFontSize`
  - Set `width` on measurement node (for wrapping) but leave `height` undefined
  - Compare `measureNode.height()` (auto-wrapped height) against `maxHeight`
  - Return the largest fontSize that fits
  - Destroy measurement node after use
  - Handle empty/whitespace-only text: return `defaultFontSize` without scaling

```typescript
// KonvaCanvas.tsx — new utility
function fitTextToBox(
  text: string,
  maxWidth: number,
  maxHeight: number,
  fontFamily: string,
  fontStyle: string,
  lineHeight: number,
  maxFontSize: number,
  minFontSize: number = 12,
): number {
  const trimmed = text.trim()
  if (!trimmed) return maxFontSize // empty → use default

  let lo = minFontSize
  let hi = maxFontSize
  const measureNode = new Konva.Text({
    text: trimmed,
    width: maxWidth,
    fontFamily,
    fontStyle,
    lineHeight,
  })

  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2)
    measureNode.fontSize(mid)
    if (measureNode.height() <= maxHeight) {
      lo = mid
    } else {
      hi = mid - 1
    }
  }

  // Final check at lo
  measureNode.fontSize(lo)
  const fits = measureNode.height() <= maxHeight
  measureNode.destroy()
  return fits ? lo : Math.max(minFontSize, lo - 1)
}
```

- [x] Integrate auto-scale into text layer rendering (lines 292-329)
  - In live text mode only, replace static `resolved.fontSize` with auto-scaled value
  - Skip auto-scale for credit fields (`def.contentKey === 'credit'`) and non-editable layers (`!def.editable`)
  - Memoize results: use a `useMemo` or ref-based cache keyed on `(text, width, height, fontFamily, maxFontSize)` to avoid recalculating on every render if inputs haven't changed

- [x] Write auto-scaled fontSize to `layer_overrides` via `onLayerChange` callback
  - After computing the auto-scaled fontSize, call `onLayerChange(def.name, { fontSize: computedSize })`
  - This ensures the VPS re-render uses the same fontSize as the preview
  - Only write if the computed size differs from the current override (prevent infinite update loops)
  - Debounce the write by 100ms to avoid rapid state updates during typing

- [x] Handle user resize interaction
  - On `handleTransformEnd`, the new `width`/`height` is committed to `layer_overrides`
  - Auto-scale recalculates with the new container dimensions on the next render
  - No special handling needed — the existing render cycle handles this naturally

Modify `src/lib/carousel/template-layers.ts`

- [x] Add optional `minFontSize` and `maxFontSize` fields to `TemplateLayerDef` interface
  - `minFontSize?: number` — floor for auto-scale (defaults to `max(12, defaultFontSize * 0.3)`)
  - `maxFontSize?: number` — ceiling for auto-scale (defaults to `defaultFontSize * 1.5`)
- [x] Set per-layer bounds for key templates where defaults don't work well
  - Credit fields: `minFontSize: 12, maxFontSize: 18` (should stay small)
  - Headlines: no override needed (defaults of 0.3x-1.5x are reasonable for 60-75px)
  - Body text: no override needed

### Phase 3: Verify & Polish

No new files — verification only:

- [ ] Verify pre-load completes for a 5-slide carousel within 60 seconds
- [ ] Verify slide switching after pre-load is instant (no flash of baked text)
- [ ] Verify auto-scale produces readable text for all existing templates (spot-check 5+ templates)
- [ ] Verify "Re-render Slide" uses the auto-scaled fontSize (check VPS logs for `inputs` payload)
- [ ] Verify auto-scale does not fire on end slides or credit fields
- [ ] Verify cache invalidation after re-render (text-free BG re-fetches)
- [ ] Verify editor unmount aborts all in-flight pre-load requests (no memory leaks)
- [ ] Verify typing in Properties panel updates auto-scale within 50ms (no visible lag)

## Acceptance Criteria

### Pre-load

- [ ] Text-free BG for current slide begins fetching on editor mount (not on first interaction)
- [ ] Remaining slides are pre-fetched sequentially in the background
- [ ] Switching to a pre-loaded slide activates live text mode instantly (no 5-15s wait)
- [ ] User-selected slide gets priority over the pre-load queue
- [ ] End slides and templates with no text layers are skipped
- [ ] Text-free BG cache is invalidated after "Re-render Slide"
- [ ] Loading indicator shows while text-free BG is being fetched for current slide
- [ ] All in-flight fetches are aborted on editor unmount

### Auto-scale

- [ ] Text automatically scales to fill its bounding box (both shrink and grow)
- [ ] Empty/whitespace-only text uses defaultFontSize (no scaling)
- [ ] Credit fields and non-editable layers are excluded from auto-scale
- [ ] Auto-scaled fontSize is written to `layer_overrides` for VPS re-render sync
- [ ] Typing in Properties panel triggers auto-scale recalculation immediately
- [ ] Box resize via Transformer triggers auto-scale recalculation on transformEnd
- [ ] Per-layer `minFontSize` / `maxFontSize` bounds are respected

## Files to Create/Modify

| File | Action | Description |
|------|--------|-------------|
| `src/components/carousel-editor/CarouselEditor.tsx` | **Modify** | Pre-load queue, priority interruption, cache invalidation, loading state, ref-based guard |
| `src/components/carousel-editor/KonvaCanvas.tsx` | **Modify** | `fitTextToBox()` utility, auto-scale integration, fontSize → layer_overrides write |
| `src/components/carousel-editor/EditorCanvas.tsx` | **Modify** | Loading indicator overlay when text-free BG is fetching |
| `src/lib/carousel/template-layers.ts` | **Modify** | Add `minFontSize` / `maxFontSize` to `TemplateLayerDef`, set bounds for credit layers |

## References

- **Brainstorm**: `docs/brainstorms/2026-03-05-carousel-editor-performance-brainstorm.md`
- **Live text rendering plan**: `docs/plans/2026-03-04-feat-live-text-rendering-plan.md`
- **Stale closure gotcha**: `docs/solutions/logic-errors/use-callback-stale-closure-video-autosave-failure.md`
- **VPS render routing**: `docs/solutions/integration-issues/carousel-render-slide-wrong-vps-endpoint.md`
- **Konva Text API**: Konva's `Text.height()` returns auto-wrapped height when `width` is set but `height` is undefined
