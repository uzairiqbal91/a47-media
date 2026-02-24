# Text Content Hero Image Generation

**Date**: 2026-02-24
**Status**: Brainstorm
**Author**: Andre

---

## What We're Building

An auto-generated editorial illustration that accompanies every text-based content output (Blog Post Long/Short, LinkedIn Post, Newsletter, Tweet Thread). When a user generates text content, a hero image is produced immediately after, using the same Gemini 3 Pro Image model (via `callOpenRouterImageGen`) already used for infographics.

The image serves as a visual companion — like a magazine header or editorial illustration — making text-only outputs more presentable and share-ready.

## Why This Approach

- **Editorial illustration style** chosen over infographic-lite or branded thumbnails because it's the most versatile across all text formats and doesn't require text overlay (which AI image models handle poorly)
- **Sequential generation** (text first, then image) so the image prompt can reference actual generated content — headlines, themes, tone — producing more contextually relevant visuals
- **Simple one-click regenerate** (no user feedback input) keeps the UX lightweight; the goal is a quick companion image, not a design tool
- **4:3 landscape for all formats** (2880x2160px) — works as hero image for blogs/newsletters and as a social card for LinkedIn/Twitter

## Key Decisions

1. **Scope**: All text formats get an image — Blog Post (Long/Short), LinkedIn Post, Newsletter, Tweet Thread
2. **Trigger**: Auto-generated alongside text content in a single user action (sequential behind the scenes)
3. **Image style**: Editorial illustration — abstract, magazine-style graphic inspired by article topic and generated content
4. **Aspect ratio**: 4:3 (2880x2160) for all formats, minimum 2160px on shortest side
5. **Model**: Gemini 3 Pro Image via OpenRouter (`callOpenRouterImageGen`) — same as infographics
6. **Regeneration**: Simple one-click "Regenerate Image" button, no feedback/guidance input
7. **UI placement**: Image appears above the text content in the right panel (hero position)

## Technical Context (from codebase research)

### Existing Patterns to Follow

- **Image generation**: `callOpenRouterImageGen(prompt, aspectRatio)` in `src/lib/ai/openrouter.ts` — returns `{ base64Data, mimeType, textResponse }`
- **Image storage**: Infographics use `infographics` Supabase bucket with path `{runId}/v{version}.{ext}`, metadata stored in `content_outputs.infographic_image` JSONB column
- **Aspect ratio map**: `ASPECT_RATIO_DIMENSIONS` in `src/lib/ai/infographic-prompts.ts` already has `4:3 = 2880x2160`
- **Content route**: `src/app/api/runs/[id]/content/route.ts` — text formats handled in the "everything else" branch (lines 619-840)
- **Display**: `ContentOutputView.tsx` routes text formats to `FormatContentDisplay`, which delegates to format-specific renderers (BlogPostDisplay, LinkedInPostDisplay, etc.)

### Storage Approach

The `content_outputs` table already has an `infographic_image` JSONB column. Options:
- **Reuse `infographic_image`** — it's currently only populated for infographic format, could be repurposed as a general "hero image" column
- **Add a new `hero_image` column** — cleaner separation, no ambiguity about what the column means

### Generation Flow

1. User clicks "Generate" on a text format
2. Text content is generated via `callOpenRouter` (existing flow)
3. Text content JSON is parsed and stored in `content_outputs.content`
4. An image prompt is constructed from: article title, article summary, generated headline/title, key themes, and House Lens brand context
5. Image is generated via `callOpenRouterImageGen(prompt, '4:3')`
6. Image is uploaded to Supabase storage, metadata stored in `content_outputs`
7. Frontend displays image above text content

### Image Prompt Construction

The prompt should produce an editorial illustration by combining:
- Article subject matter and key themes
- The generated content's headline/title for thematic alignment
- House Lens brand voice hints (e.g., if the lens is "bold and provocative" vs "calm and analytical")
- Explicit instructions: no text/words in the image, editorial/magazine style, professional quality

## Resolved Questions

1. **Storage column**: Add a new `hero_image` JSONB column to `content_outputs` — cleaner semantics than overloading `infographic_image`
2. **Loading UX**: Show text immediately with an image skeleton/shimmer above it. Image fades in when ready. User can start reading while waiting.
3. **Credit cost**: Included in the text format generation cost — no additional charge for the hero image

## Out of Scope

- User-provided image guidance/feedback on regeneration (keep it simple)
- Per-format aspect ratio customization
- Image editing or cropping tools
- Text overlay on images (AI models handle this poorly)
