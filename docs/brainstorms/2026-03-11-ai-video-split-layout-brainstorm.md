# AI Video Page — Split Layout Redesign

**Date:** 2026-03-11
**Status:** Ready for planning
**Related files:**
- `src/components/ai-videos/AiVideoStudio.tsx`
- `src/components/ai-videos/VideoGeneratorForm.tsx`
- `src/components/ai-videos/VideoLibraryGrid.tsx`
- `src/components/ai-videos/VideoCard.tsx`
- `src/components/ai-videos/VideoPreview.tsx`
- `src/app/dashboard/ai-videos/page.tsx`

---

## What We're Building

Redesign the AI Video dashboard (`/dashboard/ai-videos`) from a vertical stack layout to a **fixed left / scrollable right split layout** — similar to Kling AI's video generation UX.

The current layout stacks the form on top, then the video grid below. The new layout keeps the form always visible on the left while the full video history is browsable on the right without losing context.

---

## Layout Blueprint

```
┌─────────────────────┬──────────────────────────────────────────┐
│  LEFT PANEL         │  RIGHT PANEL (scrollable)                │
│  (fixed, ~380px)    │                                          │
│                     │  [thumb] Cinematic drone shot...  2h ago │
│  Model selector     │          Seedance 1.5    ↓ ⊡ 🗑          │
│  Start frame        │  ─────────────────────────────────────── │
│  End frame          │  ▼ [expanded video player]               │
│  Prompt textarea    │    prompt · actions (download/copy/del)  │
│  Advanced settings  │  ─────────────────────────────────────── │
│  [Generate]         │  [thumb] Joe Rogan podcast...    4h ago  │
│                     │          Seedance 1.5    ↓ ⊡ 🗑          │
└─────────────────────┴──────────────────────────────────────────┘
```

---

## Key Decisions

### 1. Layout structure
- **Left panel**: `w-[380px] shrink-0 h-[calc(100vh-header)] sticky top-[header-height] overflow-y-auto` — stays in view
- **Right panel**: `flex-1 overflow-y-auto` with its own scroll, full height of viewport
- The page outer wrapper becomes `flex h-[calc(100vh-header)]` instead of the current vertical stack

### 2. Right panel: horizontal list rows (not card grid)
Each video entry is a **wide horizontal row**:
- Left: small video thumbnail (~80×52px, hover-to-play)
- Middle: truncated prompt text + model badge + timestamp
- Right: action icons (download, copy link, delete)
- Clicking the row **expands inline** to show a larger player + full prompt + actions
- Only one row expanded at a time (clicking another collapses the previous)

### 3. Inline expand
- Expanded state replaces the compact row with a larger block
- Shows: `<video>` player at ~16:9, full prompt text, download + copy link buttons
- No modal/overlay — stays in the list flow
- Smooth height transition via CSS

### 4. Copy prompt UX fix
- Replace the hover-only hidden icon with an **always-visible small copy icon** at the right end of the prompt text
- Use `opacity-60 hover:opacity-100` so it's present but not distracting
- Applies to both the compact row view and expanded view
- Remove the `group-hover/prompt` visibility logic entirely

### 5. In-progress and failed rows
- Pending/processing: show shimmer thumbnail + spinner + elapsed timer
- Failed: show error icon thumbnail + "Failed" label + Retry button in actions slot
- Same horizontal row format as completed videos

---

## Component Changes

| Component | Change |
|-----------|--------|
| `AiVideoStudio.tsx` | Change outer layout from vertical stack to `flex h-screen` split |
| `VideoGeneratorForm.tsx` | Minor: add `overflow-y-auto` for scroll within left panel if form is tall |
| `VideoLibraryGrid.tsx` | Replace 3-col card grid with vertical list of `VideoRow` components |
| `VideoCard.tsx` | Replace with new `VideoRow.tsx` — horizontal layout, inline expand |
| `VideoPreview.tsx` | Remove entirely (replaced by inline expand in VideoRow) |

---

## What We're NOT Building
- No mobile-specific layout changes (mobile can stack vertically as fallback)
- No filtering/sorting of history
- No pagination (already using `.limit(50)`)
- No drag-to-reorder

---

## Resolved Questions
- **Preview placement** → Inline expand within the row (not modal, not left panel swap)
- **Row density** → Horizontal row list (not card grid)
- **Copy icon** → Always visible, not hover-only
- **Layout fidelity** → Close match to Kling AI (fixed left, scrollable right)
