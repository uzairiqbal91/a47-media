---
title: "feat: Refine Prompt UI Improvements — Frame Picker & Collapsed Prompt"
type: feat
status: completed
date: 2026-03-26
---

# feat: Refine Prompt UI Improvements — Frame Picker & Collapsed Prompt

## Overview

Two targeted UI improvements to the refinement chat panel:

1. **Frame thumbnails** — show one per row (full-width), conversation-style, instead of a horizontal strip
2. **Collapsed prompt** — show the AI's explanation/summary inline; the full refined prompt is hidden behind an "expand" button

---

## Problem Statement

### Thumbnails too small / wrong layout
The current frame picker renders thumbnails in a `flex flex-wrap` horizontal strip at 120×68px. On a narrow panel (~380px), only 2 fit per row and they feel small. A conversation-style layout — one frame per row, wider — makes it easier to evaluate visual quality and matches the chat bubble aesthetic.

### Full prompt is overwhelming
The raw video generation prompt can be 500–1500 characters. Showing it inline buries the conversation. The AI already returns an `explanation` (1–2 sentence summary of what changed) in `msg.content`. That should be the default view; the full prompt only needed when user clicks "View full prompt".

---

## Proposed Solution

### 1. Frame Thumbnails — One Per Row

Replace the `flex flex-wrap` strip with a vertical `flex flex-col` list. Each frame becomes a full-width card with a larger clickable image. The selection ring remains; the "Frame 1 / 2 / 3" label can be added as an overlay badge.

**Target dimensions**: full container width × auto height (16:9 aspect ratio). Container is ~88% of the panel width (~330px wide), so frames render at approx 330×186px — large enough to evaluate composition.

### 2. Collapsed Prompt with Expand

The refined prompt card currently shows:
```
Refined prompt
[full 500–1500 char prompt text]
```

New design:
```
[explanation text from msg.content — already 1-2 sentences]
[View full prompt ▾]  ← toggles expanded block
```

When expanded:
```
[explanation text]
[Hide prompt ▴]
─────────────────
[full refined prompt text, scrollable if long]
```

The `msg.content` field is already populated with the AI's `explanation`. No API change needed.

---

## Technical Approach

### Files to Change

| File | Change |
|---|---|
| `src/components/ai-videos/useRefinementChat.tsx` | 1. Change thumbnail layout from flex-wrap to flex-col. 2. Add per-message expand state for prompt. Replace refined prompt card with collapsed design. |
| `src/components/ai-videos/utils.ts` | No change needed — `msg.content` already holds explanation. |
| API routes | No change — `explanation` already returned and stored. |

### Expand State

Since expand state is per-message and per-render (not persisted), use a local `useState` inside `RefinementChatMessages`:

```typescript
const [expandedPrompts, setExpandedPrompts] = useState<Set<number>>(new Set())

function toggleExpand(idx: number) {
  setExpandedPrompts(prev => {
    const next = new Set(prev)
    next.has(idx) ? next.delete(idx) : next.add(idx)
    return next
  })
}
```

### Thumbnail Layout Change

Replace (in the Step 1 frame picker block):
```tsx
<div className="flex gap-1.5 flex-wrap">
  {capturedFrames.map((frame, idx) => (
    <button style={{ width: 120, height: 68 }} ...>
```

With:
```tsx
<div className="flex flex-col gap-2">
  {capturedFrames.map((frame, idx) => (
    <button className="relative w-full rounded-md overflow-hidden border-2 ... aspect-video" ...>
```

Using `aspect-video` (16:9) + `w-full` gives natural proportional sizing without hardcoded pixels.

### Collapsed Prompt Card

Replace the current refined prompt card:
```tsx
<div className="bg-muted/50 border border-border rounded-lg px-3 py-2">
  <p className="text-[10px] ... mb-1">Refined prompt</p>
  <p className="text-xs ...">{msg.refinedPrompt}</p>
</div>
```

With:
```tsx
<div className="bg-muted/50 border border-border rounded-lg px-3 py-2 space-y-1.5">
  {/* Explanation — always visible */}
  <p className="text-xs text-foreground leading-relaxed">{msg.content}</p>

  {/* Toggle */}
  <button
    type="button"
    onClick={() => toggleExpand(i)}
    className="flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground transition-colors"
  >
    {expandedPrompts.has(i) ? (
      <>Hide full prompt <ChevronUp className="h-3 w-3" /></>
    ) : (
      <>View full prompt <ChevronDown className="h-3 w-3" /></>
    )}
  </button>

  {/* Expanded prompt */}
  {expandedPrompts.has(i) && (
    <div className="border-t border-border pt-1.5">
      <p className="text-[10px] text-muted-foreground leading-relaxed max-h-32 overflow-y-auto">
        {msg.refinedPrompt}
      </p>
    </div>
  )}
</div>
```

Note: `ChevronUp` / `ChevronDown` from `lucide-react` (already a project dependency).

---

## Acceptance Criteria

- [x] Frame thumbnails render one per row, full-width, 16:9 aspect ratio
- [x] Selected frame has a clear ring highlight; unselected frames show ring on hover
- [x] The refined prompt card shows only the explanation text by default (not the full prompt)
- [x] "View full prompt" button toggles the full prompt visible (scrollable if >~5 lines)
- [x] "Hide full prompt" collapses it back
- [x] Expand state is per-message (expanding one doesn't expand others)
- [x] Both lightbox RefinementPanel path and left-panel VideoRefinementChat path work correctly
- [x] No layout breakage on 9:16 portrait video aspect ratios (thumbnails use aspect-video which is always 16:9 — acceptable for thumbnail preview)

---

## Dependencies & Risks

| Risk | Severity | Mitigation |
|---|---|---|
| `msg.content` sometimes empty or generic (e.g. "Here's your refined prompt:") | Low | Falls back gracefully — shows minimal text + expand button still works |
| `aspect-video` makes portrait video frames look squished | Low | Thumbnails are just visual references, not accurate previews. `object-cover` crops to center. |
| `expandedPrompts` state resets on re-render | None | Expected — not persisted by design |

---

## References

- Refined prompt card: `src/components/ai-videos/useRefinementChat.tsx:332-335`
- Frame picker block: `src/components/ai-videos/useRefinementChat.tsx:279-308`
- `msg.content` = explanation: `src/components/ai-videos/useRefinementChat.tsx:152`
- API returns explanation: `src/app/api/ai-videos/refine-prompt/route.ts:206-209`
- `AssistantMessage` type: `src/components/ai-videos/utils.ts:27`
