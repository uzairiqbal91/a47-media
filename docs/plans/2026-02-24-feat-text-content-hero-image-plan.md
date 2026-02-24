---
title: "feat: Auto-generate hero images for text content outputs"
type: feat
status: completed
date: 2026-02-24
origin: docs/brainstorms/2026-02-24-text-content-hero-image-brainstorm.md
---

# feat: Auto-generate hero images for text content outputs

## Overview

When a user generates text-based content (Blog Post Long/Short, LinkedIn Post, Newsletter, Tweet Thread), the system auto-generates an editorial illustration hero image using Gemini 3 Pro Image via `callOpenRouterImageGen`. The text is returned immediately to the user; the image generates in the background with frontend polling. The hero image appears above the text content with a shimmer skeleton during loading.

(see brainstorm: `docs/brainstorms/2026-02-24-text-content-hero-image-brainstorm.md`)

## Problem Statement / Motivation

Text-only content outputs look dry and unpresentable. Publishers need a visual companion image when posting text content to social media, blogs, or newsletters. Currently, only Carousel and Infographic formats produce visuals — all text formats are pure text with no image component.

## Proposed Solution

Add a fire-and-forget hero image generation step to the text content pipeline. After text content is stored, the content route spawns an async image generation call (without blocking the response). The frontend polls for the `hero_image` column on `content_outputs` and renders the image above the text when ready.

### Key Decisions (from brainstorm)

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Scope | All text formats | Blog Post Long/Short, LinkedIn Post, Newsletter, Tweet Thread |
| Architecture | Fire-and-forget + polling | Eliminates Vercel timeout risk, text appears instantly |
| Image style | Editorial illustration | Abstract, magazine-style — most versatile across formats |
| Aspect ratio | 4:3 (2880x2160) for all | Works as hero image for blogs and social cards |
| Storage | New `hero_image` JSONB column | Clean separation from `infographic_image` |
| Refinement | Carry over same image | User can manually regenerate if needed |
| Regeneration | In-place update | No version bloat for visual-only changes |
| Credits | Included in text gen cost | No additional charge |
| UI placement | Above text content | Hero position with skeleton during loading |

## Technical Approach

### Architecture

```
User clicks "Generate"
        │
        ▼
POST /api/runs/[id]/content
        │
        ├─ 1. Generate text via callOpenRouter (existing)
        ├─ 2. Store text in content_outputs (existing)
        ├─ 3. Set hero_image: { status: 'generating' } ◄── NEW
        ├─ 4. Return text response to frontend ◄── IMMEDIATE
        │
        └─ 5. Fire-and-forget: spawn hero image generation ◄── ASYNC
               │
               ├─ Build prompt from article + generated content
               ├─ callOpenRouterImageGen(prompt, '4:3')
               ├─ Upload to hero-images bucket
               └─ UPDATE content_outputs SET hero_image = { status: 'completed', ... }
                  (or status: 'failed' on error)

Frontend (after receiving text):
        │
        ├─ Render text content immediately
        ├─ Show shimmer skeleton in hero position
        ├─ Poll content_outputs.hero_image every 5s
        └─ When hero_image.status = 'completed' → fade in image
```

### Database Changes

```sql
-- Migration: add_hero_image_to_content_outputs
ALTER TABLE content_outputs
ADD COLUMN hero_image JSONB DEFAULT NULL;

COMMENT ON COLUMN content_outputs.hero_image IS
  'Auto-generated editorial hero image for text content formats. JSONB with image_url, storage_path, prompt_used, model, mime_type, generated_at, status.';
```

**`hero_image` JSONB schema:**

```typescript
interface HeroImageMetadata {
  status: 'generating' | 'completed' | 'failed'
  image_url?: string         // Public URL from Supabase Storage
  storage_path?: string      // e.g. "{runId}/v{version}.png"
  prompt_used?: string       // Full prompt sent to image model
  model?: string             // "google/gemini-3-pro-image-preview"
  mime_type?: string         // "image/png" or "image/jpeg"
  generated_at?: string      // ISO timestamp
  error?: string             // Error message if failed
}
```

**Storage bucket:**

```sql
-- Create hero-images public bucket (via Supabase dashboard or migration)
INSERT INTO storage.buckets (id, name, public)
VALUES ('hero-images', 'hero-images', true);
```

**ERD (affected tables):**

```mermaid
erDiagram
    content_outputs {
        uuid id PK
        uuid run_id FK
        jsonb content
        jsonb hero_image "NEW - hero image metadata"
        jsonb infographic_image
        jsonb carousel_structure
        jsonb carousel_copy
        jsonb generated_image_urls
        jsonb audio_file
        text video_url
        text video_status
        int version_number
        boolean is_current
        text status
    }
```

### Implementation Phases

#### Phase 1: Database + Storage + Prompt (Foundation)

**Files to create/modify:**

- `supabase/migrations/XXXXXX_add_hero_image_column.sql` — Migration adding `hero_image` JSONB column
- `src/types/database.ts` — Add `HeroImageMetadata` interface, add `hero_image?: HeroImageMetadata` to content output type
- `src/lib/ai/hero-image-prompts.ts` — New file: `buildHeroImagePrompt()` function

**Prompt function signature:**

```typescript
// src/lib/ai/hero-image-prompts.ts
export function buildHeroImagePrompt(
  articleTitle: string,
  articleSummary: string,
  generatedHeadline: string,
  keyThemes: string[],
  lensContext?: string
): string
```

The prompt should:
- Describe the article topic and key themes for visual interpretation
- Reference the generated headline for thematic alignment
- Include House Lens hints for brand-appropriate style (e.g., bold vs. calm)
- Explicitly instruct: **no text, words, letters, numbers, or typography in the image**
- Request editorial illustration style: abstract, magazine-quality, professional
- Specify dimensions: 2880x2160 (4:3 landscape)

**Barrel export:** Add to `src/lib/ai/index.ts`

**Acceptance criteria:**
- [x] Migration applies cleanly (`hero_image JSONB DEFAULT NULL` on `content_outputs`)
- [x] `hero-images` storage bucket exists with public read access
- [x] `HeroImageMetadata` type defined in `database.ts`
- [x] `buildHeroImagePrompt()` returns a well-structured prompt
- [x] Prompt exported from `@/lib/ai` barrel

---

#### Phase 2: Content Route — Fire-and-Forget Image Generation

**Files to modify:**

- `src/app/api/runs/[id]/content/route.ts` — Text branch (lines 619-840): after storing text content, set `hero_image: { status: 'generating' }`, then spawn async image generation

**Implementation approach:**

After the existing text content insert (line 808), add:

1. Extract key themes from parsed text content (headline, key phrases)
2. Build image prompt via `buildHeroImagePrompt()`
3. Insert `content_outputs` row with `hero_image: { status: 'generating' }` (modify existing insert)
4. **After returning the response**, use a detached async function (no `await`) to:
   - Call `callOpenRouterImageGen(prompt, '4:3')`
   - Upload image bytes to `hero-images` bucket at `{runId}/v{version}.{ext}`
   - Get public URL
   - UPDATE the `content_outputs` row (by `id`) with full `hero_image` metadata and `status: 'completed'`
   - On failure: UPDATE with `status: 'failed'` and error message

**Fire-and-forget pattern** (matches video pipeline):

```typescript
// After returning response, spawn background task
// Use waitUntil pattern or detached promise
const contentOutputId = insertedRow.id

// Don't await - fire and forget
generateHeroImage(contentOutputId, runId, articleTitle, articleSummary, parsedContent, lensMarkdown)
  .catch(err => console.error('Hero image generation failed:', err))
```

**Important:** The background function must target the specific `content_output` row by its `id` (not `run_id + is_current`) to avoid race conditions with version changes.

**Acceptance criteria:**
- [x] Text content returns immediately to frontend (no blocking on image)
- [x] `hero_image: { status: 'generating' }` is set on the content_outputs row at insert time
- [x] Background function generates image and updates row to `status: 'completed'`
- [x] On failure, row is updated to `status: 'failed'` with error message
- [x] No credit refund if image fails (text was delivered successfully)
- [x] Works for all text formats: Blog Post Long/Short, LinkedIn Post, Newsletter, Tweet Thread

---

#### Phase 3: Hero Image Regeneration API

**Files to create/modify:**

- `src/app/api/runs/[id]/content/hero-image/route.ts` — New route: POST to regenerate hero image

**Why a separate route:** Regeneration is an in-place update (not a new version), so it doesn't fit the existing refine route pattern. A dedicated endpoint keeps it clean.

**Route logic:**

1. Auth check (`createClient` + `getUser`)
2. Fetch current `content_outputs` row (by `run_id + is_current`)
3. Validate it has `hero_image` (not an infographic/carousel/video format)
4. Set `hero_image.status = 'generating'`
5. Return 200 immediately
6. Fire-and-forget: regenerate image with same prompt context, update row

**Acceptance criteria:**
- [x] `POST /api/runs/[id]/content/hero-image` regenerates the hero image
- [x] Updates current row in-place (no new version created)
- [x] No credit deducted for regeneration
- [x] Auth-protected
- [x] Returns immediately, generates in background

---

#### Phase 4: Content Refinement — Carry Over Hero Image

**Files to modify:**

- `src/app/api/runs/[id]/content/refine/route.ts` — Non-infographic branch (lines 219-341): carry `hero_image` from current version to refined version

**Implementation:**

When inserting the new refined version, include `hero_image: currentContent.hero_image` to carry it forward. This matches the decision to keep the same image across refinements.

```typescript
// In the refine route's non-infographic insert:
.insert({
  run_id: runId,
  content: refined,
  hero_image: currentContent.hero_image,  // carry over
  audio_file: null,  // existing: stale audio cleared
  version_number: nextVersion,
  is_current: true,
  status: 'final',
})
```

**Acceptance criteria:**
- [x] Refined text versions inherit the hero image from the previous version
- [x] User can still manually regenerate the image via the hero-image route
- [x] `audio_file` continues to be nulled as before (no behavior change)

---

#### Phase 5: Frontend — Polling + Display

**Files to modify:**

- `src/components/wizard/right-panels/ContentOutputView.tsx` — Add hero image display above `FormatContentDisplay`
- `src/components/wizard/Step6GenerateContent.tsx` — Add hero image polling after content loads

**Hero image display in ContentOutputView:**

Add a new rendering block before the fallback text display (line 258). When `content.hero_image` exists and format is text:

```tsx
{content.hero_image && !isCarouselFormat && !isInfographicFormat && (
  <motion.div variants={sectionCardItem} className="space-y-4">
    {content.hero_image.status === 'completed' && content.hero_image.image_url ? (
      <div className="relative group w-full rounded-xl overflow-hidden border bg-muted shadow-sm aspect-[4/3]">
        <img src={content.hero_image.image_url} alt="Hero illustration" className="w-full h-full object-cover" />
        <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-3">
          <Button size="sm" onClick={handleDownloadHeroImage}>Download</Button>
          <Button variant="outline" size="sm" onClick={handleRegenerateHeroImage}>Regenerate</Button>
        </div>
      </div>
    ) : content.hero_image.status === 'generating' ? (
      <div className="w-full rounded-xl border bg-muted aspect-[4/3] animate-pulse" />
    ) : content.hero_image.status === 'failed' ? (
      <div className="w-full rounded-xl border border-destructive/20 bg-destructive/5 aspect-[4/3] flex items-center justify-center">
        <Button variant="outline" size="sm" onClick={handleRegenerateHeroImage}>Generate Image</Button>
      </div>
    ) : null}
  </motion.div>
)}
```

**Polling in Step6:**

Add a polling hook (similar to `useImagePolling` for carousels) that:
1. Starts when content is loaded and `hero_image.status === 'generating'`
2. Polls `content_outputs` every 5s for the specific row
3. Stops when `hero_image.status === 'completed'` or `'failed'`
4. Updates the right panel content via `onRightPanelUpdate`
5. Uses `useWizardStore.getState()` for fresh state (avoid stale closures)
6. Uses `AbortController` for cleanup on unmount

**Acceptance criteria:**
- [x] Shimmer skeleton shown while `hero_image.status === 'generating'`
- [x] Image fades in when status becomes `'completed'`
- [x] Failed state shows retry button
- [x] Hover overlay on image with Download + Regenerate buttons
- [x] Polling stops on completion/failure
- [x] Polling uses AbortController for cleanup

---

#### Phase 6: History Page Support

**Files to modify:**

- `src/app/dashboard/history/[id]/page.tsx` — Pass `heroImage` prop to `FinalContentDisplay`
- `src/components/history/FinalContentDisplay.tsx` — Add hero image rendering for text formats

**Implementation:**

The history page already fetches `content_outputs` with `select('*')`, so `hero_image` data is automatically included. Add a `heroImage` prop to `FinalContentDisplay` and render it above text content (same pattern as ContentOutputView but without polling — image is already generated by the time history is viewed).

**Acceptance criteria:**
- [x] History page shows hero image above text content
- [x] Download and Full Size buttons available on hover
- [x] No polling needed (only render completed images)

---

#### Phase 7: Automation Pipeline

**Files to modify:**

- `src/lib/automation/pipeline.ts` — `generateContentForRun()`: add hero image generation for text format runs

**Implementation:**

After the text content is stored in the automation pipeline, call the same hero image generation function. In the automation context, this can be `await`-ed (no timeout constraint since it runs server-side, not in a Vercel function).

**Acceptance criteria:**
- [x] Automated text content runs produce hero images
- [x] Hero image stored in same `hero_image` column
- [x] Automation pipeline handles image generation failure gracefully (logs error, doesn't fail the run)

---

## System-Wide Impact

- **Content route**: Text branch gains async image generation (fire-and-forget)
- **Refine route**: Carries `hero_image` forward on text refinements
- **ContentOutputView**: New rendering block for hero image + shimmer/error states
- **Step6**: New polling hook for hero image status
- **FinalContentDisplay**: New `heroImage` prop for history page
- **Automation pipeline**: Hero image generation added to text format runs
- **Database**: One new JSONB column on `content_outputs`
- **Storage**: One new public bucket `hero-images`
- **Types**: `HeroImageMetadata` interface added

**No changes to:**
- Individual text format display components (BlogPostDisplay, etc.) — hero image renders above them
- Credit system — no cost change
- Storyboard pipeline — text formats remain storyboard-exempt
- Format config — no new formats

## Acceptance Criteria

### Functional Requirements

- [x] All text formats auto-generate a 4:3 hero image on content generation
- [x] Text content appears immediately; image appears async with shimmer loading
- [x] Hero image displayed above text content in right panel
- [x] "Regenerate Image" button on hover overlay (no credit cost)
- [x] Image regeneration is in-place (no new version)
- [x] Text refinement carries over the hero image
- [x] History page displays hero images for text content
- [x] Automated pipeline generates hero images for text formats
- [x] Image generation failure does not block text delivery

### Non-Functional Requirements

- [x] Image generation completes within 60s (single attempt)
- [x] Polling stops on completion/failure (no leaked intervals)
- [x] AbortController used for cleanup on component unmount
- [x] Auth check on all new/modified API routes
- [x] Images stored at 2880x2160 (4:3) minimum

## Dependencies & Risks

| Risk | Impact | Mitigation |
|------|--------|------------|
| Vercel function can't fire-and-forget | Background task may not complete after response returns | Use `waitUntil` API or separate edge function for background work |
| Image model unavailable/slow | Hero images stuck in 'generating' state | Timeout after 120s, set status to 'failed', show retry button |
| Race condition on rapid version changes | Background write targets wrong version | Target specific `content_output.id`, not `run_id + is_current` |
| Poor image quality | AI generates irrelevant or low-quality images | Well-crafted prompt with explicit constraints, easy regeneration |

## Sources & References

### Origin

- **Brainstorm document:** [docs/brainstorms/2026-02-24-text-content-hero-image-brainstorm.md](docs/brainstorms/2026-02-24-text-content-hero-image-brainstorm.md) — Key decisions: all text formats, sequential generation, editorial illustration style, 4:3 ratio, new hero_image column, no additional credits

### Internal References

- Infographic generation pattern: `src/app/api/runs/[id]/content/route.ts:165-292`
- `callOpenRouterImageGen`: `src/lib/ai/openrouter.ts:209-295`
- Infographic prompt: `src/lib/ai/infographic-prompts.ts`
- ContentOutputView: `src/components/wizard/right-panels/ContentOutputView.tsx`
- Text format branch: `src/app/api/runs/[id]/content/route.ts:619-840`
- Refine route: `src/app/api/runs/[id]/content/refine/route.ts`
- Step6: `src/components/wizard/Step6GenerateContent.tsx`
- FinalContentDisplay: `src/components/history/FinalContentDisplay.tsx`
- Automation pipeline: `src/lib/automation/pipeline.ts`
- Format config: `src/lib/wizard/format-config.ts`

### Institutional Learnings Applied

- **Stale closures**: Use `getState()` in polling callbacks, not render-time variables (`docs/solutions/security-issues/multi-agent-code-review-wizard-overhaul.md`)
- **Right panel pattern**: Use callback `onRightPanelUpdate`, no portals (`docs/solutions/architecture-decisions/wizard-right-panel-context-redesign.md`)
- **Auth guards**: Every API route must check auth before logic (`docs/solutions/security-issues/video-studio-monolith-security-refactor.md`)
- **OpenRouter model format**: Use dot-separated IDs (`docs/solutions/integration-issues/openrouter-model-format-mismatch.md`)
