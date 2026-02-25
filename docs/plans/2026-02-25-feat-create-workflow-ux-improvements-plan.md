---
title: "feat: Create Workflow UX Improvements"
type: feat
status: completed
date: 2026-02-25
origin: docs/brainstorms/2026-02-25-create-workflow-ux-improvements-brainstorm.md
---

# Create Workflow UX Improvements

## Overview

Five targeted UX improvements to the Create Content wizard (Steps 2-7) that improve visual consistency, fix a data bug, restore lost angle detail information, add storyboard image visualization for video, and reorganize the content output layout.

## Problem Statement / Motivation

The wizard right panel has accumulated inconsistencies over time:
1. Lens cards in the wizard use a generic `WizardCard` while the House Lens page has a richer `LensSummaryCard` with structured fields — visual inconsistency
2. Graphics format shows 0 subcategories due to a singular/plural key mismatch — live bug
3. Angle cards lost their detailed view when `WizardCard` replaced `AngleDetailView` — users can't assess angles properly
4. Video storyboard beats are text-only with no visual reference — hard to assess visual flow
5. Video output renders in the left panel while all other format outputs are in the right panel — layout inconsistency

(see brainstorm: docs/brainstorms/2026-02-25-create-workflow-ux-improvements-brainstorm.md)

## Proposed Solution

Six implementation phases, ordered from lowest risk to highest effort:

1. **Bug fix**: Change `'graphics'` to `'graphic'` to match DB column value
2. **Step 2**: Swap `WizardCard` for `LensSummaryCard` in right panel carousel
3. **Step 4**: Restore `AngleDetailView` in right panel carousel
4. **Steps 6-7**: Move video output to right panel `ContentOutputView`
5. **Step 3**: Redesign subcategory cards with visual preview style
6. **Step 5**: Auto-generate storyboard images for video beats via DashScope T2I

---

## Phase 1: Fix Graphics Category Key Bug

### Problem
`Step3SelectFormat.tsx` line 55 uses `key: 'graphics'` (plural) but `format_specs.format` column stores `'graphic'` (singular). The grouping logic `formatsByCategory['graphics']` returns `undefined` → 0 subcategories shown.

### Changes

**`/src/components/wizard/Step3SelectFormat.tsx` (line 55)**
```tsx
// BEFORE
{ key: 'graphics', meta: { ... } }

// AFTER
{ key: 'graphic', meta: { ... } }
```

**`/src/types/wizard.ts` (line 19)**
```tsx
// BEFORE
export type FormatCategory = 'video' | 'audio' | 'text' | 'graphics'

// AFTER
export type FormatCategory = 'video' | 'audio' | 'text' | 'graphic'
```

**`/src/lib/wizard/format-config.ts` (line 24)**
```tsx
// BEFORE
return f === 'text' || f === 'audio' || f === 'graphics'

// AFTER
return f === 'text' || f === 'audio' || f === 'graphic'
```

### Critical Note on `shouldSkipStoryboard`
Currently `shouldSkipStoryboard` checks `f === 'graphics'` which NEVER matches the DB value `'graphic'`, meaning graphic formats currently DO go through the storyboard step. The actual storyboard skip for specific graphic sub-formats (Quote Card, Single-page carousel) is handled by `isStoryboardExempt()` at line 63 which checks `SKIP_STORYBOARD_ENTIRELY`.

After fixing to `'graphic'`, `shouldSkipStoryboard` WILL now match for all graphic formats. This means Carousel 5/7/10 and Infographic would ALSO skip the storyboard step. We need to verify this is the intended behavior:

- **Carousel 5/7/10**: Currently DO get storyboards (via two-step: structure → copy). Check if the storyboard step is actually used for these, or if their generation bypasses it. If storyboards are needed, we must NOT include `'graphic'` in `shouldSkipStoryboard`.
- **Infographic**: Currently gets a storyboard. Same check needed.

**Safest fix**: Remove `'graphics'` entirely from `shouldSkipStoryboard` (it was dead code). Keep graphic storyboard skip logic in `isStoryboardExempt()` only, which already handles Quote Card and Single-page carousel correctly.

```tsx
// SAFEST FIX for shouldSkipStoryboard
export function shouldSkipStoryboard(formatCategory: string | null | undefined): boolean {
  const f = (formatCategory || '').toLowerCase()
  return f === 'text' || f === 'audio'
  // 'graphic' removed — specific graphic sub-formats handled by isStoryboardExempt()
}
```

### Acceptance Criteria
- [x] Graphics category shows 6 subcategories (Carousel 5, 7, 10, Quote Card, Single-page, Infographic) — `Step3SelectFormat.tsx`
- [x] `FormatCategory` type updated to `'graphic'` — `wizard.ts`
- [x] `shouldSkipStoryboard` no longer has dead `'graphics'` check — `format-config.ts`
- [x] Carousel formats still go through storyboard step (regression test)
- [x] All references to `'graphics'` as format category updated across codebase

### Files to Change
- `/src/components/wizard/Step3SelectFormat.tsx` (line 55)
- `/src/types/wizard.ts` (line 19)
- `/src/lib/wizard/format-config.ts` (line 24)
- Grep for any other `'graphics'` references in format context

---

## Phase 2: Step 2 — Lens Cards (Right Panel)

### Problem
Right panel uses generic `WizardCard` with abbreviated data. The House Lens page uses `LensSummaryCard` with structured fields (Audience, Tone, Topics, Summary).

### Decision
Replace `WizardCard` with `LensSummaryCard` (variant="selection") in the CardSlider carousel (see brainstorm: Improvement 1).

### Changes

**`/src/components/wizard/Step2SelectLens.tsx` (lines 55-94)**

Replace the WizardCard rendering with LensSummaryCard:

```tsx
// BEFORE (each card in the CardSlider)
<WizardCard
  icon={<Dna ... />}
  title={lens.name}
  subtitle={cardSummary?.tone}
  description={cardSummary?.summary}
  badges={badges}
  selected={selectedLensId === lens.id}
  onClick={() => setSelectedLensId(lens.id)}
/>

// AFTER
<LensSummaryCard
  lensName={lens.name}
  cardSummary={cardSummary}
  variant="selection"
  isSelected={selectedLensId === lens.id}
  onSelect={() => {
    setSelectedLensId(lens.id)
    // Sync CardSlider index
  }}
  iconColor={ICON_COLORS[index % ICON_COLORS.length]}
  isAnimated={false}
/>
```

### CardSlider/LensSummaryCard Interaction
`LensSummaryCard` (variant="selection") has its own `onClick` handler. Inside `CardSlider`, clicking the card fires `onSelect` but does NOT fire `onIndexChange`. To prevent desync between selection state and slider navigation:

**Option A (Recommended)**: Make `LensSummaryCard` display-only inside the slider. Remove `onSelect` prop. Selection happens via left panel list or slider arrows/dots. The `CardSlider` already syncs its `activeIndex` with the selected lens index.

**Option B**: In the `onSelect` handler, also call the parent's index change to sync the slider. This requires lifting the slider's index state.

Recommend **Option A** — the left panel list already handles selection, and the right panel is for viewing detail.

### Acceptance Criteria
- [x] Right panel carousel shows `LensSummaryCard` with structured fields (Audience, Tone, Topics chips, Summary)
- [x] Card styling matches House Lens page (icon colors, typography, field layout)
- [x] Selection state syncs correctly between left panel list and right panel carousel
- [x] Carousel navigation (arrows, dots, keyboard) works correctly
- [x] Lenses with missing `cardSummary` fields render gracefully (title-only fallback)
- [x] No animation conflicts between `LensSummaryCard` and `CardSlider` transitions

### Files to Change
- `/src/components/wizard/Step2SelectLens.tsx` — Replace WizardCard with LensSummaryCard
- `/src/components/lens/LensSummaryCard.tsx` — Possibly adjust padding/sizing for carousel context

---

## Phase 3: Step 4 — Restore Angle Detail View (Right Panel)

### Problem
Right panel uses `WizardCard` (title, thesis excerpt, 3 badges) instead of `AngleDetailView` (full structured detail with engagement, lens alignment, focus areas, rationale).

### Decision
Restore `AngleDetailView` in the CardSlider carousel. Existing fields only — no new fields (see brainstorm: Improvement 3).

### Changes

**`/src/components/wizard/Step4GenerateAngles.tsx` (lines 73-115)**

Replace WizardCard rendering with AngleDetailView:

```tsx
// BEFORE
const cards = angles.map((angle, index) => (
  <WizardCard
    key={index}
    icon={<Lightbulb className="w-5 h-5" />}
    title={angle.angle_title || angle.title || `Angle ${index + 1}`}
    subtitle={angle.one_sentence_thesis}
    description={angle.rationale || angle.description}
    badges={badges}
    selected={selectedAngleIndex === index}
    onClick={() => handleSelectAngle(index)}
  />
))

// AFTER
const cards = angles.map((angle, index) => (
  <AngleDetailView key={index} angle={angle} />
))
```

### Notes
- `AngleDetailView` is display-only (no click handler) — selection happens via left panel list or slider navigation
- Component already exists at `/src/components/wizard/right-panels/AngleDetailView.tsx` (128 lines) with all necessary rendering
- Motion animations in `AngleDetailView` (`sectionCardStagger`, `sectionCardItem`) should work well inside `CardSlider`'s `AnimatePresence`

### Acceptance Criteria
- [x] Right panel shows full angle detail: title, type badge, recommended badge, thesis, engagement potential (color-coded), lens alignment (color-coded), key focus areas, rationale
- [x] Carousel navigation works correctly with AngleDetailView
- [x] Left panel selection syncs with right panel active card
- [x] All angle data fields render correctly (handle missing optional fields gracefully)

### Files to Change
- `/src/components/wizard/Step4GenerateAngles.tsx` — Replace WizardCard with AngleDetailView in right panel
- `/src/components/wizard/right-panels/AngleDetailView.tsx` — No changes expected

---

## Phase 4: Steps 6-7 — Move Video Output to Right Panel

### Problem
Video player, progress polling UI, and error states render in the LEFT panel (`Step6GenerateContent.tsx` lines 841-925). All other format outputs render in the RIGHT panel (`ContentOutputView`). Inconsistent layout.

### Decision
Left panel = controls only. Right panel = ALL content output including video (see brainstorm: Improvement 5).

### Changes

**`/src/components/wizard/right-panels/ContentOutputView.tsx`**

Add video-related props and rendering:

```tsx
// New props to add
interface ContentOutputViewProps {
  // ... existing props ...
  // NEW: Video state
  isVideoFormat?: boolean
  videoPollingState?: 'idle' | 'polling' | 'ready' | 'failed'
  videoUrl?: string | null
  videoProgress?: number
  videoStage?: string | null
  videoPollingElapsed?: number
  onVideoRetry?: () => void
}
```

Add video rendering sections:
1. **Video polling**: Spinner + progress bar + stage text (from lines 842-863 of Step6)
2. **Video ready**: Video player with controls (from lines 866-900 of Step6)
3. **Video failed**: Error banner with retry button (from lines 903-925 of Step6)

**`/src/components/wizard/Step6GenerateContent.tsx`**

1. Remove video player/progress/error JSX from left panel (lines 841-925)
2. Pass video polling state to `ContentOutputView` via `onRightPanelUpdate`
3. Keep left panel controls: regenerate button, download button, version navigation

### Mobile Layout (Critical)
The right panel is `hidden md:flex`. After moving video to the right panel, mobile users would see no video output. Fix: keep the existing `md:hidden` mobile fallback block (around line 931) for video format, duplicating video display logic for mobile viewport.

### Video Retry Callback
The current "Try Again" button calls `handleRegenerate()` from Step6. After moving to ContentOutputView, pass this as `onVideoRetry` prop so the right panel can trigger regeneration.

### Acceptance Criteria
- [x] Video player renders in right panel when `videoPollingState === 'ready'`
- [x] Video progress bar/spinner renders in right panel during polling
- [x] Video error state with retry renders in right panel when failed
- [x] Left panel shows only: regenerate button, download button, version navigation for video format
- [x] Mobile users can still see video output (mobile fallback preserved)
- [x] All other formats (carousel, infographic, audio, text) unchanged
- [x] Video download button remains in left panel (it's a control, not output)

### Files to Change
- `/src/components/wizard/Step6GenerateContent.tsx` — Remove video JSX from left panel, pass video state to right panel
- `/src/components/wizard/right-panels/ContentOutputView.tsx` — Add video rendering (player, progress, error)

---

## Phase 5: Step 3 — Visual Preview Subcategory Cards

### Problem
Right panel subcategory cards use generic `WizardCard` with text-only content. User wants visually distinctive cards with thumbnails.

### Decision
Visual preview cards with representative thumbnails, title, and key metric badge (see brainstorm: Improvement 2).

### Design

New `FormatPreviewCard` component:

```
┌─────────────────────────────┐
│                             │
│     [Thumbnail/Preview]     │  ← Static illustration per format
│                             │
├─────────────────────────────┤
│  Format Name                │  ← spec_name or video type name
│  Brief description          │  ← From spec_details.notes or video type description
│  ┌──────┐ ┌──────────────┐  │
│  │ 5 slides │ │ 9:16 │     │  ← Key metrics from spec_details
│  └──────┘ └──────────────┘  │
│                    [✓]      │  ← Selected indicator
└─────────────────────────────┘
```

### Thumbnail Strategy
Use static SVG illustrations stored in `/public/format-previews/`:

| Format | Thumbnail | Key Metrics |
|--------|-----------|-------------|
| Carousel 5 | Mini carousel mockup (5 slides) | "5 slides" |
| Carousel 7 | Mini carousel mockup (7 slides) | "7 slides" |
| Carousel 10 | Mini carousel mockup (10 slides) | "10 slides" |
| Quote Card | Single quote card mockup | "1 card" |
| Single-page carousel | Single slide mockup | "1 slide" |
| Infographic | Infographic layout mockup | Aspect ratio |
| Audio Short | Waveform visualization | "60-180s" |
| Audio Essay | Longer waveform | "10-30 min" |
| Podcast | Two-person waveform | "5-10 min" |
| Text formats | Document/article mockup | Word count range |
| AI Presenter | Presenter avatar frame | "9:16 video" |
| Voiceover | Voiceover waveform + video | "9:16 video" |
| Kinetic Text | Text card animation | "9:16 video" |

**Alternative**: If static SVGs are too much upfront work, use abstract colored pattern cards with large format-specific icons as a simpler first pass.

### Acceptance Criteria
- [x] Each subcategory card shows a visual thumbnail/illustration
- [x] Title and brief description displayed below thumbnail
- [x] Key metric badges shown (slide count, duration, aspect ratio as appropriate)
- [x] Selected state with border highlight
- [x] Cards render correctly in CardSlider carousel
- [x] Graphics category now shows 6 subcategory cards (depends on Phase 1)
- [x] Video cards show 3 types from `video_types` table

### Files to Change
- `/src/components/wizard/Step3SelectFormat.tsx` — Replace WizardCard with FormatPreviewCard
- New: `/src/components/wizard/right-panels/FormatPreviewCard.tsx` — Visual preview card component
- New: `/public/format-previews/` — Static thumbnail assets (SVG or PNG)

---

## Phase 6: Step 5 — Storyboard Images for Video Beats

### Problem
Video storyboard beats are text-only. No visual reference for assessing the visual flow of scenes.

### Decision
Auto-generate storyboard images alongside storyboard text for video format only, using DashScope wan2.6-image (see brainstorm: Improvement 4).

### Architecture

**Fire-and-forget with polling** (matches existing patterns for hero images and n8n graphics):

```
Storyboard API route generates text
  ↓
Returns storyboard JSON to frontend immediately
  ↓ (fire-and-forget)
Triggers /api/runs/[id]/storyboard/images route
  ↓
Route generates T2I images per beat (2-3 concurrent)
  ↓
Uploads each to Supabase storage
  ↓
Updates storyboard artifact with image URLs
  ↓
Frontend polls artifact for storyboard_image_urls
```

### Image Specifications
- **Aspect ratio**: 4:3 landscape (1440x1080px) — clarified from brainstorm's "1080x1440 (4:3)" which was contradictory. 4:3 is landscape; 1080px is the shorter side → 1440x1080.
- **Model**: DashScope wan2.6-image via SSE endpoint
- **Prompt**: Beat's `visual_description` enriched with shot type context (e.g., "Close-up shot of..." or "Wide establishing shot of...")
- **Concurrency**: Max 3 parallel T2I requests per storyboard (to respect DashScope rate limits)
- **Storage**: `A47/Storyboard/{run_id}/beat-{act_index}-{beat_index}.png`

### New API Route

**`/src/app/api/runs/[id]/storyboard/images/route.ts`**

```typescript
// POST: Generate storyboard images for all video beats
// 1. Fetch storyboard artifact for this run
// 2. Extract video_structure.acts[].beats[].visual_description
// 3. For each beat, call DashScope T2I with enriched prompt
// 4. Upload to Supabase storage
// 5. Update artifact with image URLs in storyboard_image_urls JSONB column
```

### DashScope T2I Client for Next.js

Port the essential T2I logic from `/worker/pipeline/text-to-image.ts` into a new utility:

**`/src/lib/ai/dashscope-t2i.ts`**

```typescript
export async function generateStoryboardImage(
  prompt: string,
  width: number,  // 1440
  height: number, // 1080
): Promise<string>  // Returns image URL from DashScope
```

Key differences from worker implementation:
- Uses `DASHSCOPE_API_KEY` env var (already available in Next.js)
- No local file download — returns URL directly for Supabase upload
- Adapted prompt prefix/suffix for storyboard context (editorial news style)

### Frontend Polling

**New hook: `useStoryboardImagePolling`**

```typescript
// Similar pattern to useHeroImagePolling
// Polls artifact row for storyboard_image_urls column
// Returns: { images: Record<string, string>, isLoading: boolean }
// Key format: "act-{i}-beat-{j}" → image URL
```

### Storyboard Display Integration

**`/src/components/wizard/right-panels/StoryboardSectionView.tsx`**

Add image display above or alongside each beat's visual description:

```tsx
// Inside renderVideoAct(), before the visual description field:
{storyboardImages?.[`act-${actIndex}-beat-${beatIndex}`] ? (
  <img
    src={storyboardImages[`act-${actIndex}-beat-${beatIndex}`]}
    alt={`Beat ${beat.beat_number} storyboard`}
    className="w-full rounded-lg border aspect-[4/3] object-cover"
  />
) : (
  <div className="w-full rounded-lg border aspect-[4/3] bg-muted animate-pulse" />
)}
```

### Database Changes

Add `storyboard_image_urls` JSONB column to `artifacts` table (or store in the existing `content` JSONB — TBD based on preference):

```sql
-- Option A: New column on artifacts
ALTER TABLE artifacts ADD COLUMN storyboard_image_urls JSONB DEFAULT NULL;

-- Option B: Embed in the storyboard JSON content itself (no migration needed)
-- Store as content.storyboard_images: { "act-0-beat-0": "url", ... }
```

**Recommend Option B** (no migration) — embed in the artifact's `content` JSONB alongside the storyboard data.

### Edge Cases
- **Regeneration**: When storyboard is regenerated (new version), old images become stale. New version starts with no images, and image generation triggers again for the new beats.
- **Content moderation**: DashScope may reject prompts for sensitive news topics. Show placeholder with "Image unavailable" text for rejected beats.
- **Timeout**: Individual beat images may time out (180s per image). Skip failed beats and show placeholder.
- **Cost**: 9-15 images per storyboard. Consider adding a cost estimate display or generation limit.

### Acceptance Criteria
- [x] Video storyboard beats display a 4:3 image above the visual description
- [x] Images auto-generate when storyboard is created (fire-and-forget)
- [x] Progressive loading: skeleton placeholder shown while images generate
- [x] Failed images show placeholder with "Image unavailable" text
- [x] Max 3 concurrent T2I requests per storyboard
- [x] Images stored in Supabase storage under `storyboard/{run_id}/`
- [x] Image URLs persisted in artifact content JSONB
- [x] Only video format triggers image generation (text/audio/graphic skipped)
- [x] Storyboard regeneration clears old images and generates new ones
- [x] Non-video storyboards (e.g., carousel storyboards) are unaffected

### Files to Change
- New: `/src/app/api/runs/[id]/storyboard/images/route.ts` — Image generation API route
- New: `/src/lib/ai/dashscope-t2i.ts` — DashScope T2I client for Next.js
- New: `/src/components/wizard/hooks/useStoryboardImagePolling.ts` — Polling hook
- `/src/app/api/runs/[id]/storyboard/route.ts` — Trigger image generation after storyboard save
- `/src/components/wizard/right-panels/StoryboardSectionView.tsx` — Display beat images
- `/src/components/wizard/Step5ReviewStoryboard.tsx` — Pass image data to section view

---

## Technical Considerations

### Right Panel Communication Pattern
All right panel updates use the `onRightPanelUpdate(content, key)` callback pattern (documented in `docs/solutions/architecture-decisions/wizard-right-panel-context-redesign.md`). Each phase should follow this pattern when updating right panel content.

### Component Decomposition
Step6GenerateContent.tsx is already 1569 lines. Moving video JSX out reduces complexity. Keep the step under 300 lines of JSX if possible by extracting more into ContentOutputView.

### Type Safety
- Update `FormatCategory` type when fixing the graphics bug
- Define explicit video props interface for ContentOutputView (avoid `any`)
- Use `WizardAngle` type consistently in AngleDetailView

### Performance
- LensSummaryCard is heavier than WizardCard (more fields, icon, badges). Inside CardSlider (renders one at a time), this is acceptable.
- Storyboard image generation adds 30-60s of background processing per storyboard. Frontend should not block on this.
- DashScope T2I rate limits: max 3 concurrent requests to avoid 429 errors.

---

## System-Wide Impact

### Interaction Graph
- Phase 1 (graphics fix): Changes propagate to storyboard skip logic → must verify carousel formats still get storyboards
- Phase 4 (video in right panel): Changes `ContentOutputView` interface → any future consumers need video props
- Phase 6 (storyboard images): New API route → new DashScope API calls → cost implications

### Error Propagation
- DashScope T2I failures should not block storyboard viewing (graceful degradation to text-only)
- Video polling failures in right panel need retry callback to left panel controls

### State Lifecycle Risks
- Storyboard images in artifact JSONB: no orphaned storage if version is replaced (URLs overwritten)
- Video state in ContentOutputView: state owned by Step6 hook, passed as props → no state ownership conflict

---

## Dependencies & Risks

| Risk | Impact | Mitigation |
|------|--------|------------|
| DashScope T2I rate limits | Slow/failed storyboard image generation | Max 3 concurrent, retry with backoff |
| DashScope content moderation | Some beats rejected for sensitive news | Graceful placeholder with retry option |
| Step6 component complexity (1569 lines) | Hard to move video JSX cleanly | Extract video rendering to dedicated sub-component |
| `shouldSkipStoryboard` regression | Carousel formats skip storyboard | Remove `'graphics'` from function entirely, rely on `isStoryboardExempt` |
| Mobile viewport after video move | No video on mobile | Preserve `md:hidden` mobile fallback block |
| Format preview thumbnails | Design effort for 13+ illustrations | Start with icon+color pattern cards, iterate |

---

## Sources & References

### Origin
- **Brainstorm document:** [docs/brainstorms/2026-02-25-create-workflow-ux-improvements-brainstorm.md](docs/brainstorms/2026-02-25-create-workflow-ux-improvements-brainstorm.md) — Key decisions: LensSummaryCard for Step 2, AngleDetailView for Step 4, DashScope for storyboard images, left=controls/right=output for Steps 6-7

### Internal References
- Right panel pattern: `docs/solutions/architecture-decisions/wizard-right-panel-context-redesign.md`
- Wizard refactoring: `docs/solutions/code-quality/wizard-component-refactoring-type-safety-duplication.md`
- State sync: `docs/solutions/logic-errors/storyboard-route-missing-run-status-update.md`
- Hero image fire-and-forget: `docs/solutions/architecture-decisions/fire-and-forget-hero-image-generation.md`
- Format config: `/src/lib/wizard/format-config.ts`
- DashScope T2I: `/worker/pipeline/text-to-image.ts`
- CardSlider: `/src/components/wizard/right-panels/CardSlider.tsx`
- LensSummaryCard: `/src/components/lens/LensSummaryCard.tsx`
- AngleDetailView: `/src/components/wizard/right-panels/AngleDetailView.tsx`
- ContentOutputView: `/src/components/wizard/right-panels/ContentOutputView.tsx`
