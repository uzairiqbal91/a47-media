---
title: "feat: AI Videos & Images Visual Redesign"
type: feat
status: active
date: 2026-03-20
brainstorm: docs/brainstorms/2026-03-20-ai-studio-visual-redesign-brainstorm.md
---

# feat: AI Videos & Images Visual Redesign

## Overview

Transform the AI Videos (`/dashboard/ai-videos`) and AI Images (`/dashboard/ai-images`) pages from standard dashboard forms into a premium **creative-tool workspace** using a "Floating Panels" approach — dark canvas background, floating prompt bar, content-first gallery layout, and Framer Motion animations.

**Scope**: Only these two pages and their components. Zero changes to dashboard shell, sidebar, header, API routes, or any other pages.

## Problem Statement

The current AI generation pages look like generic dashboard forms — functional but uninspiring for a creative tool. The prompt input, history list, and gallery feel disconnected and utilitarian. Users expect AI creative tools to feel premium and immersive.

## Proposed Solution

### Dark Canvas Theming Strategy

Since the dashboard shell uses a light theme and these pages need dark surfaces, we scope the dark canvas using a **container class** approach:

```tsx
// Wrapper on each Studio page
<div className="ai-canvas bg-zinc-950 text-zinc-100">
  {/* All children inherit dark context */}
</div>
```

**Token mapping inside `.ai-canvas`**:
| Purpose | Token / Class |
|---|---|
| Canvas background | `bg-zinc-950` |
| Floating panel bg | `bg-zinc-900/80 backdrop-blur-xl` |
| Panel border | `border-white/10` |
| Card bg | `bg-zinc-900` or `bg-white/5` |
| Card hover | `bg-white/10` |
| Primary text | `text-zinc-100` |
| Muted text | `text-zinc-400` |
| Accent (actions, highlights) | `text-primary` (brand red #FF3C51) |
| Destructive | `text-destructive` |
| Input bg | `bg-white/5 border-white/10` |
| Input focus | `ring-primary/40 border-primary` |

**Hard cut boundary**: The `<main>` in dashboard layout has `bg-[#F9FAFB]`. The studio pages already cancel padding with `-mx-4 lg:-mx-8 -my-8`. The dark `bg-zinc-950` fills the entire content area, creating a clean hard cut at the header/sidebar edge.

### Component Hierarchy

```
AiVideoStudio (dark canvas wrapper)
├── VideoGallery (full-width, scrollable)
│   ├── GalleryHeader (sticky, blur bg, title + filters)
│   └── VideoCard[] (grid of cards with states)
├── FloatingPromptBar (fixed bottom, expandable)
│   └── forwardRef → focusPrompt() (preserved for retry flow)
└── RefinementPanel (floating overlay, slides up over bar)
```

```
AiImageStudio (dark canvas wrapper)
├── ImageGallery (full-width masonry, scrollable)
│   ├── GalleryHeader (sticky, blur bg, title + remaining count)
│   └── ImageCard[] (masonry grid with hover actions)
├── FloatingPromptBar (fixed bottom, expandable)
│   └── forwardRef → setPrompt() (preserved for "use as reference")
└── ImageLightbox (cinematic fullscreen overlay)
```

## Technical Approach

### Phase 1: Foundation — Dark Canvas + Floating Prompt Bar

Establish the shared layout pattern used by both pages.

#### 1a. Shared Floating Prompt Bar Component

Create a shared base component that both pages customize:

```
src/components/ai-studio/
  FloatingPromptBar.tsx    — shared expandable bottom bar
  StudioCanvas.tsx         — dark canvas wrapper with safe-area handling
```

**FloatingPromptBar behavior**:
- Collapsed: Single-line prompt input + submit button, ~60px tall
- Expanded (on focus or click): Multi-line textarea + settings row + advanced options, ~180px tall
- Collapse trigger: Submit, or click outside (with `useClickOutside`)
- Mobile: Expands to near-full-screen when keyboard is active
- Safe area: `pb-[env(safe-area-inset-bottom)]` on the bar container
- Reduced motion: `useReducedMotion()` → opacity fade instead of slide animation

**StudioCanvas wrapper**:
```tsx
<div className="ai-canvas flex flex-col h-[calc(100vh-80px)] -mx-4 lg:-mx-8 -my-8 bg-zinc-950 text-zinc-100">
  {children}
</div>
```

#### 1b. AI Videos — Canvas + Gallery Layout

**Files to modify**:
- [AiVideoStudio.tsx](src/components/ai-videos/AiVideoStudio.tsx) — Replace two-panel split with full-width canvas + floating bar
- [VideoGeneratorForm.tsx](src/components/ai-videos/VideoGeneratorForm.tsx) — Refactor into FloatingPromptBar (preserve `forwardRef`/`focusPrompt()`)
- [VideoHistoryList.tsx](src/components/ai-videos/VideoHistoryList.tsx) — Replace list with responsive grid gallery

**Layout change**:
```
BEFORE:                          AFTER:
┌──────────┬─────────────┐      ┌─────────────────────────┐
│ Form     │ History     │      │ Gallery Header (sticky)  │
│ (380px)  │ (flex-1)    │      ├─────────────────────────┤
│          │             │      │                         │
│          │             │      │   Video Card Grid       │
│          │             │      │   (full width, scroll)  │
│          │             │      │                         │
└──────────┴─────────────┘      ├─────────────────────────┤
                                │ Floating Prompt Bar     │
                                └─────────────────────────┘
```

**Gallery grid**: `grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4`

**Gallery header** (sticky top): Title "My Videos", sort/filter (optional future), count badge

#### 1c. AI Images — Canvas + Masonry Layout

**Files to modify**:
- [AiImageStudio.tsx](src/components/ai-images/AiImageStudio.tsx) — Wrap in dark canvas, move prompt to floating bar
- [ImagePromptBar.tsx](src/components/ai-images/ImagePromptBar.tsx) — Refactor into FloatingPromptBar variant (preserve `forwardRef`/`setPrompt()`)
- [ImageGrid.tsx](src/components/ai-images/ImageGrid.tsx) — Dark theme + improved spacing

**Layout change**:
```
BEFORE:                          AFTER:
┌─────────────────────────┐      ┌─────────────────────────┐
│ Sticky Prompt Bar (top) │      │ Gallery Header (sticky)  │
├─────────────────────────┤      ├─────────────────────────┤
│                         │      │                         │
│   Masonry Grid          │      │   Masonry Grid (dark)   │
│                         │      │                         │
└─────────────────────────┘      ├─────────────────────────┤
                                 │ Floating Prompt Bar     │
                                 └─────────────────────────┘
```

**Masonry columns**: `columns-1 sm:columns-2 lg:columns-3 xl:columns-4 gap-4`

---

### Phase 2: Card Redesign — Video Cards + Image Cards

#### 2a. VideoCard (replaces VideoRow)

**File**: [VideoRow.tsx](src/components/ai-videos/VideoRow.tsx) — Rename to `VideoCard.tsx`, redesign from list row to gallery card

**Card anatomy**:
```
┌─────────────────────────┐
│                         │
│   Thumbnail / Preview   │  ← 16:9 aspect, hover-to-play
│                         │
│   ▶ Duration badge      │  ← bottom-left overlay
│   ⚙ Model badge         │  ← bottom-right overlay
├─────────────────────────┤
│ Prompt text (truncated) │
│ Timestamp · Status      │
├─────────────────────────┤
│ [Download] [Copy] [Del] │  ← hover-visible action row
└─────────────────────────┘
```

**States**:
- **Generating**: Pulsing gradient placeholder (`animate-pulse` with `bg-gradient-to-br from-zinc-800 via-zinc-700 to-zinc-800`) + timer + cancel button overlay
- **Queued**: Same placeholder + "Position N in queue" badge
- **Failed**: Red-tinted card + error label + retry/refine buttons
- **Cancelled**: Grey-tinted card + retry button
- **Completed**: Thumbnail + hover-to-play + action row on hover

**Retry flow**: Clicking retry calls `focusPrompt(prompt)` on the floating bar via the preserved `forwardRef` — bar expands and pre-fills the prompt.

#### 2b. ImageCard Redesign

**File**: [ImageCard.tsx](src/components/ai-images/ImageCard.tsx) — Dark theme + richer hover state

**Card anatomy**:
```
┌─────────────────────────┐
│                         │
│   Generated Image       │  ← natural aspect ratio
│                         │
│   Hover overlay:        │
│   [⬇] [🔄] [🗑] [🔍]   │  ← download, retry, delete, open lightbox
└─────────────────────────┘
```

**States**:
- **Generating**: Pulsing gradient placeholder matching expected aspect ratio
- **Failed**: Red-tinted + retry link
- **Completed**: Image + dark hover overlay with action icons (Framer Motion fade in)

**Placeholder sizing for batch generation**: All placeholders appear simultaneously at submit time. Use a fixed aspect ratio (1:1 square) for placeholders to prevent reflow. Real images crossfade in at their natural aspect ratio — masonry handles the reflow smoothly since it's one card at a time.

---

### Phase 3: Lightbox + Refinement Panel

#### 3a. ImageLightbox Cinematic Redesign

**File**: [ImageLightbox.tsx](src/components/ai-images/ImageLightbox.tsx)

**Changes**:
- Background: `bg-black/90 backdrop-blur-sm` (darker, more cinematic)
- Image: Larger, centered with `max-h-[85vh] max-w-[90vw]` (currently more constrained)
- Open/close: Framer Motion `AnimatePresence` with scale + opacity (image scales from card position)
- Action bar: Floating bottom bar with pill-shaped buttons, `bg-zinc-900/80 backdrop-blur-xl rounded-full`
- Navigation: Left/right arrow buttons + keyboard arrows + swipe gestures on mobile
- Focus trap: `useFocusTrap()` on open, return focus on close
- Dismiss: Escape key, backdrop click, swipe down on mobile
- Reduced motion: Instant open/close with opacity-only transition

**Action bar items**: Download, Copy URL, Use as Reference, Retry, Delete (with 3s confirm timer)

#### 3b. VideoRefinementChat as Floating Panel

**File**: [VideoRefinementChat.tsx](src/components/ai-videos/VideoRefinementChat.tsx)

**Changes**:
- Currently: Replaces the left panel form (CSS `display:none` toggle)
- New: Floating panel that slides up from bottom, overlaying the prompt bar
- Dimensions: `max-w-lg mx-auto`, `max-h-[60vh]`
- Background: `bg-zinc-900/95 backdrop-blur-xl rounded-t-2xl`
- Dismiss: X button, Escape, or swipe down
- When open: Floating prompt bar hides (panel has its own input)
- Framer Motion: `motion.div` with `initial={{ y: '100%' }}` → `animate={{ y: 0 }}`

---

### Phase 4: Animations + Polish

#### 4a. Framer Motion Animations

Import pattern: `import { motion, AnimatePresence, useReducedMotion } from 'motion/react'`

| Element | Animation | Duration | Reduced Motion |
|---|---|---|---|
| Floating bar expand | `height` spring + `opacity` | 300ms, spring | Instant height, opacity fade 150ms |
| Floating bar collapse | Reverse of expand | 250ms | Instant |
| Video/Image card enter | `opacity: 0 → 1`, `scale: 0.95 → 1` | 200ms | Opacity only 150ms |
| Card hover actions | `opacity: 0 → 1` | 150ms | Opacity only 100ms |
| Lightbox open | `opacity: 0 → 1`, `scale: 0.9 → 1` | 300ms, spring | Opacity only 150ms |
| Lightbox close | Reverse | 200ms | Instant |
| Refinement panel slide | `y: '100%' → 0` | 350ms, spring | Opacity only 200ms |
| Progress shimmer | CSS `@keyframes` gradient sweep | Infinite 2s | Static grey bg |

Use the existing shared easing from [src/lib/animations.ts](src/lib/animations.ts): `[0.23, 1, 0.32, 1]`

#### 4b. Empty States

**AI Videos empty state**:
```
┌─────────────────────────────────┐
│                                 │
│     🎬 (large muted icon)      │
│                                 │
│   Create your first AI video    │
│   Type a prompt below to get    │
│   started                       │
│                                 │
│   [Try an example →]            │  ← clicks → focusPrompt("example prompt")
│                                 │
└─────────────────────────────────┘
```

**AI Images empty state**: Same pattern with camera icon and "Generate your first AI image"

#### 4c. Mobile Specifics

- Floating bar: `pb-[env(safe-area-inset-bottom)]` for iOS Safari safe area
- Floating bar expanded: Near full-screen on mobile (`max-h-[70vh]`) to accommodate keyboard
- Video gallery: `grid-cols-1` on mobile, `grid-cols-2` on sm+
- Image masonry: `columns-1` on mobile, `columns-2` on sm+
- Lightbox: Swipe down to dismiss (Framer Motion `drag="y"` with `dragConstraints`)
- Refinement panel: Full-height on mobile

---

## Acceptance Criteria

### Functional Requirements

- [ ] Both pages render with dark canvas background (`bg-zinc-950`)
- [ ] Hard cut between light dashboard shell and dark canvas is clean
- [ ] Floating prompt bar appears at bottom of both pages
- [ ] Prompt bar expands on focus, collapses on submit or click-outside
- [ ] Video gallery displays as responsive grid cards (not list rows)
- [ ] Image gallery maintains masonry layout with dark theme
- [ ] All existing video states work: generating (with timer), queued (with position), completed, failed, cancelled
- [ ] All existing image states work: generating (placeholder), completed, failed
- [ ] Video retry calls `focusPrompt()` on floating bar (forwardRef preserved)
- [ ] Image "use as reference" calls `setPrompt()` on floating bar (forwardRef preserved)
- [ ] Lightbox opens/closes with Framer Motion animation
- [ ] Lightbox has prev/next navigation (keyboard arrows + buttons)
- [ ] Lightbox actions: download, copy URL, use as reference, retry, delete (with confirm)
- [ ] Refinement chat opens as floating panel over prompt bar
- [ ] Empty states shown when no content exists
- [ ] 402 (credits) and 429 (rate limit) toasts work correctly
- [ ] Concurrent job limit (2) reflected in UI — submit disables with explanation when at limit

### Non-Functional Requirements

- [ ] `useReducedMotion()` respected — all animations degrade to opacity-only fades
- [ ] iOS Safari safe area insets applied to floating bar
- [ ] Lightbox has focus trap and returns focus on close
- [ ] No layout shift during image batch generation (fixed-size placeholders)
- [ ] Responsive: works on mobile (1 col), tablet (2 col), desktop (3-4 col)
- [ ] No changes to API routes, dashboard shell, sidebar, header, or other pages
- [ ] Uses semantic design tokens per CLAUDE.md (no hardcoded `text-neutral-*`)
- [ ] No glassmorphism (`bg-white/40 backdrop-blur-xl`)

### Quality Gates

- [ ] All existing functionality preserved (no regressions)
- [ ] Framer Motion animations smooth at 60fps
- [ ] Page load under 2s on 3G throttled connection
- [ ] No `console.log` in production code

## Files to Create

```
src/components/ai-studio/
  StudioCanvas.tsx          — dark canvas wrapper (shared)
  FloatingPromptBar.tsx     — expandable bottom prompt bar (shared base)
```

## Files to Modify

```
AI Videos (6 files):
  src/components/ai-videos/AiVideoStudio.tsx       — new canvas layout
  src/components/ai-videos/VideoGeneratorForm.tsx   — refactor into FloatingPromptBar
  src/components/ai-videos/VideoHistoryList.tsx     — replace with grid gallery
  src/components/ai-videos/VideoRow.tsx             — redesign as VideoCard
  src/components/ai-videos/VideoRefinementChat.tsx  — floating panel overlay
  src/app/dashboard/ai-videos/page.tsx              — dark canvas wrapper

AI Images (5 files):
  src/components/ai-images/AiImageStudio.tsx        — new canvas layout
  src/components/ai-images/ImagePromptBar.tsx       — refactor into FloatingPromptBar
  src/components/ai-images/ImageGrid.tsx            — dark theme masonry
  src/components/ai-images/ImageCard.tsx             — dark card + hover actions
  src/components/ai-images/ImageLightbox.tsx        — cinematic redesign
  src/app/dashboard/ai-images/page.tsx              — dark canvas wrapper
```

## Implementation Order

1. **Phase 1** (Foundation): `StudioCanvas` + `FloatingPromptBar` → wire into both pages
2. **Phase 2** (Cards): VideoCard + ImageCard redesigns
3. **Phase 3** (Overlays): Lightbox + Refinement panel
4. **Phase 4** (Polish): Animations, empty states, mobile, reduced motion

Each phase is independently shippable — the page works at each checkpoint.

## Risk Analysis

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| forwardRef breakage on retry/reference flow | Medium | High | Write the ref wiring first, test before visual work |
| Dark tokens clash with light dashboard tokens | Low | Medium | Scoped `.ai-canvas` class, no global token changes |
| Mobile floating bar behind iOS Safari chrome | High | High | `env(safe-area-inset-bottom)` padding, test on real device |
| Framer Motion bundle size increase | Low | Low | Already in deps, tree-shaking handles unused exports |
| Layout shift during image batch load | Medium | Medium | Fixed-size placeholders, crossfade on completion |

## Revert / Rollback Plan

**Branch**: `feat/ai-studio-redesign`
**Baseline commit**: `ced9cdd` — snapshot of all files before any redesign changes

### Option 1: Reset everything to pre-redesign state
```bash
git checkout feat/ai-studio-redesign
git reset --hard ced9cdd
```

### Option 2: Revert only specific files
```bash
# Revert AI Videos components
git checkout ced9cdd -- src/components/ai-videos/

# Revert AI Images components
git checkout ced9cdd -- src/components/ai-images/

# Revert page files
git checkout ced9cdd -- src/app/dashboard/ai-videos/ src/app/dashboard/ai-images/

# Delete new shared components (didn't exist before)
rm -rf src/components/ai-studio/
```

### Option 3: Abandon branch entirely
```bash
git checkout feat/stress-test-byteplus60
git branch -D feat/ai-studio-redesign
```

## References

- Brainstorm: [docs/brainstorms/2026-03-20-ai-studio-visual-redesign-brainstorm.md](docs/brainstorms/2026-03-20-ai-studio-visual-redesign-brainstorm.md)
- Current video components: [src/components/ai-videos/](src/components/ai-videos/)
- Current image components: [src/components/ai-images/](src/components/ai-images/)
- Animation utilities: [src/lib/animations.ts](src/lib/animations.ts)
- Dashboard layout: [src/app/dashboard/layout.tsx](src/app/dashboard/layout.tsx)
- Design system rules: CLAUDE.md lines 291-303
