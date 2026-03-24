---
title: "refactor: Video card grid + lightbox detail view"
type: refactor
status: completed
date: 2026-03-20
---

# refactor: Video card grid + lightbox detail view

Replace the expandable VideoRow (designed for list layout) with a visual VideoCard + VideoLightbox, matching the ImageCard/ImageLightbox pattern for consistency.

## Acceptance Criteria

- [x] **VideoCard.tsx** — New card component replacing VideoRow in the grid
  - Thumbnail on top (aspect-video, 16:9), 2-line clamped prompt below, timestamp
  - No action buttons on card surface
  - Hover: video auto-plays (muted), dark overlay with play icon
  - Three states: processing (shimmer + spinner + queue position + elapsed), failed (error icon + label), completed (video thumb)
  - Cancelled: greyed out with badge + click to retry/delete via lightbox
- [x] **VideoLightbox.tsx** — New lightbox overlay replacing inline expand
  - Full-screen overlay (`fixed inset-0 z-50 bg-black/90 backdrop-blur-sm`)
  - Centered video player with native controls (no auto-play)
  - Full prompt text below, timestamp, metadata
  - Action bar (pill-shaped): Download, Copy Prompt, Reuse Prompt, Refine, Delete
  - Arrow navigation (left/right, stop at boundaries — no wrap)
  - Keyboard: Escape closes, arrows navigate, Tab focuses buttons
  - Body scroll lock (`overflow: hidden` on body, `overflow-y-auto` on modal)
  - iOS: conditional `<a>` link for download (tap-hold to save)
  - Delete: closes lightbox (simplest behavior)
  - Processing view: spinner + queue position + elapsed + Cancel
  - Failed view: error label + suggestion + Retry/Refine/Delete
- [x] **VideoHistoryList.tsx** — Manages lightbox state
  - Keeps 4-column grid layout (`grid-cols-1 sm:2 lg:3 xl:4`)
  - Adds `lightboxIndex` state (null = closed)
  - Passes `onClick` to VideoCard → sets lightboxIndex
  - Renders VideoLightbox when lightboxIndex !== null
- [ ] **AiVideoStudio.tsx** — Minimal changes
  - Remove `expandedId` / `onToggleExpand` state (no longer needed)
  - Retry from lightbox → close lightbox + fill prompt bar (existing behavior)
  - Refine from lightbox → close lightbox + open refinement panel (existing behavior)
- [ ] **Delete VideoRow.tsx** after migration complete

## Implementation

### Phase 1: Create VideoCard.tsx

Follow `ImageCard.tsx` pattern exactly:

```tsx
// src/components/ai-videos/VideoCard.tsx
interface Props {
  video: AiVideoGeneration
  onClick: () => void
  onDelete: () => void
  onRetry: () => void
}
```

**Processing state** — shimmer card with spinner:
```tsx
<div className="rounded-lg overflow-hidden bg-muted animate-pulse aspect-video">
  <Loader2 className="animate-spin" />
  {/* Queue position + elapsed timer below */}
</div>
```

**Failed state** — error card:
```tsx
<div className="rounded-lg bg-destructive/5 border border-destructive/20 aspect-video">
  <AlertCircle /> + error label + retry link
</div>
```

**Completed state** — video thumbnail card:
```tsx
<div className="group cursor-pointer rounded-lg overflow-hidden bg-muted">
  <video ref={thumbRef} muted playsInline preload="metadata"
    className="w-full aspect-video object-cover" />
  {/* Hover overlay: bg-black/0 → bg-black/40 with play icon */}
  <div className="p-2">
    <p className="text-xs text-foreground line-clamp-2">{video.prompt}</p>
    <span className="text-[10px] text-muted-foreground">{timeAgo(...)}</span>
  </div>
</div>
```

### Phase 2: Create VideoLightbox.tsx

Follow `ImageLightbox.tsx` pattern exactly:

```tsx
// src/components/ai-videos/VideoLightbox.tsx
interface Props {
  videos: AiVideoGeneration[]
  currentIndex: number
  onClose: () => void
  onDelete: (id: string) => Promise<void>
  onRetry: (video: AiVideoGeneration) => void
  onRefine: (video: AiVideoGeneration) => void
}
```

Reuse from ImageLightbox:
- Keyboard nav (useEffect + keydown listener)
- Body scroll lock (useEffect + overflow)
- Arrow buttons (absolute positioned, ChevronLeft/ChevronRight)
- Close button (top-right, X icon)
- Delete confirmation (confirmDelete state + 3s timeout)
- Action bar pill: `bg-muted/50 backdrop-blur-xl rounded-full px-4 py-2 border border-border`

Video-specific additions:
- `<video controls>` instead of `<img>` for completed
- Processing view: spinner + queue + elapsed + cancel
- Failed view: categorized error + retry/refine
- `isIOS()` conditional download
- Copy prompt (not copy URL)

### Phase 3: Wire into VideoHistoryList + AiVideoStudio

**VideoHistoryList.tsx** changes:
```tsx
const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)

// Grid renders VideoCard with onClick={() => setLightboxIndex(index)}
// After grid: {lightboxIndex !== null && <VideoLightbox ... />}
```

**AiVideoStudio.tsx** changes:
- Remove `expandedId`, `onToggleExpand`, `handleToggleExpand`
- Pass `onRetry` and `onRefine` down through VideoHistoryList to VideoLightbox
- Retry/Refine callbacks close lightbox first, then perform action

### Phase 4: Cleanup
- [ ] Delete `VideoRow.tsx`
- [ ] Remove unused imports
- [ ] Verify TypeScript compiles clean

## Key Patterns to Preserve

From current VideoRow (must not lose):
- `timeAgo()` and `formatElapsed()` helper functions → move to shared utils or keep in VideoCard
- `categorizeVideoError()` import for failed state
- `isIOS()` / `downloadFile()` / `copyToClipboard()` from `./utils`
- `DeleteConfirmButton` pattern (showConfirm + 3s timeout)
- Queue position display (`video.queue_position`)
- Credits refunded badge (`video.credits_refunded`)
- iOS download as `<a target="_blank">` vs desktop `downloadFile()` blob

## Edge Cases (Defaults)

- **Delete last video in lightbox** → close lightbox
- **Video completes while lightbox open** → grid updates via polling; lightbox stays on current video
- **Processing card click** → lightbox shows queue position + elapsed + cancel
- **Retry** → creates new card (separate generation); closes lightbox
- **Refine** → opens refinement chat panel; closes lightbox
- **Mobile** → no hover; tap card → lightbox; actions always visible in lightbox

## References

- Pattern source: `src/components/ai-images/ImageCard.tsx`
- Pattern source: `src/components/ai-images/ImageLightbox.tsx`
- Current impl: `src/components/ai-videos/VideoRow.tsx` (to be replaced)
- Error categories: `src/lib/ai/video-error-categories.ts`
- Utils: `src/components/ai-videos/utils.ts`
- Brainstorm: `docs/brainstorms/2026-03-20-video-card-ux-cleanup-brainstorm.md`
