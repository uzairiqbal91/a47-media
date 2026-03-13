---
title: "refactor: Social Posting Capability Registry"
type: refactor
date: 2026-03-13
brainstorm: docs/brainstorms/2026-03-13-social-posting-capability-registry-brainstorm.md
---

# refactor: Social Posting Capability Registry

## Overview

Replace the content-based posting capability detection with a centralized **Posting Registry** that maps each `format_spec` to its supported platforms, post types, validators, and content extractors. Refactor PublishModal from per-button if/else to a generic registry-driven loop. Implement missing posting routes (image and carousel posting for Instagram, Facebook, LinkedIn). Migrate LinkedIn from deprecated UGC Posts API to the current Posts API.

## Problem Statement

1. **Matrix gaps**: `PLATFORM_CONTENT_MATRIX` declares capabilities (image→FB/IG/LinkedIn, carousel→IG/FB/LinkedIn) with **no backend routes** — misleading.
2. **PublishModal mess**: Lines 220-440 contain per-button conditionals with hardcoded tooltips, 3 conditions per button, and per-platform modal gating blocks.
3. **No format awareness**: `format_spec` is passed to PublishModal but only used in the header subtitle — never for capability gating.
4. **X route overload**: `/api/x/post-video/route.ts` handles video, text threads, AND image uploads via branching if/else.
5. **LinkedIn API deprecated**: Current route uses `v2/ugcPosts` (legacy). OAuth scopes (`r_liteprofile`, `r_emailaddress`) are also deprecated — must migrate to OpenID Connect scopes + Posts API.

## Proposed Solution

### Architecture: Centralized Format-Platform Registry

A single `POSTING_REGISTRY` in `src/lib/social/posting-registry.ts`:

```typescript
interface PostingRegistryEntry {
  platform: SocialPlatform
  postType: PostType
  label: string                                    // UI: "Post as Reel", "Post as Carousel"
  validator: (output: ContentOutputDetails) => boolean
  contentExtractor: (output: ContentOutputDetails) => PostContent
}

type PostingRegistry = Record<string, PostingRegistryEntry[]>
// Key = `${format}::${spec_name}` or just `format` for catch-all
```

**Design decisions:**
- **Format-driven with content validation**: format_spec defines which platforms appear; validators confirm content actually exists (e.g. `video_url` must be present).
- **One button per platform**: When multiple postTypes exist for the same platform (e.g. carousel→X could be image_tweet or text_tweet), the registry picks the "richest" type. No duplicate platform buttons.
- **Platform modals remain**: Registry controls button rendering only. Platform-specific modals stay for user-input fields (YouTube title/category, Instagram account picker, LinkedIn visibility).
- **Static TypeScript map**: Not DB-driven. Format specs change infrequently.

### Target Registry Matrix

| format_spec | YouTube | TikTok | Facebook | X | Instagram | LinkedIn |
|---|---|---|---|---|---|---|
| video (any) | video | video | video | video_tweet | reel | — |
| Carousel 5/7/10 | — | — | multi_photo | image_tweet | carousel | multi_image |
| Quote Card | — | — | single_photo | image_tweet | single_image | single_image |
| Single-page carousel | — | — | single_photo | image_tweet | single_image | single_image |
| Infographic | — | — | single_photo | image_tweet | single_image | single_image |
| Blog Post Long/Short | — | — | — | text_thread | — | text |
| LinkedIn Post | — | — | — | text_thread | — | text |
| Newsletter | — | — | — | text_thread | — | text |
| Tweet Thread N | — | — | — | text_thread | — | text |
| Audio (all) | — | — | — | — | — | — |

**Audio**: No posting in v1. PublishModal shows "Export only" message when registry returns empty array.

## Technical Approach

### Phase 1: Foundation (Registry + Shared Utilities)

Build the registry infrastructure and shared utilities that all subsequent phases depend on.

#### 1.1 Shared ownership verification utility

Extract the `content_outputs → runs → publisher_id` IDOR check chain into a reusable function.

**Create** `src/lib/social/verify-ownership.ts`:
```typescript
export async function verifyContentOutputOwnership(
  supabase: SupabaseClient,
  contentOutputId: string,
  userId: string
): Promise<ContentOutputDetails | null>
// Returns full content_output row with joined run data, or null if not found/not owned
// Single query with inner join on runs table
```

**Why**: 6 existing routes + 6 new routes all need this. Current routes implement it slightly differently (different select clauses, different join patterns). Centralizing prevents IDOR check divergence.

#### 1.2 Stale post cleanup utility

**Create** `src/lib/social/cleanup-stale-posts.ts`:
```typescript
export async function cleanupStalePosts(supabase: SupabaseClient): Promise<void>
// Marks content_output_posts rows stuck at 'uploading' for >15 min as 'failed'
// Similar pattern to cleanupStaleJobs() in AI Videos
```

#### 1.3 Image conversion utility

**Create** `src/lib/social/image-utils.ts`:
```typescript
export async function ensureJpeg(imageUrl: string): Promise<Buffer>
// Downloads image from URL, converts PNG→JPEG via sharp, returns buffer
// Used by Instagram routes (JPEG-only requirement)

export async function downloadImageBuffer(imageUrl: string): Promise<Buffer>
// Downloads image and returns raw buffer (for LinkedIn binary upload)

export async function getSignedImageUrl(storagePath: string): Promise<string>
// Generates Supabase signed URL for image (for Instagram/Facebook which need public URLs)
```

#### 1.4 Posting Registry

**Create** `src/lib/social/posting-registry.ts`:
```typescript
export type SocialPlatform = 'youtube' | 'tiktok' | 'facebook' | 'x' | 'instagram' | 'linkedin'

export type PostType =
  | 'video' | 'reel'                    // video platforms
  | 'video_tweet' | 'text_thread' | 'image_tweet'  // X
  | 'single_photo' | 'multi_photo'     // Facebook
  | 'single_image' | 'carousel'        // Instagram
  | 'text' | 'single_image_li' | 'multi_image_li'  // LinkedIn

export interface PostingRegistryEntry {
  platform: SocialPlatform
  postType: PostType
  label: string
  icon?: string
  validator: (output: ContentOutputDetails) => boolean
  // No contentExtractor here — modals/routes handle content extraction
}

export const POSTING_REGISTRY: Record<string, PostingRegistryEntry[]> = { ... }

export function getRegistryEntries(format: string, specName: string): PostingRegistryEntry[]
// Lookup: tries `${format}::${specName}` first, falls back to `${format}`, then empty array

export function getPostablePlatforms(
  format: string, specName: string, output: ContentOutputDetails
): Array<{ platform: SocialPlatform; postType: PostType; label: string }>
// Filters registry entries by validator, deduplicates per platform (richest type wins)
```

**Replace** `src/lib/social/post-capabilities.ts` — the old `PLATFORM_CONTENT_MATRIX`, `getCapabilities()`, and `getPostablePlatforms()` are superseded by registry functions. Keep `extractBestText()` as a utility.

#### 1.5 Add `post_type` column to content_output_posts

**Create** migration `supabase/migrations/20260313_add_post_type_to_content_output_posts.sql`:
```sql
ALTER TABLE content_output_posts ADD COLUMN post_type TEXT;
-- Backfill existing rows based on platform
UPDATE content_output_posts SET post_type = 'video' WHERE platform IN ('youtube', 'tiktok');
UPDATE content_output_posts SET post_type = 'video' WHERE platform = 'facebook' AND post_type IS NULL;
UPDATE content_output_posts SET post_type = 'reel' WHERE platform = 'instagram' AND post_type IS NULL;
UPDATE content_output_posts SET post_type = 'text' WHERE platform = 'linkedin';
UPDATE content_output_posts SET post_type = 'video_tweet' WHERE platform = 'x' AND payload->>'has_video' = 'true';
UPDATE content_output_posts SET post_type = 'text_thread' WHERE platform = 'x' AND post_type IS NULL;
```

**Keep** UNIQUE on `(content_output_id, platform)` — one post per platform per output. The `post_type` column is informational (for analytics/debugging), not part of the unique constraint.

---

### Phase 2: LinkedIn API Migration

Migrate LinkedIn from deprecated UGC Posts API to current Posts API. This unblocks image posting and fixes the deprecated OAuth scopes.

#### 2.1 Update LinkedIn OAuth scopes

**Edit** `src/app/api/linkedin/route.ts`:
- Change scopes from `r_liteprofile r_emailaddress w_member_social` to `openid profile email w_member_social`

#### 2.2 Migrate text posting to Posts API

**Edit** `src/app/api/linkedin/post-text/route.ts`:
- Replace `v2/ugcPosts` endpoint with `rest/posts`
- Add required headers: `Linkedin-Version: 202602`, `X-Restli-Protocol-Version: 2.0.0`
- Update request body shape to Posts API format:
  ```json
  {
    "author": "urn:li:person:<ID>",
    "commentary": "<text>",
    "visibility": "PUBLIC",
    "distribution": { "feedDistribution": "MAIN_FEED" },
    "lifecycleState": "PUBLISHED"
  }
  ```
- Keep existing `after()` pattern, ownership check, upsert logic
- Add `post_type: 'text'` to upsert payload

#### 2.3 Create LinkedIn image posting route

**Create** `src/app/api/linkedin/post-image/route.ts`:
- 3-step flow: `POST /rest/images?action=initializeUpload` → `PUT <uploadUrl>` with binary → `POST /rest/posts` with image URN
- Use `downloadImageBuffer()` from image-utils for binary upload
- Accept `{ content_output_id, text, visibility, image_source }` from modal
- `image_source`: which image to post (`infographic_image.image_url` or first of `generated_image_urls`)
- Upsert `content_output_posts` with `post_type: 'single_image_li'`
- `maxDuration = 300`, `after()` pattern

#### 2.4 Create LinkedIn multi-image posting route

**Create** `src/app/api/linkedin/post-multi-image/route.ts`:
- Upload each image via Images API (sequential — LinkedIn has no batch upload)
- Create post with `content.multiImage.images` array
- Accept `{ content_output_id, text, visibility }` — images from `generated_image_urls`
- LinkedIn constraint: 2-20 images
- Upsert with `post_type: 'multi_image_li'`
- `maxDuration = 300`

#### 2.5 Update LinkedInPostModal

**Edit** `src/components/library/LinkedInPostModal.tsx`:
- Accept `postType` prop from PublishModal (via registry)
- When `postType === 'single_image_li'` or `'multi_image_li'`: show image preview, route to image/multi-image API
- When `postType === 'text'`: existing text-only flow (updated API)
- Add image count display for multi-image

---

### Phase 3: Instagram Image & Carousel Posting

#### 3.1 Create Instagram single image posting route

**Create** `src/app/api/instagram/post-image/route.ts`:
- 2-step container flow (same as existing Reels but without `media_type: "REELS"`)
- Use `ensureJpeg()` for PNG→JPEG conversion
- Use `getSignedImageUrl()` for publicly accessible URL
- Accept `{ content_output_id, caption, instagram_account_id, image_source }`
- No polling needed for images (containers are `FINISHED` immediately)
- Upsert with `post_type: 'single_image'`
- `maxDuration = 120`

#### 3.2 Create Instagram carousel posting route

**Create** `src/app/api/instagram/post-carousel/route.ts`:
- 3-step flow: create item containers (one per image) → create carousel container → publish
- Validate 2-10 images (reject if <2 or >10)
- Convert all images to JPEG via `ensureJpeg()`
- Generate signed URLs for all images
- `children` parameter: comma-separated container IDs (not JSON array)
- Poll carousel container status until `FINISHED`
- Accept `{ content_output_id, caption, instagram_account_id }`
- Upsert with `post_type: 'carousel'`
- `maxDuration = 300` (10 images = many API calls)

#### 3.3 Update InstagramPostModal

**Edit** `src/components/library/InstagramPostModal.tsx`:
- Accept `postType` prop
- When `postType === 'single_image'` or `'carousel'`: show image preview grid, route to appropriate API
- When `postType === 'reel'`: existing video flow
- Add image count badge for carousel
- Show JPEG conversion notice

---

### Phase 4: Facebook Image & Multi-Photo Posting

#### 4.1 Create Facebook single photo posting route

**Create** `src/app/api/facebook/post-photo/route.ts`:
- Simple `POST /{page-id}/photos` with `url` parameter
- Use `getSignedImageUrl()` for Supabase images
- Accept `{ content_output_id, caption, target_type, page_id, image_source }`
- Reuse existing page/profile target selection from FacebookPostModal
- Upsert with `post_type: 'single_photo'`
- `maxDuration = 120`

#### 4.2 Create Facebook multi-photo posting route

**Create** `src/app/api/facebook/post-multi-photo/route.ts`:
- 2-step: upload each photo as `published: false` → create feed post with `attached_media`
- `attached_media` uses bracket notation: `attached_media[0]`, `attached_media[1]`, etc.
- Use `media_fbid` (not `id`) when referencing photos
- If one image upload fails, abort and fail the whole post (no partial posts)
- Accept `{ content_output_id, message, target_type, page_id }`
- Upsert with `post_type: 'multi_photo'`
- `maxDuration = 300`

#### 4.3 Update FacebookPostModal

**Edit** `src/components/wizard/FacebookPostModal.tsx`:
- Accept `postType` prop
- When `postType === 'single_photo'` or `'multi_photo'`: show image preview, route to photo API
- When `postType === 'video'`: existing video flow
- Reuse existing page/profile target selector

---

### Phase 5: PublishModal Refactor

#### 5.1 Refactor PublishModal to registry-driven

**Edit** `src/components/library/PublishModal.tsx`:

Replace the hardcoded 6-button grid (lines 220-440) with:

```typescript
const entries = getPostablePlatforms(format, specName, details)
// Filter by connection status and already-posted status
const buttons = entries.filter(e => isConnected(e.platform) || !postsByPlatform[e.platform])

// Render generic loop
{buttons.map(entry => (
  <PlatformButton
    key={entry.platform}
    platform={entry.platform}
    label={entry.label}
    connected={isConnected(entry.platform)}
    posted={!!postsByPlatform[entry.platform]}
    postUrl={postsByPlatform[entry.platform]?.url}
    onClick={() => openModal(entry.platform, entry.postType)}
  />
))}
```

- Remove per-platform conditional rendering blocks
- Remove `getCapabilities()` and `getPostablePlatforms()` imports from old post-capabilities
- Pass `postType` to each modal via state: `const [activeModal, setActiveModal] = useState<{platform, postType} | null>(null)`
- Render modals based on `activeModal.platform` (keep platform-specific modals)
- Add empty-state message when registry returns no entries: "This format doesn't support direct posting. Use Copy & Export."

#### 5.2 Extract PlatformButton component

**Create** `src/components/library/PlatformButton.tsx`:
- Renders platform icon + label + status badge (connected/posted/disabled)
- Tooltip explaining disabled state (not connected, already posted, etc.)
- Replaces the 6 inline button blocks

#### 5.3 Update modal rendering

**Edit** `src/components/library/PublishModal.tsx`:
- Single modal rendering block using switch on `activeModal.platform`
- Each modal receives `postType` as prop to determine which API route to call
- Remove the `capabilities.hasVideo && details.video_url` guard — validators handle this

---

### Phase 6: Existing Route Cleanup

#### 6.1 Add `post_type` to existing route upserts

**Edit** all 6 existing posting routes to include `post_type` in their `content_output_posts` upsert:
- YouTube: `post_type: 'video'`
- TikTok: `post_type: 'video'`
- Facebook video: `post_type: 'video'`
- X video: `post_type: 'video_tweet'`
- X text: `post_type: 'text_thread'`
- X image: `post_type: 'image_tweet'`
- Instagram video: `post_type: 'reel'`
- LinkedIn text: `post_type: 'text'`

#### 6.2 Use shared ownership utility

**Edit** all existing posting routes to use `verifyContentOutputOwnership()` instead of inline queries.

#### 6.3 Add `maxDuration` to routes missing it

**Edit** any existing posting routes without `maxDuration` export — ensure all have `maxDuration = 300`.

#### 6.4 Integrate stale post cleanup

**Edit** PublishModal to call `cleanupStalePosts()` on mount (same pattern as AI Videos calling `cleanupStaleJobs()` before showing status).

---

## Acceptance Criteria

### Functional Requirements
- [ ] Posting Registry maps all format_specs to their supported platforms and post types
- [ ] PublishModal renders buttons from registry entries, not hardcoded if/else
- [ ] Audio formats show "Export only" message (no posting platforms)
- [ ] LinkedIn text posting works via new Posts API (not deprecated UGC)
- [ ] LinkedIn image posting works (single image from infographic/carousel)
- [ ] LinkedIn multi-image posting works (carousel slides)
- [ ] Instagram single image posting works (with JPEG conversion)
- [ ] Instagram carousel posting works (2-10 images, JPEG converted)
- [ ] Facebook single photo posting works (via page or profile)
- [ ] Facebook multi-photo posting works (carousel slides as album)
- [ ] All new routes have IDOR ownership checks via shared utility
- [ ] All new routes use `after()` pattern with appropriate `maxDuration`
- [ ] `content_output_posts` rows include `post_type` column
- [ ] Stale posts (stuck at `uploading` >15min) auto-cleaned on PublishModal mount

### Non-Functional Requirements
- [ ] No regression on existing video posting (YouTube, TikTok, Facebook, Instagram, X)
- [ ] No regression on existing text posting (LinkedIn, X)
- [ ] Instagram image URLs converted to JPEG before API call
- [ ] LinkedIn OAuth uses current scopes (`openid profile email w_member_social`)
- [ ] All new routes return generic error messages (no internal leak)

### Quality Gates
- [ ] `npm run build` passes with no TypeScript errors
- [ ] All existing posting flows manually tested after refactor
- [ ] New image/carousel flows tested with real platform APIs

## Dependencies & Risks

### Dependencies
- **LinkedIn OAuth scope change** requires users to re-connect LinkedIn (existing tokens may lack new scopes)
- **Instagram JPEG conversion** requires `sharp` library (already in dependencies? verify)
- **Facebook multi-photo** requires `pages_manage_posts` permission (verify existing FB app has this)

### Risks

| Risk | Impact | Mitigation |
|---|---|---|
| LinkedIn API migration breaks existing text posting | High | Migrate text posting first, test before adding image routes |
| Instagram rejects converted JPEGs (quality/format issues) | Medium | Test with various image sizes from carousel pipeline |
| Facebook rate limiting on multi-photo upload | Medium | Sequential uploads with 500ms delay between images |
| Existing users' LinkedIn tokens lack new scopes | High | Auto-disconnect on scope error, prompt re-auth |
| `after()` timeout on large carousel uploads (10 images) | Medium | `maxDuration = 300` + stale post cleanup |

## Implementation Order

```
Phase 1 (Foundation)     → Phase 2 (LinkedIn)      → Phase 3 (Instagram)
    ↓                         ↓                          ↓
  Registry                  OAuth fix              Image + Carousel
  Utilities                 Text migration          JPEG conversion
  Migration                 Image route             Account picker
  Ownership util            Multi-image route
                                                         ↓
                            Phase 4 (Facebook)     → Phase 5 (PublishModal)  → Phase 6 (Cleanup)
                                ↓                       ↓                        ↓
                            Single photo            Registry-driven          post_type backfill
                            Multi-photo             PlatformButton           Shared ownership
                            Target selector         Modal routing            maxDuration audit
```

**Recommended build order**: Phase 1 → 2 → 5 → 3 → 4 → 6

Rationale: LinkedIn migration (Phase 2) is highest risk and should be validated early. PublishModal refactor (Phase 5) can happen after Phase 2 to immediately benefit from the registry. Instagram and Facebook (Phases 3-4) are net-new routes with lower risk. Cleanup (Phase 6) is last.

## Files Changed Summary

### New Files (12)
- `src/lib/social/posting-registry.ts` — Central registry
- `src/lib/social/verify-ownership.ts` — Shared IDOR check
- `src/lib/social/cleanup-stale-posts.ts` — Stale post cleanup
- `src/lib/social/image-utils.ts` — JPEG conversion, download, signed URLs
- `src/components/library/PlatformButton.tsx` — Generic platform button
- `src/app/api/linkedin/post-image/route.ts` — LinkedIn image posting
- `src/app/api/linkedin/post-multi-image/route.ts` — LinkedIn multi-image
- `src/app/api/instagram/post-image/route.ts` — Instagram single image
- `src/app/api/instagram/post-carousel/route.ts` — Instagram carousel
- `src/app/api/facebook/post-photo/route.ts` — Facebook single photo
- `src/app/api/facebook/post-multi-photo/route.ts` — Facebook multi-photo
- `supabase/migrations/20260313_add_post_type_to_content_output_posts.sql` — Migration

### Modified Files (12)
- `src/lib/social/post-capabilities.ts` — Replaced by registry (keep `extractBestText`)
- `src/components/library/PublishModal.tsx` — Registry-driven refactor
- `src/components/library/LinkedInPostModal.tsx` — postType-aware
- `src/components/library/InstagramPostModal.tsx` — postType-aware
- `src/components/wizard/FacebookPostModal.tsx` — postType-aware
- `src/components/library/XPostModal.tsx` — Minor (add post_type to API call)
- `src/app/api/linkedin/route.ts` — OAuth scope update
- `src/app/api/linkedin/post-text/route.ts` — Posts API migration
- `src/app/api/youtube/post-video/route.ts` — Shared ownership + post_type
- `src/app/api/tiktok/post-video/route.ts` — Shared ownership + post_type
- `src/app/api/facebook/post-video/route.ts` — Shared ownership + post_type
- `src/app/api/instagram/post-video/route.ts` — Shared ownership + post_type

## References

### Internal
- [Social Posting Architecture](docs/SOCIAL-POSTING.md)
- [Brainstorm](docs/brainstorms/2026-03-13-social-posting-capability-registry-brainstorm.md)
- [IDOR Hardening](docs/solutions/security-issues/social-media-posting-idor-cross-platform-hardening.md)
- [YouTube after() Pattern](docs/solutions/architecture-decisions/youtube-direct-posting-vercel-after-pattern.md)
- [TikTok Chunked Upload](docs/solutions/architecture-decisions/tiktok-direct-posting-vercel-after-pattern.md)
- [Facebook Security Hardening](docs/solutions/integration-issues/facebook-api-security-hardening-and-ui-integration.md)

### External APIs
- [Instagram Content Publishing](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login/content-publishing/)
- [Facebook Page Photos API](https://developers.facebook.com/docs/graph-api/reference/page/photos/)
- [LinkedIn Posts API](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api)
- [LinkedIn Images API](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/images-api)
- [LinkedIn MultiImage API](https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/multiimage-post-api)
