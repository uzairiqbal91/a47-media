# Create Workflow UX Improvements

**Date**: 2026-02-25
**Status**: Ready for planning
**Scope**: 5 UX improvements across wizard Steps 2-7

---

## What We're Building

Five targeted UX improvements to the Create Content wizard (Steps 2-7) that improve visual consistency, fix a data bug, restore lost information, add storyboard visualization, and reorganize the content output layout.

---

## Improvement 1: House Lens Cards (Step 2 Right Panel)

### Problem
The right panel in Step 2 uses generic `WizardCard` components that show a simplified view (title, subtitle, description, badges). The House Lens page uses `LensSummaryCard` with richer structured fields (Audience, Tone, Topics chips, Summary).

### Decision
Replace `WizardCard` with `LensSummaryCard` (which already has `variant="selection"` with click handlers and selection state). Maintain the `CardSlider` carousel scrolling format.

### Key Details
- `LensSummaryCard` is already built with a selection variant — no new component needed
- Fields that will now be visible: Audience, Tone, Topics (chip badges, max 3), Summary paragraph
- Icon coloring uses 6-color rotation (Red, Teal, Purple, Gold, Navy, Cyan)
- Selection state: checkmark + border highlight (already implemented in selection variant)
- Delete button and Active badge are listing-only features — won't appear in wizard

### Files to Change
- `/src/components/wizard/Step2SelectLens.tsx` — Replace WizardCard rendering with LensSummaryCard
- `/src/components/lens/LensSummaryCard.tsx` — May need minor adjustments for carousel context

---

## Improvement 2: Format Selection (Step 3)

### Bug Fix: Graphics Shows 0 Subcategories
**Root cause**: Category key mismatch. `CATEGORIES` array uses `key: 'graphics'` (plural) but the `format_specs` table stores `format = 'graphic'` (singular). The grouping logic `formatsByCategory['graphics']` returns `undefined` because specs are grouped under `'graphic'`.

**Fix**: Change `key: 'graphics'` to `key: 'graphic'` in Step3SelectFormat.tsx line 55. One-character fix. This will surface all 6 graphic subcategories: Carousel 5, Carousel 7, Carousel 10, Quote Card, Single-page carousel, Infographic.

### Video Subcategories Explanation
Video subcategories do NOT come from `format_specs` — they come from a separate `video_types` table (created Feb 20, 2026). This is intentional because video types need additional metadata (`worker_mode`, `scene_config`, `storyboard_rules`, `expander_rules`) that doesn't fit the `format_specs` schema.

**Current 3 video types** (from `video_types` table):
1. AI Presenter + B-Roll (`worker_mode: 'presenter'`)
2. Voiceover + B-Roll (`worker_mode: 'voiceover'`)
3. Kinetic Text Cards (`worker_mode: 'kinetic'`)

The count badge for video uses `videoTypes.length` while other categories use `formatsByCategory[key].length`. This dual-source approach is by design.

### Subcategory Card Enhancement (Right Panel)
**Direction**: Visual preview cards — cards with a representative thumbnail/illustration for each format type, plus title and key metric.

**Design approach**:
- Each subcategory gets a distinctive visual thumbnail or illustration (static or generated)
- Title below the thumbnail
- One key metric badge (e.g., "5 slides", "60-180s", "9:16 portrait")
- Brief description text
- Selected state with border highlight
- Maintain `CardSlider` carousel scrolling

**Thumbnail sources** (options to explore in planning):
- Static illustrations/icons per format type (simplest, most consistent)
- Format-specific preview mockups (e.g., mini carousel preview, video frame preview)
- Abstract pattern/color per category that maps to brand design system

### Files to Change
- `/src/components/wizard/Step3SelectFormat.tsx` — Fix 'graphics' key, enhance card rendering
- New or enhanced card component for visual preview style

---

## Improvement 3: Angle Detail Cards (Step 4 Right Panel)

### Problem
The right panel currently renders generic `WizardCard` components for angles (title, thesis excerpt, 3 badges). The `AngleDetailView` component exists and was previously used, but got replaced with the simpler card. This loses important decision-making information.

### Decision
Restore `AngleDetailView` in the right panel carousel. Use existing fields only (no new fields added).

### Fields Restored in AngleDetailView
- Title + Angle Type Badge + Recommended Badge
- One-Sentence Thesis (labeled section)
- Engagement Potential card (color-coded: green/yellow/gray with emoji + level + reason)
- Lens Alignment card (color-coded: teal/blue/gray with emoji + score + note)
- Key Focus Areas (bulleted list in muted box)
- Why This Works / Rationale (paragraph in muted box)

### Note on Hidden Fields
The AI generates additional fields not displayed: `suggested_hook`, `key_quote`, `emotional_arc`, `explicit_support`, `risk_level`. These are intentionally left hidden for now to keep the card focused. Can be added later if needed.

### Files to Change
- `/src/components/wizard/Step4GenerateAngles.tsx` — Switch right panel from WizardCard to AngleDetailView
- `/src/components/wizard/right-panels/AngleDetailView.tsx` — No changes expected (already works)

---

## Improvement 4: Storyboard Images for Video (Step 5)

### Problem
Video storyboard beats are text-only (visual description, narration, shot type, etc.). There's no visual reference for what each beat will look like, making it hard to assess the visual flow.

### Decision
Auto-generate storyboard images alongside storyboard text for video format only. Images are 4:3 aspect ratio at 1080x1440px, generated using DashScope wan2.6-image (already integrated in VPS worker for T2I).

### Key Details
- **When**: Images generate automatically when the storyboard is first generated
- **Model**: DashScope wan2.6-image (text-to-image, SSE endpoint)
- **Dimensions**: 1080x1440px (4:3, shorter side = 1080px)
- **Prompt source**: Each beat's `visual_description` field (possibly enriched with shot type context)
- **Display**: Image shown above or alongside beat details in right panel (StoryboardSectionView)
- **Progressive loading**: Beats can show placeholder/skeleton while images generate
- **Storage**: Upload to Supabase storage (e.g., `A47/Storyboard/` bucket prefix)
- **Only for video format**: Other formats (text, audio, graphic) skip this entirely

### Architecture Considerations
- Storyboard generation happens server-side via `/api/runs/[id]/storyboard/route.ts`
- Image generation can be fire-and-forget (like n8n images) with frontend polling
- OR synchronous per-beat (slower but simpler)
- Need to store image URLs — could use a new column on storyboard artifact or embed in beat data

### Files to Change
- `/src/app/api/runs/[id]/storyboard/route.ts` — Trigger image generation after storyboard text
- `/src/components/wizard/right-panels/StoryboardSectionView.tsx` — Display beat images
- New: Image generation utility (DashScope T2I call for storyboard)
- New or reuse: Supabase storage upload for storyboard images

---

## Improvement 5: Content Output Layout (Steps 6-7)

### Problem
For video format, the video player and progress polling UI are currently in the LEFT panel. For other formats, content output is split between left and right panels. This is inconsistent — all produced content should be on the right panel.

### Decision
- **Left panel**: Controls only (refinement presets, voice selection, version controls, download buttons, generate/regenerate)
- **Right panel**: ALL content output (video player, carousel slides, infographic image, audio player, text content)

### Current State vs Target

| Element | Current Location | Target Location |
|---------|-----------------|-----------------|
| Video player + progress | Left panel | Right panel |
| Video download button | Left panel | Left panel (control) |
| Carousel slides | Right panel | Right panel (no change) |
| Infographic image | Right panel | Right panel (no change) |
| Audio player | Right panel | Right panel (no change) |
| Text content | Right panel | Right panel (no change) |
| Refinement presets | Left panel | Left panel (no change) |
| Voice selection | Left panel | Left panel (no change) |
| Version controls | Left panel | Left panel (no change) |
| Aspect ratio selector | Left panel | Left panel (no change) |

### Key Change
Move video player (`<video>` element), video polling progress UI (spinner, progress bar, stage text), and video error state from `Step6GenerateContent.tsx` left panel into `ContentOutputView.tsx` right panel.

### Files to Change
- `/src/components/wizard/Step6GenerateContent.tsx` — Remove video player/polling from left panel, pass video state to right panel
- `/src/components/wizard/right-panels/ContentOutputView.tsx` — Add video player, progress, and error display

---

## Resolved Questions

1. **Graphics 0 count** — Confirmed bug: singular/plural mismatch (`graphic` vs `graphics`). One-character fix.
2. **Video subcategories source** — Intentionally from `video_types` table (not `format_specs`). By design for richer metadata.
3. **Storyboard image model** — DashScope wan2.6-image (already integrated).
4. **Storyboard image timing** — Auto-generate with storyboard (progressive loading).
5. **Angle card detail level** — Restore existing AngleDetailView fields only.
6. **Content output layout** — Left = controls only, Right = all output.
7. **Subcategory card style** — Visual preview cards with thumbnails.

---

## Implementation Order (Suggested)

1. **Bug fix first**: Graphics category key fix (5 minutes, one-character change)
2. **Step 2 lens cards**: Swap WizardCard → LensSummaryCard (low risk, component exists)
3. **Step 4 angle cards**: Restore AngleDetailView in carousel (low risk, component exists)
4. **Step 6-7 layout**: Move video output to right panel (medium risk, state management changes)
5. **Step 3 visual cards**: Design and implement preview card style (medium effort, new design)
6. **Step 5 storyboard images**: Full new feature (highest effort — API integration, storage, polling)
