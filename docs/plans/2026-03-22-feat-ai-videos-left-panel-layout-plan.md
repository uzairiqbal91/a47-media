---
title: "feat: AI Videos Left Panel Layout Redesign"
type: feat
status: active
date: 2026-03-22
brainstorm: docs/brainstorms/2026-03-21-ai-videos-layout-redesign-brainstorm.md
figma: P7wPngn0cnzCokUtChbIPR (node 3:2 — Option B)
---

# feat: AI Videos Left Panel Layout Redesign

## Overview

Restructure the AI Videos page (`/dashboard/ai-videos`) from the current single-column layout (video grid + sticky bottom prompt bar) to a **two-column layout** with a fixed left panel for prompt/settings and a scrollable right panel for video history. This is a pure layout/CSS change — no business logic, API, or feature changes.

## Problem Statement

The current bottom-bar prompt layout has friction:
- Form overlaps/obscures video grid content
- Settings are hidden behind collapsed chips
- Users must scroll to see both form and history
- Form competes with content for vertical space

## Proposed Solution

**Option B from Figma**: Fixed left panel (340px) with vertically stacked form sections, scrollable right panel with 3-column video grid.

```
┌──────────┬──────────────────────────┐
│ PROMPT   │ My Videos  28    credits │
│ [text]   │                          │
│ 0/2000   │ [card] [card] [card]     │
│          │ [card] [card] [card]     │
│ REF FRMS │ [card] [card] [card]     │
│ [F] [L]  │                          │
│          │                          │
│ SETTINGS │                          │
│ Ratio    │                          │
│ Duration │                          │
│ Model    │                          │
│          │                          │
│ > Adv.   │                          │
│──────────│                          │
│[Generate]│                          │ ← sticky bottom
└──────────┴──────────────────────────┘
```

**Mobile (< 1024px)**: Stack vertically — collapsible form panel on top, grid below.

## Key Decisions

1. Left panel is 340px fixed, right panel fills remaining width
2. Generate button is **sticky at bottom** of left panel (always visible)
3. Left panel content scrolls independently (overflow-y-auto above sticky button)
4. Grid drops from 4 to 3 columns (cards ~320px wide)
5. Lightbox + refinement chat unchanged (overlays, independent of layout)
6. Mobile: vertical stack with collapsible form
7. All existing features preserved — zero logic changes

## Acceptance Criteria

- [ ] Desktop (>= 1024px): Left panel (340px) + right panel (flex-1) side by side
- [ ] Left panel contains: Prompt textarea, Reference Frames, Settings (Ratio/Duration/Model), Advanced options, Generate button
- [ ] Generate button sticky at bottom of left panel
- [ ] Left panel content scrolls when overflowing (settings + advanced both expanded)
- [ ] Right panel: header ("My Videos" + count + credits) + 3-column scrollable grid
- [ ] Mobile (< 1024px): Form collapses/stacks above grid
- [ ] Video generation, polling, webhooks still work
- [ ] Retry (focusPrompt) still works
- [ ] Refinement chat (overlay + lightbox) still works
- [ ] Credit display, 402/429 toasts still work
- [ ] Concurrency limits, queue position display still work
- [ ] Delete/cancel videos still works
- [ ] Processing shimmer + elapsed timer still works

## Implementation Plan

### Phase 1: Layout Shell (AiVideoStudio.tsx)

**File**: `src/components/ai-videos/AiVideoStudio.tsx`

Change root container from `flex-col` to `flex-row` for desktop:

```tsx
{/* Current */}
<div className="flex flex-col h-[calc(100vh-80px)] -mx-4 lg:-mx-8 -my-8 ...">
  {/* header */}
  {/* scrollable grid */}
  {/* sticky bottom form */}
</div>

{/* New */}
<div className="flex flex-col lg:flex-row h-[calc(100vh-80px)] -mx-4 lg:-mx-8 -my-8 ...">
  {/* Left panel — form (hidden on mobile, shown on desktop) */}
  <div className="hidden lg:flex lg:flex-col lg:w-[340px] lg:flex-none border-r border-border bg-card">
    {/* Scrollable form content */}
    <div className="flex-1 overflow-y-auto p-5 space-y-5">
      <VideoGeneratorForm ... />
    </div>
    {/* Sticky generate button — rendered outside scroll area */}
    {/* Or: Generate button stays inside VideoGeneratorForm but is sticky */}
  </div>

  {/* Right panel — header + grid */}
  <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
    {/* Header: "My Videos" + count + credits */}
    <div className="px-4 lg:px-6 py-3 border-b ...">
      ...
    </div>
    {/* Scrollable grid */}
    <div className="flex-1 overflow-y-auto px-4 lg:px-6 py-4">
      <VideoHistoryList ... />
    </div>
  </div>

  {/* Mobile: collapsible form panel (shown on mobile, hidden on desktop) */}
  <div className="lg:hidden ...">
    {/* Collapsible form — toggle button + panel */}
  </div>
</div>
```

**Key changes**:
- Remove `max-w-4xl mx-auto` from form wrapper
- Remove `sticky bottom-0 backdrop-blur-xl rounded-t-2xl shadow-lg` from form wrapper
- Move header inside right panel (was at top of everything)
- Add `border-r border-border` to left panel
- Keep `isRefining` overlay logic unchanged (it's absolute positioned)

**Gotcha (from past learnings)**: Don't use percentage widths on the left panel — use fixed `w-[340px]`. The ChatPanel collapse bug happened because `w-[38%]` on an unsized parent collapsed to nothing.

**Gotcha (from past learnings)**: The mobile form panel must not be a flex-row sibling that takes up space when hidden. Use `hidden lg:flex` (not `display: none` toggle) to prevent the mobile sidebar blank column bug.

### Phase 2: VideoGeneratorForm Restructure

**File**: `src/components/ai-videos/VideoGeneratorForm.tsx`

The form content stays mostly the same but needs layout adjustments for the vertical panel:

1. **Remove inline chips row** — ratio/resolution/duration/quantity are currently inline chips at the bottom of the main card. In the new layout, these become separate labeled rows in a "Settings" section.

2. **Add section labels** — "PROMPT", "REFERENCE FRAMES", "SETTINGS" labels (Montserrat 11px SemiBold, uppercase, `text-muted-foreground`)

3. **Settings section** — each setting gets its own row:
   - Aspect Ratio: label left, icon pills right
   - Duration: label left, pill toggle right (5s / 10s)
   - Model: label left, dropdown right (full width, 6px radius)

4. **Generate button** — keep inside `VideoGeneratorForm` but add a `sticky bottom-0 bg-card` wrapper so it pins to the bottom of the left panel's scroll area. This avoids extracting submit logic out of the form component and keeps the existing `onSubmit` handler intact.

5. **forwardRef / focusPrompt()** — unchanged, still works since the form is mounted.

6. **Frame upload slots** — same 64x64px boxes but arranged in a row with 12px gap under "REFERENCE FRAMES" label.

### Phase 3: VideoHistoryList Grid Update

**File**: `src/components/ai-videos/VideoHistoryList.tsx`

```tsx
{/* Current */}
<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">

{/* New — right panel is narrower, so adjust breakpoints */}
<div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
```

The right panel is ~1040px at 1440px viewport. With 24px padding each side, that's ~992px content. 3 columns of ~320px cards fits well. At smaller right-panel widths (1024-1280px viewport), 2 columns.

### Phase 4: Mobile Layout

**File**: `src/components/ai-videos/AiVideoStudio.tsx`

On mobile (< 1024px), the same `VideoGeneratorForm` instance renders in a bottom drawer instead of the left panel. **One form instance** — not a duplicate. Use CSS to reposition:

```tsx
{/* Single form instance — positioned by breakpoint */}
<div className={cn(
  // Desktop: left panel
  "lg:flex lg:flex-col lg:w-[340px] lg:flex-none lg:border-r lg:border-border lg:bg-card lg:relative",
  // Mobile: fixed bottom drawer (when open)
  mobileFormOpen
    ? "fixed inset-0 z-30 bg-black/50 flex flex-col justify-end lg:static lg:inset-auto lg:z-auto lg:bg-card"
    : "hidden lg:flex"
)}>
  <div className="bg-card rounded-t-2xl lg:rounded-none max-h-[80vh] lg:max-h-none overflow-y-auto flex-1 p-5">
    <VideoGeneratorForm ref={formRef} ... />
  </div>
</div>

{/* Mobile FAB to open form */}
{!mobileFormOpen && (
  <button
    className="lg:hidden fixed bottom-4 right-4 z-20 bg-primary text-white rounded-full p-4 shadow-lg"
    onClick={() => setMobileFormOpen(true)}
  />
)}
```

This ensures a single form instance, single ref, single state — no duplication.

### Phase 5: VideoCard Adjustments

**File**: `src/components/ai-videos/VideoCard.tsx`

Minor changes if needed:
- Cards will be wider (~320px vs ~232px) — the `aspect-video` ratio handles this automatically
- Info area padding matches Figma: `p-2.5` (10px h, 8px v)
- Metadata row: show ratio + separator + time ago (already exists)

### Phase 6: Figma Design Token Alignment

Only add classes where the current styling diverges from Figma. Most existing tokens already match. Specific additions:
- Section labels (new): `text-[11px] font-semibold uppercase tracking-wide text-muted-foreground`
- Generate button height: `h-[41px]` (currently unset)

## Files Changed

| File | Change |
|------|--------|
| `src/components/ai-videos/AiVideoStudio.tsx` | Layout shell: flex-col → flex-row, left/right panels |
| `src/components/ai-videos/VideoGeneratorForm.tsx` | Vertical layout, section labels, settings rows |
| `src/components/ai-videos/VideoHistoryList.tsx` | Grid: 4→3 columns, adjusted breakpoints |
| `src/components/ai-videos/VideoCard.tsx` | Minor padding/sizing tweaks if needed |

## Risk Analysis

| Risk | Mitigation |
|------|-----------|
| Left panel percentage width collapse | Use fixed `w-[340px]` not percentage (learned from ChatPanel bug) |
| Mobile form panel as flex sibling | Use `hidden lg:flex` pattern (learned from sidebar bug) |
| Polling/webhooks break on layout change | No logic changes — components stay mounted, only wrapper CSS changes |
| focusPrompt() breaks | Form still mounted via ref, focus still works |
| Scroll position lost on generation | Left and right panels scroll independently |

## References

- Figma: `P7wPngn0cnzCokUtChbIPR` node `3:2` (Option B: Left Panel)
- Brainstorm: `docs/brainstorms/2026-03-21-ai-videos-layout-redesign-brainstorm.md`
- Past learnings: `docs/solutions/ui-bugs/chat-panel-width-collapse-wrapper-div.md`
- Past learnings: `docs/solutions/ui-bugs/mobile-sidebar-blank-column-flex-layout.md`
- Past learnings: `docs/solutions/architecture-decisions/wizard-right-panel-context-redesign.md`
