# Video Page Overhaul Brainstorm

**Date**: 2026-02-22
**Status**: Ready for planning
**Scope**: Full rebuild of `/dashboard/video` + sidebar navigation integration

---

## What We're Building

A production-quality Video Studio page at `/dashboard/video` that:

1. **Adds Video as a 7th sidebar item** in the dashboard navigation
2. **Fully rebuilds the video page** to match the quality standard of the rest of the app (decomposed components, design system compliance, proper state management)
3. **Keeps HeyGen video creation self-contained** on its own page (separate from the main content wizard for now)

### Future Context
- AI Avatar (HeyGen) is intended to eventually become a **format spec** in the main content wizard, alongside Carousel, Short Audio, etc.
- Other video formats (Short Video, Long Video) are planned but not yet implemented
- This rebuild should be architected with that future integration in mind, but not implement it yet

---

## Why This Approach

The current video page is the only page in the dashboard that doesn't meet the app's quality bar:
- 1700-line monolithic component with 30+ useState hooks
- Hardcoded user ID, debug console.logs, wrong function name (`LibraryPage`)
- No component decomposition (every other complex page delegates to components)
- Duplicates the full articles browser unnecessarily
- Hidden from navigation — users can't discover it
- Inconsistent with design system tokens

Rebuilding it properly and adding it to navigation makes the feature discoverable and maintainable.

---

## Key Decisions

### 1. Navigation: 7th sidebar item
- Add "Video" (or "Video Studio") to sidebar as item #7
- Use a lucide-react icon (e.g., `Video`, `Film`, or `Clapperboard`)
- Add to `PAGE_TITLES` in DashboardHeader
- Accept that this expands beyond the previous "6 items" rule

### 2. Page layout: Simplified article picker + Video grid library
- **Article picker**: Search bar + recent articles grid. No category/region filters (the main articles page handles deep browsing)
- **Video library**: Thumbnail grid with article title, avatar used, creation date, status
- **Two-tab structure**: "Create" (article picker) and "My Videos" (generated video library)

### 3. Wizard UX: Keep as modal wizard
- 7-step modal flow stays (Language → Script → Avatar → Settings → Background → Voice → Generate)
- Each step becomes its own component (extracted from the monolith)
- Modal stays on the video page (no full-page navigation)

### 4. Component architecture
Break the monolith into:
- `VideoPage.tsx` — Page-level orchestrator with tabs
- `VideoArticlePicker.tsx` — Simplified article browser with search
- `VideoLibraryGrid.tsx` — Thumbnail grid of generated videos
- `VideoWizardModal.tsx` — Modal wrapper with step management
- `steps/LanguageStep.tsx` — Language selection
- `steps/ScriptStep.tsx` — Script generation + editing
- `steps/AvatarStep.tsx` — Avatar selection grid
- `steps/SettingsStep.tsx` — Aspect ratio, expression, talking style
- `steps/BackgroundStep.tsx` — Background image upload
- `steps/VoiceStep.tsx` — Voice selection with audio preview
- `steps/GenerateStep.tsx` — Review + generate + poll status

### 5. Code quality fixes
- Remove hardcoded user ID (use authenticated user)
- Remove all console.logs
- Rename function from `LibraryPage` to proper name
- Use semantic design tokens (no raw `bg-white`, use `bg-card`)
- Use shadcn/ui components (Button, Input, Badge, etc.) instead of raw HTML elements
- Proper TypeScript types (no `any`)

### 6. Video library grid design
- Thumbnail image (from HeyGen thumbnail_url or article hero image)
- Article title
- Avatar name
- Creation date
- Status badge (Processing/Completed/Failed)
- Click to preview video or download

---

## Open Questions

_None — all key decisions resolved._

---

## Resolved Questions

1. **Navigation placement** → 7th sidebar item (expanding beyond 6)
2. **Article browser scope** → Simplified picker (search + recent grid only)
3. **Wizard UX pattern** → Keep as modal wizard
4. **Video library display** → Grid with thumbnails + metadata
5. **Rebuild scope** → Full rebuild to match app quality
6. **Relationship to content wizard** → Separate for now; AI Avatar will eventually become a format spec in the main wizard
