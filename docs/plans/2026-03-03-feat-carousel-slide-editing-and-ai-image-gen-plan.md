---
title: "feat: Post-Render Carousel Slide Editing + AI Image Generation"
type: feat
status: active
date: 2026-03-03
brainstorm: docs/brainstorms/2026-03-03-carousel-edit-and-image-gen-brainstorm.md
---

# feat: Post-Render Carousel Slide Editing + AI Image Generation

## Overview

Add a post-render editing experience to the carousel workflow. After n8n renders all slide images, users can click any slide to open an edit modal where they can modify text fields and generate AI images (BytePlus Seedream) for image-layer slides, then re-render individual slides directly via the VPS.

**Current state:** Carousel text is AI-generated and rendered by n8n. Users see a read-only slideshow with no ability to edit. The only option is "Regenerate" (full redo).

**After this feature:** Users see rendered slides → click to edit → tweak text + generate images → re-render individual slides → done.

## Problem Statement / Motivation

The AI-generated carousel copy is good but not perfect. Users frequently want to:
- Fix a headline that's too long or awkward when rendered visually
- Replace the scraped news image with a more compelling AI-generated one
- Tweak body text, CTA wording, or attribution
- See the rendered result immediately after changes

Currently the only path is "Regenerate" which discards everything and starts over — a wasteful and frustrating experience.

---

## Technical Approach

### Architecture

```
FinalContentDisplay (existing carousel slideshow)
  └── "Edit" button per slide
        └── SlideEditModal (new)
              ├── Text fields (pre-filled from carousel_copy)
              │   └── Real-time char/word validation (from template text_limits)
              ├── SeedreamImageField (new, for requires_image slides only)
              │   ├── Tab: "Current Image" (shows existing)
              │   └── Tab: "Generate with AI" (Seedream prompt + gallery)
              └── "Re-render Slide" button
                    └── POST /api/carousel/[runId]/render-slide (new)
                          ├── Calls VPS POST /api/a47/render (per-slide)
                          ├── Updates generated_image_urls[position] in content_outputs
                          └── Updates carousel_copy.slides[position] in content_outputs
```

### Data Flow for Per-Slide Re-render

```
1. User edits text fields in SlideEditModal
2. (Optional) User generates Seedream image → uploaded to Supabase → gets permanent URL
3. User clicks "Re-render Slide"
4. Frontend POST /api/carousel/[runId]/render-slide
   {
     slidePosition: 2,
     templateId: "breaking_news_neutral",  // from carousel_structure.slides[2].template_id
     inputs: {
       headline: "New Headline Text",
       subtitle: "Updated subtitle",
       image_url: "https://...supabase.co/.../seedream_abc.png"  // if image was generated
     },
     storageConfig: { ... }
   }
5. API route → VPS POST /api/a47/render → returns rendered image URL
6. API route atomically updates content_outputs:
   - generated_image_urls[2] = newImageUrl
   - carousel_copy.slides[2].content = editedContent
   - carousel_copy.slides[2].word_counts = recalculated
7. Frontend receives success → updates local state → modal closes
```

---

## Implementation Phases

### Phase 1: Seedream Image Generation API Route

**New file:** `src/app/api/generate-image/route.ts`

Proxy to BytePlus Seedream, following the pattern from the Figmatic handover.

```typescript
// POST /api/generate-image
// Request: { prompt: string, size?: string }
// Response: { image_url: string, remaining: number, persistent: boolean }

// Steps:
// 1. Validate Supabase session (supabase.auth.getUser())
// 2. Validate ARK_API_KEY is configured (503 if missing)
// 3. Rate limit: 20 generations per user per 24h (in-memory Map)
// 4. Call Seedream API:
//    POST https://ark.ap-southeast.bytepluses.com/api/v3/images/generations
//    { model: "seedream-4-5-251128", prompt, size: "2048x2048", response_format: "url", watermark: false }
// 5. SSRF guard: validate response URL hostname against allowlist
//    Allowed: *.byteplus.com, *.bytepluses.com, *.volces.com
// 6. Download image from temporary URL
// 7. Upload to Supabase Storage:
//    Bucket: "ai-generated-images" (new bucket, public)
//    Path: gen_{userId_first8}_{timestamp}.png
// 8. Return permanent Supabase URL
// Fallback: if upload fails, return temporary URL with persistent: false
```

**Environment variable:** Add `ARK_API_KEY` to `.env.local` (shared with Figmatic account, key: `42632615-7f8d-4edc-8657-bb929e0ad37d`).

**Supabase setup:** Create `ai-generated-images` bucket (public, authenticated upload RLS).

#### Acceptance Criteria
- [ ] Authenticated users can generate images via prompt (`src/app/api/generate-image/route.ts`)
- [ ] Rate limited to 20/day per user with in-memory counter
- [ ] Temporary Seedream URLs are re-uploaded to Supabase for permanence
- [ ] SSRF guard validates hostname before fetching temporary URL
- [ ] 401 for unauthenticated, 429 for rate limit, 502 for Seedream errors, 503 for missing API key

---

### Phase 2: Per-Slide VPS Re-render API Route

**New file:** `src/app/api/carousel/[runId]/render-slide/route.ts`

```typescript
// POST /api/carousel/[runId]/render-slide
// Request: { slidePosition: number, templateId: string, inputs: Record<string, string> }
// Response: { image_url: string, carousel_copy: CarouselCopy }

// Steps:
// 1. Validate Supabase session
// 2. Ownership check: runs.publisher_id = user.id (pattern from n8n-images route)
// 3. Validate slidePosition is within bounds of current generated_image_urls
// 4. Build storage_config:
//    { supabase_url, supabase_key (service role), bucket: "figma_templates", path_prefix: user.id }
// 5. Call VPS: POST ${FIGMA_API_URL}/api/a47/render
//    { template_id: templateId, ...inputs, storage_config }
// 6. On success, atomically update content_outputs (is_current = true, run_id = runId):
//    a. Read current carousel_copy
//    b. Replace carousel_copy.slides[slidePosition].content with new inputs
//    c. Recalculate carousel_copy.slides[slidePosition].word_counts
//    d. Read current generated_image_urls
//    e. Replace generated_image_urls[slidePosition] with VPS-returned URL
//    f. Single UPDATE with both columns
// 7. Return updated image URL + updated carousel_copy
```

#### n8n Race Condition Mitigation

The n8n callback (`/api/webhook/n8n-callback`) does a full `generated_image_urls` array replace. To prevent it from overwriting per-slide edits:

- n8n callbacks should only arrive during initial generation (before the user starts editing)
- The edit UI is only shown after `imagePollingState === 'ready'` (all slides rendered)
- As a safety measure: the `render-slide` route reads `generated_image_urls` fresh before writing, ensuring it patches the latest state

This is safe in practice because:
1. Editing only begins after all slides are rendered (`imagePollingState === 'ready'`)
2. n8n has no reason to re-fire after the initial render succeeds
3. The "Check Again" button (which retriggers n8n) should be hidden once the user enters edit mode

#### Acceptance Criteria
- [ ] Authenticated users can re-render a single slide by position (`src/app/api/carousel/[runId]/render-slide/route.ts`)
- [ ] Ownership verified: `runs.publisher_id = user.id`
- [ ] `slidePosition` validated against `generated_image_urls.length`
- [ ] VPS called with correct `storage_config` and `template_id` from `carousel_structure`
- [ ] `content_outputs.generated_image_urls[position]` and `carousel_copy.slides[position]` updated atomically
- [ ] Returns updated image URL on success, 4xx/5xx errors propagated with message

---

### Phase 3: SeedreamImageField Component

**New file:** `src/components/carousel/SeedreamImageField.tsx`

Inspired by Figmatic's `ImageGeneratorField`. Two-tab UI for image-layer slides.

```typescript
interface SeedreamImageFieldProps {
  currentImageUrl: string | null    // existing image from the rendered slide
  onImageSelect: (url: string) => void  // callback when user picks an image
}

// Internal state:
// - activeTab: 'current' | 'generate'
// - prompt: string
// - isGenerating: boolean
// - history: { url: string, prompt: string }[]  (last 4)
// - selectedIndex: number
// - error: string | null
// - remaining: number | null  (from API response)

// Behavior:
// - "Current Image" tab shows the existing rendered image (read-only preview)
// - "Generate with AI" tab has prompt textarea + "Generate" button
// - Cmd/Ctrl+Enter triggers generation from textarea
// - Generation calls POST /api/generate-image
// - On success, adds to history gallery (max 4 thumbnails)
// - Clicking a gallery thumbnail selects it → calls onImageSelect(url)
// - Rate limit warning when remaining <= 5
// - Loading spinner during generation (5-10s typical)
// - Error toast for content filter rejections, rate limits, API errors
```

#### Acceptance Criteria
- [ ] Tab toggle between "Current Image" and "Generate with AI" (`src/components/carousel/SeedreamImageField.tsx`)
- [ ] Prompt textarea with Cmd/Ctrl+Enter shortcut
- [ ] Gallery strip of last 4 generated images, clickable to select
- [ ] Loading spinner during generation
- [ ] Rate limit counter shown, warning at <= 5 remaining
- [ ] Error messages for API failures (content filter, rate limit, etc.)

---

### Phase 4: SlideEditModal Component

**New file:** `src/components/carousel/SlideEditModal.tsx`

Modal that opens when user clicks a slide. Shows editable text fields + image generation.

```typescript
interface SlideEditModalProps {
  isOpen: boolean
  onClose: () => void
  slidePosition: number
  slideStructure: CarouselSlideStructure   // from carousel_structure.slides[position]
  slideCopy: CarouselSlideCopy             // from carousel_copy.slides[position]
  currentImageUrl: string                  // generated_image_urls[position]
  templateLimits: Record<string, FieldLimits>  // text_limits for this slide's template_id
  runId: string
  onSlideUpdated: (position: number, newImageUrl: string, newCopy: CarouselSlideCopy) => void
}

// Layout (modal, ~800px wide):
// ┌─────────────────────────────────────────┐
// │  Edit Slide {position + 1}          [X] │
// ├─────────────────────────────────────────┤
// │  ┌──────────────┐  ┌─────────────────┐ │
// │  │              │  │ Headline:       │ │
// │  │   Current    │  │ [___________]   │ │
// │  │   Rendered   │  │ 24/30 chars  OK │ │
// │  │   Slide      │  │                 │ │
// │  │   Preview    │  │ Subtitle:       │ │
// │  │              │  │ [___________]   │ │
// │  │              │  │ 8/10 words   OK │ │
// │  └──────────────┘  │                 │ │
// │                    │ Body:           │ │
// │  [SeedreamImage   ]│ [___________]   │ │
// │  (if requires_image│ 45/50 chars  OK │ │
// │   = true)         ]│                 │ │
// │                    └─────────────────┘ │
// ├─────────────────────────────────────────┤
// │  [Cancel]            [Re-render Slide]  │
// └─────────────────────────────────────────┘

// Behavior:
// - Pre-fills text inputs from slideCopy.content
// - Real-time validation: char count + word count per field
//   - Green: within limits
//   - Amber: near limit (>80%)
//   - Red: over limit (blocks submission)
// - "credit" field skipped from validation (matches enforceTextLimits)
// - SeedreamImageField shown only when slideStructure.requires_image === true
// - "Re-render Slide" button:
//   - Disabled if any field exceeds max_characters
//   - Shows spinner during VPS call
//   - Calls POST /api/carousel/[runId]/render-slide
//   - On success: calls onSlideUpdated() → closes modal
//   - On error: shows error message, button re-enabled
// - "Cancel" button: confirmation dialog if text was modified (dirty check)
// - Escape key closes modal (with dirty check)
// - AbortController for cancelling in-flight VPS requests
```

#### Acceptance Criteria
- [ ] Modal opens with pre-filled text fields from `carousel_copy.slides[position].content` (`src/components/carousel/SlideEditModal.tsx`)
- [ ] Real-time char/word count validation per field with color indicators
- [ ] `credit` field excluded from validation
- [ ] SeedreamImageField shown only for `requires_image: true` slides
- [ ] "Re-render Slide" disabled when fields exceed limits
- [ ] Loading spinner during VPS re-render
- [ ] Error message on VPS failure, button re-enabled for retry
- [ ] Confirmation dialog on cancel/escape when edits are unsaved (dirty check)
- [ ] AbortController allows cancelling in-flight re-render requests
- [ ] `onSlideUpdated` callback fires on success with new image URL + updated copy

---

### Phase 5: Wire Into FinalContentDisplay + Step6

**Modified files:**
- `src/components/history/FinalContentDisplay.tsx`
- `src/components/wizard/Step6GenerateContent.tsx`
- `src/components/wizard/right-panels/ContentOutputView.tsx`

#### FinalContentDisplay Changes

```typescript
// New props:
interface FinalContentDisplayProps {
  // ... existing props ...
  isEditable?: boolean               // false on history page, true in wizard
  carouselStructure?: CarouselStructure | null
  runId?: string
  onSlideUpdated?: (position: number, newImageUrl: string, newCopy: CarouselSlideCopy) => void
}

// Changes:
// 1. Add "Edit" icon button on each slide thumbnail (pencil icon)
//    - Only shown when isEditable === true
//    - onClick opens SlideEditModal for that position
// 2. Add "Edit" button in the lightbox modal per-slide (next to Download)
// 3. Track editingSlide state: number | null
// 4. Suppress keyboard arrow navigation when SlideEditModal is open
//    - Use a ref or state flag to skip the keydown handler
// 5. Hide "Check Again" button once user has edited any slide
//    (prevents n8n retrigger that would overwrite edits)
```

#### Step6GenerateContent Changes

```typescript
// Changes:
// 1. Load template limits via buildTemplateLimitsLookup() after content generates
//    - Need to fetch templates from Supabase (same query as getTemplatesForCarousel)
//    - Store in state: templateLimitsLookup
// 2. Pass isEditable={true} to FinalContentDisplay (only when imagePollingState === 'ready')
// 3. Handle onSlideUpdated callback:
//    - Update local generatedImageUrls state at [position]
//    - Update local content.carousel_copy state at slides[position]
//    - No DB write needed (the API route already updated content_outputs)
// 4. Pass runId, carouselStructure, templateLimitsLookup to FinalContentDisplay
```

#### ContentOutputView Changes

```typescript
// Changes:
// 1. Pass isEditable, runId, carouselStructure, templateLimitsLookup through to FinalContentDisplay
// 2. No other changes needed — ContentOutputView is just a wrapper
```

#### Acceptance Criteria
- [ ] "Edit" icon appears on slide thumbnails when `isEditable === true` in `FinalContentDisplay.tsx`
- [ ] "Edit" button in lightbox per-slide (next to "Download Slide")
- [ ] Keyboard navigation suppressed when edit modal is open
- [ ] "Check Again" button hidden after any slide is edited
- [ ] `isEditable={true}` only in wizard context (not history page)
- [ ] `templateLimitsLookup` loaded in Step6 after content generates
- [ ] Local state updated on `onSlideUpdated` callback (no extra DB read needed)

---

## Alternative Approaches Considered

| Approach | Why Rejected |
|----------|-------------|
| Edit before render | Users need visual context to know what to change; adds friction before first render |
| Re-trigger full n8n render | 30-60s for all slides vs 2-5s for one slide; re-renders unchanged slides wastefully |
| Gemini 3 Pro Image (instead of Seedream) | User chose Seedream; proven Figmatic integration pattern available |
| Inline editing below slides | Carousel slides are dense; modal provides focused editing context |
| New version on each edit | Over-complicated for a refinement workflow; user explicitly chose mutate-in-place |

---

## Acceptance Criteria

### Functional Requirements
- [ ] User can click any rendered carousel slide to open an edit modal
- [ ] Edit modal shows pre-filled text fields with real-time char/word validation
- [ ] Slides with `requires_image: true` show AI image generation (Seedream)
- [ ] "Re-render Slide" calls VPS and replaces just that slide's image
- [ ] Edited text + image persisted to `content_outputs` in Supabase
- [ ] Download All (ZIP) includes re-rendered slides
- [ ] Edit feature only available in wizard (not history page)

### Non-Functional Requirements
- [ ] Per-slide re-render completes in < 30s
- [ ] Seedream image generation completes in < 15s
- [ ] Rate limited: 20 image generations per user per 24h
- [ ] SSRF-safe: Seedream URL hostname validated before fetch
- [ ] Auth: all new routes verify session + run ownership

### Quality Gates
- [ ] All existing carousel generation tests still pass
- [ ] Manual test: edit text on 3+ slides, verify re-render updates correctly
- [ ] Manual test: generate Seedream image, use in slide, verify composited result
- [ ] Manual test: rate limit reached → clear error message
- [ ] Manual test: VPS timeout → error shown, retry works

---

## Open Investigation Items

These must be resolved early in Phase 2 implementation:

1. **VPS render payload for per-slide:** Test calling `POST /api/a47/render` with a single slide's data to verify the expected input format and what it returns. May need to check n8n's workflow to see how it maps `carousel_copy` fields to VPS `inputs`.

2. **Template ID mapping:** Verify that `carousel_structure.slides[n].template_id` values match VPS `template_id` values. If n8n does a mapping, we need to replicate it.

3. **Re-rendered image storage bucket:** Test whether the VPS `POST /api/a47/render` with `storage_config.bucket = 'figma_templates'` stores the rendered image and returns a public URL. If the path convention differs from n8n's `A47/Graphic/` pattern, ensure the `on_graphic_image_upload` trigger doesn't fire unexpectedly.

---

## Dependencies & Prerequisites

| Dependency | Status | Notes |
|------------|--------|-------|
| ARK_API_KEY (BytePlus Seedream) | Available | Shared with Figmatic: `42632615-7f8d-4edc-8657-bb929e0ad37d` |
| VPS at 72.62.254.27:8200 | Running | Shared infra, no auth needed for direct access |
| Supabase `ai-generated-images` bucket | Needs creation | Public bucket for Seedream outputs |
| Template text_limits in DB | Exists | Already populated for WORKING templates |
| `buildTemplateLimitsLookup()` | Exists | `src/lib/templates/enforceTextLimits.ts` |
| `getTemplatesForCarousel()` | Exists | `src/lib/templates/getTemplatesForCarousel.ts` |
| shadcn Dialog component | Check | May need `npx shadcn@latest add dialog` if not installed |

---

## Risk Analysis & Mitigation

| Risk | Impact | Mitigation |
|------|--------|------------|
| VPS template_id mismatch | Blocks per-slide re-render | Investigate early; test with real template IDs |
| n8n callback overwrites edits | Loses user's work | Edit UI only shown after imagePollingState === 'ready'; hide "Check Again" after first edit |
| Seedream API downtime | Users can't generate images | Graceful error message; text editing still works independently |
| VPS timeout on re-render | Poor UX (long spinner) | AbortController + timeout message after 30s |
| Orphaned Seedream images | Storage cost accumulation | Low impact at current scale; add cleanup job later if needed |

---

## File Summary

| File | Action | Phase |
|------|--------|-------|
| `src/app/api/generate-image/route.ts` | **New** | 1 |
| `src/app/api/carousel/[runId]/render-slide/route.ts` | **New** | 2 |
| `src/components/carousel/SeedreamImageField.tsx` | **New** | 3 |
| `src/components/carousel/SlideEditModal.tsx` | **New** | 4 |
| `src/components/history/FinalContentDisplay.tsx` | **Modify** | 5 |
| `src/components/wizard/Step6GenerateContent.tsx` | **Modify** | 5 |
| `src/components/wizard/right-panels/ContentOutputView.tsx` | **Modify** | 5 |
| `.env.local` | **Modify** | 1 |

---

## References & Research

### Internal References
- Brainstorm: `docs/brainstorms/2026-03-03-carousel-edit-and-image-gen-brainstorm.md`
- Figmatic handover: `figmatic_handover.md` (Seedream API details, VPS render, architecture)
- Carousel prompts: `src/lib/ai/carousel-prompts.ts` (structure + copy generation)
- Text limits: `src/lib/templates/enforceTextLimits.ts` (validation + trimming)
- Template loading: `src/lib/templates/getTemplatesForCarousel.ts`
- n8n webhook: `src/lib/webhooks/n8n.ts` + `src/app/api/webhook/n8n-callback/route.ts`
- VPS proxy: `src/app/api/figma/render/route.ts` (render route pattern)
- Step5 edit pattern: `src/components/wizard/Step5ReviewStoryboard.tsx` (structuredClone + setDeep)
- Fire-and-forget pattern: `docs/solutions/architecture-decisions/fire-and-forget-hero-image-generation.md`
- DashScope T2I pattern: `docs/solutions/integration-issues/dashscope-t2i-storyboard-images-fire-and-forget-polling.md`

### External References
- BytePlus Seedream docs: https://docs.byteplus.com/en/docs/ModelArk/1824121
- BytePlus Seedream endpoint: `https://ark.ap-southeast.bytepluses.com/api/v3/images/generations`
