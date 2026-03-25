---
title: "feat: AI Video Page Split Layout Redesign"
type: feat
status: active
date: 2026-03-11
brainstorm: docs/brainstorms/2026-03-11-ai-video-split-layout-brainstorm.md
---

# feat: AI Video Page Split Layout Redesign

## Overview

Redesign `/dashboard/ai-videos` from a vertical-stack layout (form → preview → grid) to a **persistent left/right split** — fixed form panel on the left, scrollable video history list on the right. Modelled on Kling AI's video UX.

```
┌─────────────────────┬──────────────────────────────────────────┐
│  LEFT (~380px)      │  RIGHT (flex-1, scrollable)              │
│  sticky/fixed       │                                          │
│                     │  [thumb] Cinematic drone shot...  2h ago │
│  Model selector     │          Seedance 1.5    ↓ ⊡ 🗑          │
│  Start/End frame    ├──────────────────────────────────────────┤
│  Prompt textarea    │  ▼ [expanded video player — 16:9 capped] │
│  Settings toggle    │    full prompt  [copy]                   │
│  [Generate]         │    [Download] [Copy link] [Delete]       │
│  (sticky bottom)    ├──────────────────────────────────────────┤
│                     │  [thumb] Joe Rogan podcast...    4h ago  │
│                     │          Seedance 1.5    ↓ ⊡ 🗑          │
└─────────────────────┴──────────────────────────────────────────┘
```

**Mobile (< 768px):** Stacks vertically — form on top, history list below.

---

## Technical Approach

### Layout Shell Pattern

Follow the established **CarouselEditor / ContentWizard bleed-out pattern** used throughout the codebase:

```tsx
// AiVideoStudio.tsx root — bleeds out of layout's padding
<div className="flex flex-col h-[calc(100vh-80px)] -mx-4 lg:-mx-8 -my-8">
  {/* Two-panel row */}
  <div className="flex flex-1 min-h-0 flex-col md:flex-row">
    {/* Left panel */}
    <div className="w-full md:w-[380px] md:flex-shrink-0 border-r border-border overflow-y-auto">
      <VideoGeneratorForm ... />
    </div>
    {/* Right panel */}
    <div className="flex-1 overflow-y-auto">
      <VideoHistoryList ... />
    </div>
  </div>
</div>
```

- `h-[calc(100vh-80px)]` accounts for the DashboardHeader (~57px + buffer, consistent with CarouselEditor)
- `-mx-4 lg:-mx-8 -my-8` negates the layout's `px-4 lg:px-8 py-8` to reclaim full-bleed
- `min-h-0` on the flex row is **essential** — without it, flex children overflow their container
- Left panel: `overflow-y-auto` — independently scrollable when form is tall (advanced options, frame slots)
- Mobile (`flex-col`): stacks vertically; desktop (`md:flex-row`): side by side

### Remove From AiVideoStudio
- The inner sticky header (`"AI Videos"` title bar) — redundant with dashboard header
- `min-h-screen` on the root div — fights `h-[calc(100vh-80px)]`
- `max-w-6xl mx-auto px-6 py-8 space-y-10` column layout
- `VideoPreview` inline render — replaced by inline expand in VideoHistoryList

---

## Implementation Phases

### Phase 1: Layout Shell + VideoHistoryList

**New file: `src/components/ai-videos/VideoHistoryList.tsx`**

Replaces `VideoLibraryGrid.tsx`. Renders a vertical list of `VideoRow` components.

Props (matches `VideoLibraryGrid`):
```ts
interface VideoHistoryListProps {
  videos: AiVideoGeneration[]
  onDelete: (id: string) => Promise<void>
  onRetry: (video: AiVideoGeneration) => void
  expandedId: string | null
  onToggleExpand: (id: string) => void
}
```

Empty state: `"Type a prompt to the left to generate your first AI video."` (update from current "above").

**State changes in `AiVideoStudio.tsx`:**
- Add `expandedId: string | null` state (replaces `previewVideo`)
- Change `handleSelect` to toggle: `setExpandedId(id => id === video.id ? null : video.id)`
- Auto-expand on completion: only if `expandedId === null`
  ```ts
  // In polling completion handler:
  if (newStatus === 'succeeded' && expandedId === null) {
    setExpandedId(videoId)
  }
  ```
- Retry: remove `window.scrollTo({ top: 0 })` → replace with `formTextareaRef.current?.focus()`
  - Pass a `textareaRef` from `VideoGeneratorForm` up via callback or forward ref

**Layout changes in `AiVideoStudio.tsx`:**
- Root div: `flex flex-col h-[calc(100vh-80px)] -mx-4 lg:-mx-8 -my-8`
- Remove sticky inner header
- Replace single-column content with two-panel row (see Layout Shell above)
- Delete `{previewVideo && <VideoPreview ... />}` render

**Page-level (`src/app/dashboard/ai-videos/page.tsx`):**
- Remove `<div className="flex-1 overflow-auto">` wrapper — the bleed-out div manages its own height

---

### Phase 2: VideoRow Component

**New file: `src/components/ai-videos/VideoRow.tsx`** (replaces `VideoCard.tsx`)

Each row is a horizontal entry in the history list. Three states: **in-progress**, **failed**, **completed (collapsed)**, **completed (expanded)**.

#### Collapsed Row Structure

```
┌──────────────────────────────────────────────────────────────┐
│ [thumb 80×52] │ prompt text... [copy icon]  │ model  2h ago  │
│               │                             │ ↓  ⊡  🗑       │
└──────────────────────────────────────────────────────────────┘
```

- Thumbnail: `w-20 h-[52px] shrink-0 rounded overflow-hidden` — small fixed size, `object-cover`
- Prompt: `flex-1 text-xs text-foreground line-clamp-2 pr-1` + always-visible copy icon (`opacity-60 hover:opacity-100`, `aria-label="Copy prompt"`, min 24×24px target)
- Meta: model badge + timestamp, right-aligned
- Actions row: Download (↓), Copy link (⊡), Delete (🗑) — icon buttons, always visible
- Whole row is a `<button>` for keyboard/click expand
- `aria-expanded={isExpanded}` on the row button

#### Expanded Row Structure

```
┌──────────────────────────────────────────────────────────────┐
│ ▼ prompt text (full, no clamp)                   [copy icon] │
│ ┌─────────────────────────────────────────────────────────┐  │
│ │              video player (max-h-[360px])               │  │
│ └─────────────────────────────────────────────────────────┘  │
│ [Download]  [Copy link]  [Delete]      Seedance 1.5  2h ago  │
└──────────────────────────────────────────────────────────────┘
```

- Video player: `w-full max-h-[360px] object-contain` — caps at 360px height (handles portrait 9:16 without making row enormous)
- Video: `autoPlay={false}` — user must click play (WCAG 1.4.2 compliance)
- Full prompt text, no `line-clamp`
- Actions row with labelled buttons (not icon-only)
- **Keep-alive pattern** (from `docs/solutions/ui-bugs/react-accordion-unmount-aborting-async-content-generation.md`): expanded content is `hidden` via CSS, not unmounted:
  ```tsx
  // Always mounted, hidden when collapsed
  <div className={isExpanded ? 'block' : 'hidden'}>
    <video ref={videoRef} src={video.video_url} controls />
    ...
  </div>
  ```
- Collapse trigger: clicking the row header again (toggle)
- Escape key: `onKeyDown` handler on the row to call `onToggleExpand(video.id)` when expanded
- Focus on collapse: return focus to the row button

#### In-Progress Row

```
┌──────────────────────────────────────────────────────────────┐
│ [shimmer 80×52] │ prompt text...  [copy icon]  │ model  Xs   │
│  [spinner]      │                             │ [Cancel]     │
└──────────────────────────────────────────────────────────────┘
```

- Shimmer: `animate-pulse` with `@media (prefers-reduced-motion: reduce) { animation: none }`
- Elapsed timer: `aria-hidden="true"` (timer updates every second — screen readers must not announce)
- Cancel: single-click, no confirmation (matches current behaviour)

#### Failed Row

```
┌──────────────────────────────────────────────────────────────┐
│ [error icon]  │ prompt text...  [copy icon]   │ model  2h ago│
│               │ error message (1 line, muted) │ [Retry] [Del]│
└──────────────────────────────────────────────────────────────┘
```

- Error message: `text-[10px] text-muted-foreground line-clamp-1` below prompt text (single line, not in thumbnail)
- Both Retry and Delete always visible

---

### Phase 3: Copy Prompt UX Fix

Update `PromptText` component in `VideoCard.tsx` (and carry over to `VideoRow.tsx`):

- Remove `opacity-0 group-hover/prompt:opacity-100` — always visible
- Set `opacity-60 hover:opacity-100 transition-opacity` for subtle always-present state
- Add `aria-label="Copy prompt"` to the button
- Ensure minimum `w-6 h-6` click target
- Position: inline after prompt text (not absolute overlay) to avoid clipping at line-clamp boundary

---

### Phase 4: Cleanup

- Delete `src/components/ai-videos/VideoPreview.tsx` — fully replaced by expanded row
- Delete `src/components/ai-videos/VideoLibraryGrid.tsx` — replaced by `VideoHistoryList.tsx`
- Delete `src/components/ai-videos/VideoCard.tsx` — replaced by `VideoRow.tsx`
- Update any imports in `AiVideoStudio.tsx`

---

## Acceptance Criteria

### Layout
- [ ] Left panel is always visible; right panel scrolls independently
- [ ] Left panel scrolls independently when form content exceeds viewport height
- [ ] On viewport < 768px, panels stack vertically (form top, history below)
- [ ] `h-[calc(100vh-80px)]` layout fills viewport without double-scroll
- [ ] Bleed-out `-mx-4 lg:-mx-8 -my-8` removes double padding from layout shell

### VideoRow — Collapsed
- [ ] Each completed row shows: thumb (hover-to-play), prompt (2-line clamp), copy icon, model badge, timestamp, download/copy/delete icons
- [ ] Copy prompt icon always visible (not hover-only), has `aria-label="Copy prompt"`, min 24×24px target
- [ ] Clicking a collapsed row expands it; clicking the expanded row collapses it (toggle)
- [ ] `aria-expanded` set correctly on row button

### VideoRow — Expanded
- [ ] Video player renders at max-h-[360px], `object-contain`, no autoplay
- [ ] Full prompt text shown (no line-clamp)
- [ ] Escape key collapses expanded row
- [ ] Focus returns to row button on collapse
- [ ] Expanded content kept mounted via CSS `hidden` (keep-alive, not conditional render)

### Auto-expand
- [ ] Video completes → auto-expands row only if no row is currently expanded
- [ ] Video completes while a row is manually expanded → no auto-expand (no interruption)

### Retry
- [ ] Retry prefills left panel form and focuses prompt textarea (no `window.scrollTo`)

### In-Progress Row
- [ ] Shimmer animation suppressed with `prefers-reduced-motion`
- [ ] Elapsed timer is `aria-hidden="true"`

### Failed Row
- [ ] Error message shown inline (1 line, below prompt text)
- [ ] Both Retry and Delete actions visible

### Empty State
- [ ] Empty state copy: "Type a prompt to the left to generate your first AI video."

### Copy Prompt (Global)
- [ ] Copy prompt always visible in all row states (collapsed, expanded, in-progress, failed)

---

## Files to Create

| File | Purpose |
|------|---------|
| `src/components/ai-videos/VideoHistoryList.tsx` | List wrapper; renders VideoRow items; empty state |
| `src/components/ai-videos/VideoRow.tsx` | Single row: collapsed + expanded states + in-progress + failed |

## Files to Modify

| File | Change |
|------|--------|
| `src/components/ai-videos/AiVideoStudio.tsx` | Layout shell, remove inner header, add `expandedId` state, fix auto-expand logic, fix retry focus |
| `src/app/dashboard/ai-videos/page.tsx` | Remove `flex-1 overflow-auto` wrapper |
| `src/components/ai-videos/VideoGeneratorForm.tsx` | Expose `textareaRef` via `forwardRef` or callback for retry focus |

## Files to Delete

| File | Reason |
|------|--------|
| `src/components/ai-videos/VideoPreview.tsx` | Replaced by expanded VideoRow |
| `src/components/ai-videos/VideoLibraryGrid.tsx` | Replaced by VideoHistoryList |
| `src/components/ai-videos/VideoCard.tsx` | Replaced by VideoRow |

---

## Key Gotchas (from Institutional Learnings)

1. **`min-h-0` is essential** on the flex panel row — without it, flex children overflow their container (`docs/solutions/architecture-decisions/wizard-right-panel-context-redesign.md`)
2. **Keep-alive for expanded video** — use CSS `hidden`, not `{isExpanded && <video>}` — prevents video from unmounting mid-play when row toggle changes (`docs/solutions/ui-bugs/react-accordion-unmount-aborting-async-content-generation.md`)
3. **Never animate layout `width`/`height`** on panels — use fixed dimensions + opacity/transform for transitions
4. **`window.scrollTo` breaks** in split layout — replace with textarea focus for retry prefill
5. **`h-[calc(100vh-80px)]`** not `calc(100vh-4rem)` — use 80px to match CarouselEditor's proven offset (actual header ~57px + buffer)
6. **Card-level action buttons** need `e.stopPropagation()` to prevent row expand/collapse toggle from firing when clicking Download/Delete

---

## References

- Brainstorm: `docs/brainstorms/2026-03-11-ai-video-split-layout-brainstorm.md`
- Pattern reference: `src/components/carousel-editor/CarouselEditor.tsx:477-553`
- Pattern reference: `src/components/wizard/ContentWizard.tsx:264-323`
- Keep-alive pattern: `docs/solutions/ui-bugs/react-accordion-unmount-aborting-async-content-generation.md`
- Right-panel sync pattern: `docs/solutions/architecture-decisions/wizard-right-panel-context-redesign.md`
- Dashboard layout: `src/app/dashboard/layout.tsx:46-72`
