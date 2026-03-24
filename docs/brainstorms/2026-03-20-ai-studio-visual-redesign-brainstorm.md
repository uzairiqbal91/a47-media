# AI Videos & Images Visual Redesign

**Date**: 2026-03-20
**Status**: Brainstorm
**Scope**: Only `/dashboard/ai-videos` and `/dashboard/ai-images` pages and their components. Zero changes to rest of dashboard.

## What We're Building

A visual overhaul of the AI Videos and AI Images pages, transforming them from standard dashboard pages into a **creative-tool workspace** with a premium, Canva/Figma-like feel. The redesign uses a "Floating Panels" approach — dark workspace canvas with floating controls and content-first layout.

## Why This Approach

- Current pages look like generic dashboard forms — functional but uninspiring for a creative generation tool
- Users expect AI creative tools to feel premium and immersive (like Runway, Midjourney, Canva)
- "Floating Panels" maximizes content visibility (generated videos/images take 80%+ of screen)
- Self-contained within existing page routes — no structural changes to dashboard shell

## Key Decisions

### 1. Layout: Floating Panels on Dark Canvas
- Both pages use a dark/muted background as the "workspace canvas"
- Controls live in floating, rounded panels (bottom bar for prompt, side panels for settings)
- Content (video history, image gallery) is the hero — large thumbnails, hover interactions

### 2. AI Videos Page Redesign
**Current**: 380px fixed left form + scrollable history list (right panel)
**New**:
- Full-width video gallery as main canvas — large thumbnail cards with hover-to-play
- Floating bottom prompt bar (expands on focus) with settings inline or in a popover
- Video cards show: thumbnail, duration, status badge, model used
- In-progress: animated progress indicator (not just shimmer) with estimated time
- Failed/cancelled: clear visual state with inline retry
- Refinement chat: slides up as a floating panel over the canvas

### 3. AI Images Page Redesign
**Current**: Sticky top prompt bar + masonry grid + basic lightbox
**New**:
- Dark canvas background with upgraded masonry grid (soft shadows, rounded corners, spacing)
- Floating bottom prompt bar (same pattern as videos for consistency) — expandable with advanced options
- Grid cards: subtle hover lift, action icons on hover (download, retry, delete, use as reference)
- Lightbox: cinematic dark overlay, larger preview, smooth open/close animation, polished action bar
- Processing state: animated placeholder with pulsing gradient (not static shimmer)

### 4. Shared Design Language (Videos + Images only)
- Dark workspace background (e.g., `bg-zinc-950` or `bg-neutral-900`)
- Floating panels: `bg-zinc-900/80 backdrop-blur-xl rounded-2xl border border-white/10`
- Soft shadows and subtle gradients on cards
- Smooth micro-interactions (hover lifts, expand transitions, fade-ins)
- Content-first: minimize chrome, maximize generated content visibility
- Keep A47 brand teal as accent color for actions/highlights

### 5. Scope Boundaries
- ONLY affects components in `src/components/ai-videos/` and `src/components/ai-images/`
- ONLY affects pages `src/app/dashboard/ai-videos/` and `src/app/dashboard/ai-images/`
- NO changes to dashboard layout, sidebar, header, or shared design tokens
- API routes remain unchanged — this is purely a frontend visual overhaul

## Resolved Questions

1. **Mobile responsiveness**: Dark canvas everywhere — same creative-tool feel on mobile and desktop.
2. **Animation library**: Framer Motion (`motion` package, already installed) for panel transitions and layout shifts. CSS for simple hovers.
3. **Dark canvas contrast**: Hard cut — page content is dark, dashboard shell stays light. Clear boundary.

## Technical Notes

### Existing Dependencies Available
- `motion` (Framer Motion) — already installed
- `gsap` + `@gsap/react` — already installed
- Tailwind 3.4.1 — all styling via utility classes

### Files to Modify
**AI Videos** (6 files):
- `AiVideoStudio.tsx` — new canvas layout, floating panels
- `VideoGeneratorForm.tsx` — redesign as floating bottom bar
- `VideoHistoryList.tsx` — full-width gallery grid
- `VideoRow.tsx` — redesign as gallery card with richer states
- `VideoRefinementChat.tsx` — floating panel overlay
- `page.tsx` — may need dark background wrapper

**AI Images** (5 files):
- `AiImageStudio.tsx` — new canvas layout
- `ImagePromptBar.tsx` — redesign as floating bottom bar
- `ImageGrid.tsx` — enhanced masonry with dark theme
- `ImageCard.tsx` — richer card with hover interactions
- `ImageLightbox.tsx` — cinematic overlay redesign
- `page.tsx` — may need dark background wrapper
