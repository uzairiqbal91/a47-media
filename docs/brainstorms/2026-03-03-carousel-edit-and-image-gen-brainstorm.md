# Brainstorm: Post-Render Carousel Editing + AI Image Generation

**Date:** 2026-03-03
**Status:** Draft
**Author:** Claude Code session

---

## What We're Building

A post-render editing experience for carousel slides. After the AI generates carousel text and n8n renders all slide images, users can **click into any slide** to:

1. **Edit text fields** (headline, subtitle, body, etc.) with real-time character/word limit validation
2. **Generate AI images** using BytePlus Seedream for slides that have image layers
3. **Re-render individual slides** directly via the VPS (bypassing n8n) to see their edits reflected in the final image

### User Flow

```
Step 6: Generate Content
  → AI generates carousel_structure + carousel_copy (existing)
  → n8n renders all slides (existing)
  → User sees rendered carousel slideshow (existing)
  → NEW: User clicks a slide → edit modal opens
    → Text fields pre-filled with AI-generated copy
    → Image field shows current image (if slide has image layer)
    → User edits text / generates new image via Seedream
    → User clicks "Re-render Slide"
    → VPS renders just that slide → replaces in carousel
  → User clicks "Done" when satisfied
```

---

## Why This Approach

### Edit After Render (not before)

- Users need to **see the visual result** before knowing what to change — a headline that reads fine as text might look too long when rendered on the actual template
- The initial n8n render gives users a concrete starting point to react to
- Avoids adding friction before the first render — users who are happy with the AI output can skip editing entirely

### Direct VPS Render (not n8n re-trigger)

- The shared VPS at `72.62.254.27:8200` supports `POST /api/render` with template_id + inputs → rendered image
- Per-slide re-render is fast (~2-5s) vs n8n full-batch (~30-60s for all slides)
- Only re-renders the edited slide, not the whole carousel
- Figmatic handover confirms A47 can call VPS directly with no auth

### BytePlus Seedream (not Gemini)

- Handover provides proven implementation pattern (`/api/generate-image` route)
- ~$0.035/image, 5-10s generation time
- 2048x2048 output suits template image layers
- Existing ARK_API_KEY already available (shared BytePlus account with Figmatic)

### Click-to-Edit Modal (not inline)

- Carousel slides are visually dense — inline editing would be cramped
- Modal provides focused editing context for one slide at a time
- Can show side-by-side: current rendered image + edit fields
- Consistent with common design patterns (Canva, etc.)

---

## Key Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| When to edit | After n8n renders all slides | Users need visual context to know what to change |
| Re-render path | Direct VPS (`/api/render`) | Fast per-slide re-render, no n8n overhead |
| Image generation API | BytePlus Seedream | Proven pattern from Figmatic handover |
| Edit UI | Modal on slide click | Focused editing, not cramped |
| Re-render scope | Single edited slide only | Fast, cheap, other slides unchanged |
| Image gen eligibility | Only slides with `requires_image: true` | Matches template structure |
| Text validation | Real-time char/word limits from template `text_limits` | Same enforcement as server-side `enforceTextLimits()` |

---

## Scope & Components

### New Components

1. **`SlideEditModal`** — Modal that opens when user clicks a slide
   - Shows current rendered slide image as preview
   - Text input fields for each `content` key in that slide's `carousel_copy`
   - Character/word count validation per field (from template `text_limits`)
   - AI image generation section (Seedream) for slides with image layers
   - "Re-render Slide" button → calls VPS → replaces slide image
   - "Cancel" to discard changes

2. **`SeedreamImageField`** — Reusable image generation component (inspired by Figmatic's `ImageGeneratorField`)
   - Tab toggle: "Current Image" vs "Generate with AI"
   - Prompt textarea + Generate button
   - Gallery of last 4 generations
   - Returns selected image URL to parent

### New API Routes

3. **`/api/generate-image/route.ts`** — Proxies to BytePlus Seedream
   - Validates Supabase session
   - Rate limiting (20/day per user)
   - Downloads generated image → uploads to Supabase Storage
   - Returns permanent image URL

4. **`/api/carousel/[runId]/render-slide/route.ts`** — Per-slide VPS re-render
   - Accepts: `{ slidePosition, templateId, inputs }` (text fields + image URL)
   - Calls VPS `POST /api/render` with template_id + inputs
   - VPS returns rendered image URL
   - Updates `content_outputs.generated_image_urls` array at the correct index
   - Updates `content_outputs.carousel_copy` with edited text

### Modified Components

5. **`FinalContentDisplay.tsx`** — Add "Edit" affordance on each slide
   - Edit icon/button overlay on slide thumbnails or main view
   - Click opens `SlideEditModal` for that slide position

6. **`Step6GenerateContent.tsx`** — Wire up edit state management
   - Track which slides have been edited
   - Handle re-render loading states per slide
   - Update `generatedImageUrls` when a slide is re-rendered

### Data Flow

```
SlideEditModal
  ├── Text edit → updates local carousel_copy for that slide
  ├── Image gen → POST /api/generate-image → gets Seedream URL
  └── Re-render → POST /api/carousel/[runId]/render-slide
        ├── Sends: { templateId, inputs: { headline, subtitle, image_url, ... } }
        ├── VPS renders → returns new image URL
        ├── Updates content_outputs.generated_image_urls[position]
        └── Updates content_outputs.carousel_copy.slides[position]
```

---

## Template Field Mapping

To populate the edit modal, we need to know what fields each template supports. This comes from two sources:

- **`carousel_copy.slides[n].content`** — the AI-generated key-value pairs (what to edit)
- **`carousel_structure.slides[n].requires_image`** — whether to show image generation
- **Template `text_limits`** — loaded via `buildTemplateLimitsLookup()` for validation

The VPS `POST /api/render` expects inputs keyed by `input_name` from the template layers. The `carousel_copy` content keys should already match these (the AI is prompted to use the template's field names).

---

## Resolved Questions

1. **Version management:** Edits mutate the current version in place. No new version created — the user is intentionally refining their carousel.

## Open Questions (To Investigate During Planning)

1. **Template ID mapping (VPS vs A47):** The carousel_structure template IDs (e.g. `"breaking_news_neutral"`) may not match VPS template IDs directly. n8n currently handles the translation. Need to investigate what n8n does — check the n8n workflow or VPS template list to understand the mapping.

2. **VPS image handling in render:** When the VPS renders a slide with an `image_url` input, does it download the URL and composite it? Or does it expect local storage? Need to verify with a test call to `POST /api/render`.

3. **Re-rendered slide storage:** Should re-rendered images go into the same `A47/Graphic/` bucket path (matching n8n conventions), or a separate path? Since we're updating `generated_image_urls` manually (not via DB trigger), we have flexibility — but should use the same bucket for consistency.
