# Social Posting Capability Registry Redesign

**Date**: 2026-03-13
**Status**: Brainstorm complete

## What We're Building

A centralized **Posting Registry** that maps each `format_spec` to its supported platforms, post types, content extractors, and validators. This replaces the current content-based capability detection with a format-driven approach, eliminates per-button if/else in PublishModal, and implements missing posting routes (image and carousel posting).

### Current Problems

1. **Matrix gaps**: `PLATFORM_CONTENT_MATRIX` declares capabilities (image posting to FB/IG/LinkedIn, carousel posting to IG/FB/LinkedIn) that have no corresponding API routes — misleading and confusing.
2. **PublishModal mess**: Lines 220-440 contain per-button conditional rendering with hardcoded tooltips, per-platform modal gating, and three separate conditions per button (postable + connected + not-already-posted).
3. **No format awareness**: Posting is entirely content-based (`hasVideo`, `hasText`, `hasImage`, `hasCarousel`). The `format_spec` is passed to PublishModal but only used in the header subtitle — never for capability gating.
4. **X route overload**: `/api/x/post-video/route.ts` handles video, text threads, AND image uploads via branching if/else — three different posting flows in one route.

### Target Architecture

```
format_spec → POSTING_REGISTRY[format_spec] → [
  { platform: 'youtube', postType: 'video', validator: (output) => !!output.video_url, ... },
  { platform: 'x', postType: 'image_tweet', validator: (output) => output.generated_image_urls?.length >= 1, ... },
  ...
]
```

PublishModal becomes a generic loop:
```
registry[formatSpec].filter(entry => entry.validator(output)).map(entry => <PlatformButton ...entry />)
```

## Why This Approach

**Centralized Format-Platform Registry** (Approach A) was chosen over:
- **Platform Adapters** (B): Spreads mapping across adapter files — harder to see full matrix. Over-abstracted for 6 platforms.
- **Two-Layer Matrix** (C): format → contentKinds → platforms adds indirection without solving the "what post type?" question.

The registry approach is the most direct expression of the requirement: one place to see exactly what platforms and post types each format supports.

## Key Decisions

1. **Format-driven with content validation**: `format_spec` defines which platforms appear, but validators still check that the actual content exists (e.g. video_url must be present for video posts). This prevents broken "Post to YouTube" buttons when video generation failed.

2. **Full mapping includes post type**: Each registry entry specifies not just "which platform" but "how" — e.g. a carousel format posted to X becomes a multi-image tweet, posted to Instagram becomes a carousel post, posted to Facebook becomes an album.

3. **Full implementation scope**: Not just architecture cleanup — also build out missing posting routes:
   - Image posting to Facebook, Instagram, LinkedIn
   - Carousel posting to Instagram, Facebook, LinkedIn
   - Remove false promises from the current matrix

4. **Registry entry shape** (proposed):
   ```typescript
   interface PostingRegistryEntry {
     platform: SocialPlatform
     postType: string          // 'video' | 'image_tweet' | 'text_thread' | 'carousel_post' | 'album' | 'reel' | 'image_post'
     label: string             // UI display: "Post as Reel", "Post as Tweet with Images"
     validator: (output: ContentOutputDetails) => boolean
     contentExtractor: (output: ContentOutputDetails) => PostPayload
   }

   type PostingRegistry = Record<string, PostingRegistryEntry[]>
   ```

5. **PublishModal becomes generic**: Loop over `POSTING_REGISTRY[formatSpec]`, filter by validator + connection status + already-posted, render uniform platform buttons. No more per-platform conditional blocks.

## Open Questions

- **format_spec taxonomy**: What are all the format_specs we need to map? Need to audit the `format_specs` table / content generation to get the full list.
- **Post type routing**: Should each postType get its own API route (e.g. `/api/x/post-image`, `/api/instagram/post-carousel`), or should existing routes accept a `postType` parameter and dispatch internally?
- **Modal consolidation**: Can we reduce the 6 separate modal components? Many share the same pattern (caption input + privacy selector + post button + polling). A generic `PostModal` with platform-specific option slots could work.
- **Fallback for unknown format_specs**: If a format_spec isn't in the registry, should we fall back to content-based detection (current behavior) or show nothing?
- **Instagram carousel API**: Instagram's carousel API has specific requirements (2-10 items, all same media type). Need to verify our carousel outputs meet these constraints.
- **LinkedIn image/carousel posting**: LinkedIn's API for image posts uses a different flow (register upload → upload binary → create post). Need to scope this.

## Platform × Post Type Matrix (Target)

| format_spec | YouTube | TikTok | Facebook | X | Instagram | LinkedIn |
|-------------|---------|--------|----------|---|-----------|----------|
| video_* | video | video | video | video_tweet | reel | - |
| carousel_* | - | - | album | image_tweet | carousel | carousel |
| infographic | - | - | image_post | image_tweet | image_post | image_post |
| article_text | - | - | - | text_thread | - | text_post |
| audio_* | - | - | - | - | - | - |

*Note: Exact format_spec names need auditing. Audio formats may gain platform support later (e.g. YouTube audio, SoundCloud).*

## Files to Change

### Core registry
- `src/lib/social/posting-registry.ts` — NEW: Central registry definition
- `src/lib/social/post-capabilities.ts` — REPLACE: Current content-based logic replaced by registry

### PublishModal refactor
- `src/components/library/PublishModal.tsx` — MAJOR: Replace per-button if/else with registry-driven loop

### New posting routes
- `src/app/api/facebook/post-image/route.ts` — NEW
- `src/app/api/instagram/post-carousel/route.ts` — NEW
- `src/app/api/instagram/post-image/route.ts` — NEW
- `src/app/api/linkedin/post-image/route.ts` — NEW
- `src/app/api/linkedin/post-carousel/route.ts` — NEW
- `src/app/api/facebook/post-carousel/route.ts` — NEW (or album)

### Existing route cleanup
- `src/app/api/x/post-video/route.ts` — REFACTOR: Split into post-video, post-image, post-text routes (or keep unified with cleaner dispatch)

### Modal consolidation (optional)
- Consider a generic `PostModal` component that platform-specific modals extend
