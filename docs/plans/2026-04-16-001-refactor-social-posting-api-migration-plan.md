---
title: "refactor: Migrate social posting from direct integrations to Post for Me unified API"
type: refactor
status: active
date: 2026-04-16
origin: docs/brainstorms/2026-04-16-social-posting-api-migration-requirements.md
deepened: 2026-04-16
---

# Migrate Social Posting to Post for Me Unified API

## Overview

Replace 6 direct social platform integrations (33 API route files, ~6,800 lines) with Post for Me's unified social posting API ($10/mo). Using their **Quickstart mode** (managed app), we eliminate not only OAuth flow management, token refresh, and platform-specific upload handling, but also **all platform developer app registration** — no Meta app review, no demo videos, no Google OAuth consent verification, no TikTok developer portal approvals. Post for Me provides their own pre-approved apps on each platform.

## Problem Frame

Engineering time maintaining per-platform OAuth flows, token refresh, chunked video uploads, API quirk handling, **and platform developer app approvals** across YouTube, TikTok, Facebook, Instagram, LinkedIn, and X/Twitter is better spent on core product. Each platform has unique upload protocols (X: 1MB chunked + polling, Facebook: 3-phase resumable, Instagram: container polling, TikTok: 64MB chunked) and unique developer program requirements (Meta: business verification + demo video, Google: OAuth consent screen verification, TikTok: scope review). (see origin: docs/brainstorms/2026-04-16-social-posting-api-migration-requirements.md)

## Requirements Trace

- R1. Replace all 6 direct platform integrations with Post for Me's unified API
- R2. All-at-once migration — no interim dual-system maintenance
- R3. Preserve current posting capabilities: video, image, multi-image/carousel, text
- R4. Post for Me handles OAuth flows for connecting user social accounts (Quickstart mode — their pre-approved app, users see "Post for Me" branding on OAuth consent)
- R5. Preserve `content_output_posts` table schema and status lifecycle
- R6. Minimal user-facing changes to `PublishModal` and platform capability detection
- R7. Monthly cost under $50/mo at current usage ($10/mo for 1,000 posts)

## Scope Boundaries

- **In scope**: Posting, OAuth account connection via Post for Me Quickstart, removing direct integrations, env var cleanup, removing platform developer app dependencies
- **Out of scope**: Post scheduling, analytics, multi-account per platform, batch posting (v2)
- **Out of scope**: Migrating existing OAuth tokens — users reconnect via Post for Me
- **Out of scope**: Changes to `content_output_posts` schema or `PublishModal` polling logic
- **Out of scope**: White-label OAuth branding (users will see "Post for Me" on consent screens — accepted trade-off)

## Context & Research

### Relevant Code and Patterns

**To remove (33 route files):**
- `src/app/api/youtube/` — 4 routes (OAuth, access-token, disconnect, post-video)
- `src/app/api/tiktok/` — 4 routes
- `src/app/api/facebook/` — 7 routes (includes pages, post-video, post-photo, post-multi-photo)
- `src/app/api/instagram/` — 7 routes (includes accounts, post-video, post-image, post-carousel)
- `src/app/api/linkedin/` — 6 routes (includes post-text, post-image, post-multi-image)
- `src/app/api/x/` — 5 routes (includes post-video, post alias)

**To preserve (platform-agnostic helpers):**
- `src/lib/social/post-helpers.ts` — `markPostUploading()`, `markPostCompleted()`, `markPostFailed()`, `handlePostFailure()`, `isPostAlreadyInProgress()`, `notifyPublisher()`, `boundedParallel()`, `verifyContentOutputOwnership()` (via `verify-ownership.ts`)
- `src/lib/social/post-capabilities.ts` — `getCapabilities()`, `getPostablePlatforms()`, `PLATFORM_CONTENT_MATRIX`
- `src/lib/social/posting-registry.ts` — format-to-platform mapping
- `src/lib/social/cleanup-stale-posts.ts` — stale post cleanup
- `src/lib/social/content-output-posts.ts` — client-side polling

**To remove (platform-specific helpers):**
- `src/lib/social/oauth-tokens-storage.ts` — token bucket management (Post for Me manages tokens)
- `src/lib/social/image-utils.ts` — SSRF guard and image processing for direct uploads
- `src/lib/social/linkedin-commentary-limit.ts` — LinkedIn-specific truncation (limits move to UnifiedPostModal)

**UI to modify:**
- `src/components/settings/IntegrationsTab.tsx` — redirect to Post for Me OAuth instead of per-platform routes
- `src/components/settings/SocialConnectModal.tsx` — simplify to single Post for Me connection flow
- `src/app/dashboard/settings/linkedin-callback/page.tsx` — remove (LinkedIn-specific callback)
- `src/components/library/PublishModal.tsx` — adapt to use unified posting route
- Platform-specific post modals (6 files) — replace with unified `UnifiedPostModal`

**Database:**
- `social_connections` table — preserve schema with addition of `postforme_account_id`
- `content_output_posts` table — preserve as-is (R5)
- `oauth_tokens` Supabase Storage bucket — deprecate (Post for Me manages tokens)

### Institutional Learnings

- **Security (IDOR hardening)**: All posting routes must call `verifyContentOutputOwnership()` before any action. Return generic 404 for ownership failures. Use `sanitizeErrorForUser()` for client-facing errors. (from `docs/solutions/security-issues/social-media-posting-idor-cross-platform-hardening.md`)
- **Token migration pitfalls**: Previous `videos` → `oauth_tokens` bucket migration needed dual-read fallback. This migration sidesteps the problem since users reconnect fresh via Post for Me. (from `docs/solutions/code-review/social-posting-pr117-code-review-fixes.md`)
- **TikTok AI disclosure**: `is_aigc: true` must be set for AI-generated content. Verify Post for Me passes this flag. (from `docs/solutions/architecture-decisions/tiktok-direct-posting-vercel-after-pattern.md`)
- **Env var drift**: Current system has 20+ env vars with documented naming mismatches. Migration eliminates ALL platform env vars — Post for Me's managed app means we don't need any platform credentials. (from `docs/solutions/integration-issues/env-var-naming-mismatch-vercel-drift.md`)
- **`after()` pattern**: Vercel kills functions after response. Even with Post for Me, the `after()` pattern is needed for the submission call. (from `docs/solutions/architecture-decisions/youtube-direct-posting-vercel-after-pattern.md`)

### External References

- [Post for Me homepage](https://www.postforme.dev/) — $10/mo, Quickstart + White Label modes
- [Post for Me developer docs](https://www.postforme.dev/developers) — TypeScript SDK available
- [Post for Me FAQ](https://www.postforme.dev/faq) — Quickstart = no developer approval needed
- [Post for Me carousel guide](https://www.postforme.dev/resources/creating-carousels-and-multi-media-posts) — mixed media carousels supported
- Post for Me is open source (AGPL-3.0) at `github.com/DayMoonDevelopment/post-for-me` — can inspect implementation if needed

## Key Technical Decisions

- **Quickstart mode (managed app)**: Post for Me provides their own pre-approved developer apps on all 9 platforms. We do NOT register our own OAuth apps. Users see "Post for Me" on OAuth consent screens — accepted trade-off for eliminating all platform approval grunt work. Can upgrade to White Label later if branding matters.
- **No platform credentials needed**: Unlike Outstand (BYOK), Post for Me Quickstart means we don't need `YOUTUBE_CLIENT_ID`, `FACEBOOK_APP_ID`, etc. at all. All 20+ platform env vars can be removed entirely.
- **Single unified posting route**: Replace 19 platform-specific posting routes with one `POST /api/social/post` route that delegates to Post for Me's `POST /v1/social-posts` API.
- **Single OAuth connection route**: Replace 12 OAuth routes (6 init + 6 callback) with `POST /api/social/connect` and `POST /api/social/callback` that use Post for Me's OAuth orchestration.
- **Preserve `social_connections` table with schema addition**: Add nullable `postforme_account_id` column to map to Post for Me's social account identifier (needed for disconnect and webhook mapping).
- **Preserve `post-helpers.ts` orchestration**: The `markPostUploading → after() → markPostCompleted/Failed` lifecycle pattern stays. Only the inner API call changes.
- **Unified post modal**: Replace 6 platform-specific modals with one `UnifiedPostModal`. Carry forward platform-specific client-side validation limits (LinkedIn 3000 chars, YouTube title 100 chars, X tweet 280 chars, etc.).
- **Fire-and-forget posting with webhook status**: The `after()` block submits to Post for Me and exits. Post status resolution via webhooks (primary) + `cleanupStalePosts` (increased to 30min) as safety net.
- **Media URL preparation**: A thin `prepareMediaForPostForMe()` adapter generates long-lived signed URLs (1h+) for private Supabase content. CDN URLs (24h TTL) passed through unchanged.
- **Rollback via feature flag**: Keep old route files in `_deprecated-social/` behind `SOCIAL_PROVIDER` env var for 2-4 weeks.
- **Bulk disconnect on deploy**: One-time SQL migration sets all existing `social_connections.connected = false`.

## Open Questions

### Resolved During Planning

- **Managed vs BYOK?** Quickstart mode (managed app). No platform developer app registration needed. Users see "Post for Me" branding on OAuth — acceptable.
- **Instagram carousels?** Confirmed: Post for Me supports mixed carousels (photos + videos in same post) via `media` array in `POST /v1/social-posts`.
- **Pricing?** $10/mo for 1,000 posts. Unlimited social accounts. No per-account or per-platform fees.
- **Webhook vs polling?** Fire-and-forget in `after()`, webhooks as primary status mechanism. `cleanupStalePosts` (30min) as safety net.
- **Media URL handling?** `prepareMediaForPostForMe()` adapter for private content. CDN URLs passed through.
- **Rollback strategy?** Feature flag + `_deprecated-social/` directory for 2-4 weeks.
- **Existing connections?** Bulk SQL migration disconnects all rows on deploy.
- **Provider account ID storage?** Add nullable `postforme_account_id` column to `social_connections`.

### Deferred to Implementation

- **Facebook/Instagram page-level granularity**: Verify whether Post for Me returns page-level entries or account-level only. Test during Unit 1 spike with a multi-page Facebook account. Affects UnifiedPostModal page selector design.
- **X/Twitter thread splitting**: Not documented by Post for Me. Test during implementation. If unsupported, document as a known capability gap.
- **TikTok `is_aigc` flag**: Not documented. Test during implementation. Critical for compliance — contact Post for Me (postforme@daymoon.dev) if not supported.
- **Video upload size limits**: Not publicly documented. Post for Me says they "tailor media to each platform's requirements." Test with actual video uploads during Unit 1 spike.
- **Post for Me webhook event schema**: Webhooks advertised ("get notified when posts are published or errors occur") but exact event names and payload not publicly documented. Discover during Unit 1 spike.
- **`googleapis` dependency**: Verify not imported by `/src/app/api/rag/youtube/analyze/route.ts` before removing from `package.json`.
- **TypeScript SDK quality**: Post for Me claims a TypeScript SDK. Evaluate during Unit 1 whether to use it or stick with raw fetch wrapper. If SDK is mature, it replaces `postforme-client.ts`.

## High-Level Technical Design

> *This illustrates the intended approach and is directional guidance for review, not implementation specification. The implementing agent should treat it as context, not code to reproduce.*

```
Current flow (per platform):
  Settings → GET /api/{platform} → Platform OAuth → GET /api/{platform}/access-token → store token → update social_connections
  PublishModal → POST /api/{platform}/post-{type} → download media → upload to platform API → update content_output_posts

New flow (unified, managed app):
  Settings → POST /api/social/connect → Post for Me OAuth URL → Platform OAuth (Post for Me's app) → POST /api/social/callback → update social_connections
  PublishModal → POST /api/social/post → Post for Me POST /v1/social-posts → webhook → update content_output_posts
```

```mermaid
sequenceDiagram
    participant User
    participant Settings as Settings Page
    participant API as /api/social/*
    participant PFM as Post for Me API
    participant Platform as Social Platform
    participant DB as content_output_posts

    Note over User,DB: Account Connection (Quickstart — Post for Me's app)
    User->>Settings: Click "Connect YouTube"
    Settings->>API: POST /api/social/connect {platform: "youtube"}
    API->>PFM: Generate OAuth URL (Quickstart)
    PFM-->>API: {auth_url}
    API-->>Settings: redirect to auth_url
    User->>Platform: Authorize (sees "Post for Me" consent)
    Platform->>PFM: OAuth callback
    PFM->>API: Redirect to our callback
    API->>DB: Upsert social_connections (postforme_account_id)

    Note over User,DB: Posting
    User->>API: POST /api/social/post {outputId, platform}
    API->>API: verifyContentOutputOwnership()
    API->>DB: markPostUploading()
    API-->>User: 200 (accepted)
    Note over API: after() fire-and-forget
    API->>PFM: POST /v1/social-posts {media, text, accounts}
    PFM->>Platform: Upload + publish
    PFM-->>API: webhook: post published
    API->>DB: markPostCompleted()
```

## Implementation Units

- [ ] **Unit 0: Database migration and bulk disconnect**

  **Goal:** Add `postforme_account_id` column to `social_connections` and bulk-disconnect all existing connections so users reconnect via Post for Me.

  **Requirements:** R1, R4

  **Dependencies:** None

  **Files:**
  - Create: Supabase migration (add `postforme_account_id TEXT NULL` to `social_connections`)

  **Approach:**
  - Add nullable `postforme_account_id` column — stores Post for Me's social account identifier
  - Bulk update: `UPDATE social_connections SET connected = false, connected_at = null`
  - Keep current unique constraint `(publisher_id, platform)`. Widen later if Post for Me returns page-level granularity for Facebook/Instagram

  **Test scenarios:**
  - Migration runs cleanly on existing data
  - All existing connections show as disconnected in Settings
  - Column accepts NULL (backwards compatible)

  **Verification:**
  - `social_connections` table has `postforme_account_id` column
  - All rows have `connected = false` after migration

- [ ] **Unit 1: Post for Me API client, media preparation, and spike**

  **Goal:** Create a thin Post for Me API client (or evaluate their TypeScript SDK), a media URL preparation adapter, and run a spike to answer deferred questions.

  **Requirements:** R1, R4

  **Dependencies:** None

  **Files:**
  - Create: `src/lib/social/postforme-client.ts` (or use their SDK if mature)
  - Create: `src/lib/social/prepare-media.ts`

  **Approach:**
  - Evaluate Post for Me's TypeScript SDK. If mature and well-typed, use it directly instead of writing a custom client. If not, create a lightweight fetch wrapper (Bearer key auth, base URL, JSON handling, error mapping)
  - Add `POSTFORME_API_KEY` env var
  - **No BYOK setup needed**: Unlike Outstand, Quickstart mode doesn't require registering platform credentials. Just create a Quickstart project on Post for Me's dashboard and get an API key.
  - **Media preparation**: Create `prepareMediaForPostForMe(url: string)` adapter that generates long-lived signed URLs (1h expiry) for Supabase private storage, passes through CDN URLs and public URLs unchanged
  - **Spike during this unit** (results inform Units 2-5):
    - Test OAuth connection flow for all 6 platforms via Quickstart
    - Test `GET` social accounts with a multi-page Facebook account — determine page-level granularity
    - Test webhook registration and event schema
    - Test video upload with an actual AI-generated video — verify size limits and processing time
    - Test X/Twitter posting with long text — does it auto-split into threads?
    - Test TikTok posting — is `is_aigc` flag set?
    - Document all spike results

  **Patterns to follow:**
  - Follow `callOpenRouter()` in `src/lib/ai` for API client structure (if not using SDK)
  - Follow `getSignedImageUrl()` in `src/lib/social/image-utils.ts` for signed URL generation

  **Test scenarios:**
  - API client/SDK correctly authenticates with Bearer key
  - Error responses mapped to meaningful errors
  - `prepareMediaForPostForMe` generates valid signed URLs for private content
  - `prepareMediaForPostForMe` passes through public/CDN URLs unchanged

  **Verification:**
  - Post for Me API key configured and authenticated
  - Spike results documented: webhook schema, video limits, page granularity, thread support, `is_aigc` support

- [ ] **Unit 2: Unified OAuth connection routes**

  **Goal:** Replace 12 per-platform OAuth routes with unified routes using Post for Me's Quickstart OAuth.

  **Requirements:** R1, R4

  **Dependencies:** Unit 1

  **Files:**
  - Create: `src/app/api/social/connect/route.ts`
  - Create: `src/app/api/social/callback/route.ts`
  - Create: `src/app/api/social/disconnect/route.ts`
  - Modify: `src/components/settings/IntegrationsTab.tsx`
  - Modify: `src/components/settings/SocialConnectModal.tsx`

  **Approach:**
  - `POST /api/social/connect`: accepts `{platform}`, generates Post for Me OAuth URL (Quickstart — their app credentials), returns `auth_url` for client redirect. Set CSRF cookie for state validation.
  - Callback URL pattern: `https://app.postforme.dev/callback/<project_id>/<platform>/account` — Post for Me handles the platform OAuth and redirects back to our callback URL
  - `POST /api/social/callback`: receives callback params, upserts `social_connections` with `connected=true`, `platform_user_id`, `platform_username`, and `postforme_account_id`. Redirects to Settings with `?connected={platform}` query param.
  - `DELETE /api/social/disconnect`: looks up `postforme_account_id` from `social_connections`, calls Post for Me disconnect endpoint, marks `social_connections` as disconnected.
  - **Critical: Remove old callback handling in IntegrationsTab.** The existing `useEffect` watches for `?code=` in URL params and dispatches to a hardcoded `endpointMap` (`youtube: '/api/youtube/access-token'`, etc.). Must be fully removed and replaced with detection of `?connected={platform}`.
  - Simplify `SocialConnectModal` — remove per-platform handlers, use single flow
  - Remove `linkedin-callback/page.tsx` (no longer needed)

  **Patterns to follow:**
  - Preserve CSRF cookie pattern from existing OAuth routes
  - Preserve `social_connections` upsert pattern (`publisher_id, platform` unique key)

  **Test scenarios:**
  - Connect flow works for all 6 platforms via Quickstart OAuth
  - Callback correctly upserts `social_connections` with `postforme_account_id`
  - Disconnect removes Post for Me account and updates `social_connections`
  - CSRF validation rejects tampered state
  - Missing/invalid platform parameter returns 400

  **Verification:**
  - User can connect and disconnect all 6 platforms from Settings
  - `social_connections` table reflects accurate connection state
  - Users see "Post for Me" branding on OAuth consent (expected)

- [ ] **Unit 3: Unified posting route**

  **Goal:** Replace 19 platform-specific posting routes with one unified route that delegates to Post for Me.

  **Requirements:** R1, R3, R5

  **Dependencies:** Unit 1, Unit 2

  **Files:**
  - Create: `src/app/api/social/post/route.ts`
  - Modify: `src/lib/social/post-helpers.ts` (remove platform-specific `disconnectOnAuthError` patterns, add Post for Me error mapping)

  **Approach:**
  - Accept `{contentOutputId, platform, postType, payload}` where payload contains platform-specific options
  - Call `verifyContentOutputOwnership()` — preserve IDOR protection
  - Call `isPostAlreadyInProgress()` — preserve duplicate guard
  - Call `markPostUploading()` — preserve status lifecycle
  - Use `after()` for **fire-and-forget** background work:
    - Resolve media URLs from `content_outputs` record
    - Call `prepareMediaForPostForMe()` to normalize URLs
    - Call Post for Me's `POST /v1/social-posts` with prepared media, text, and `postforme_account_id`
    - Store Post for Me's returned post ID in `content_output_posts.payload` for webhook mapping
    - On immediate rejection: `handlePostFailure()` with sanitized error
    - On successful submission: exit `after()` — status updates come via webhook (Unit 4)
  - Set `maxDuration=120` (only needs time to submit, not wait for platform processing)
  - Map Post for Me error responses to `disconnectOnAuthError()` for auto-disconnect on token expiry
  - Use `platform_configurations` in Post for Me API for per-platform options (e.g., YouTube privacy, LinkedIn visibility)

  **Patterns to follow:**
  - Follow existing `post-video/route.ts` patterns for `after()` usage and error handling
  - Use `sanitizeErrorForUser()` for all client-facing errors
  - Use `notifyPublisher()` for success/failure notifications

  **Test scenarios:**
  - Video post to YouTube succeeds, updates `content_output_posts` to `completed`
  - Image carousel to Instagram succeeds
  - Text post to LinkedIn succeeds
  - Ownership verification rejects unauthorized user (404)
  - Duplicate post returns 409
  - Post for Me API error triggers `markPostFailed()` with sanitized message
  - Auth error triggers auto-disconnect of `social_connections`

  **Verification:**
  - All 6 platforms accept posts through the unified route
  - `content_output_posts` status lifecycle matches existing behavior
  - Notifications fire on success and failure

- [ ] **Unit 4: Webhook receiver for post status updates (primary status mechanism)**

  **Goal:** Receive Post for Me webhook events for post completion/failure. This is the **primary** status resolution — `after()` only submits and exits.

  **Requirements:** R5

  **Dependencies:** Unit 1 (spike results on webhook schema), Unit 3

  **Files:**
  - Create: `src/app/api/social/webhook/route.ts`
  - Modify: `src/lib/social/cleanup-stale-posts.ts` (increase timeout from 15min to 30min)

  **Approach:**
  - Receive Post for Me webhook POST with post status events
  - Validate webhook signature/secret (`POSTFORME_WEBHOOK_SECRET` env var)
  - Map Post for Me post ID back to our `content_output_posts` row via `payload.postforme_post_id`
  - On published: call `markPostCompleted()` with platform URL and `external_id`
  - On failed: call `handlePostFailure()`, trigger `disconnectOnAuthError()` if token expiry
  - Increase `cleanupStalePosts` timeout from 15min to 30min
  - **Fallback**: If Unit 1 spike reveals webhooks unusable, add short polling in `after()` (poll every 10s, bail at 90s)

  **Patterns to follow:**
  - Follow n8n webhook pattern in `/api/webhook/n8n-images`
  - Follow AI Video idempotency pattern: CAS transition `uploading → completed`

  **Test scenarios:**
  - Valid webhook updates post to `completed` with external URL
  - Failed webhook updates post to `failed` with error message
  - Invalid signature rejected with 401
  - Duplicate webhook is idempotent (no-op)
  - Post stuck at `uploading` for 30+ min gets cleaned up

  **Verification:**
  - Post status updates flow from webhook to `content_output_posts` within seconds
  - `cleanupStalePosts` timeout is 30 minutes

- [ ] **Unit 5: Unified post modal and PublishModal adaptation**

  **Goal:** Replace 6 platform-specific post modals with one `UnifiedPostModal`.

  **Requirements:** R3, R6

  **Dependencies:** Unit 3

  **Files:**
  - Create: `src/components/library/UnifiedPostModal.tsx`
  - Modify: `src/components/library/PublishModal.tsx`
  - Modify: `src/lib/social/posting-registry.ts` (simplify entries)

  **Approach:**
  - `UnifiedPostModal` renders platform-appropriate fields:
    - YouTube: title (100 chars), description (5000 chars), privacy
    - TikTok: caption
    - Facebook: message, page selector (if page-level granularity confirmed in spike)
    - Instagram: caption, account selector (if page-level confirmed)
    - LinkedIn: commentary (3000 chars), visibility
    - X: tweet text (280 chars, or 4000 for threads if supported)
  - **Client-side validation limits**: Consolidate from removed modals into `PLATFORM_LIMITS` constant
  - POST to `/api/social/post` with unified payload including `postforme_account_id`
  - Preserve polling logic from `content-output-posts.ts`
  - Text extraction via `extractBestText()` unchanged
  - `posting-registry.ts` format-to-platform mapping preserved

  **Patterns to follow:**
  - Preserve idle → posting → completed/failed state machine
  - Preserve `PlatformButton` grid layout
  - Use `getPostablePlatforms()` unchanged

  **Test scenarios:**
  - Each platform renders correct fields
  - Submit posts and polls for completion
  - Success state shows external link
  - Failed state shows error
  - Disconnected platforms show connect prompt

  **Verification:**
  - All 6 platforms postable from `PublishModal` with correct UX
  - No regression in capability detection or text extraction

- [ ] **Unit 6: Feature-flag old integrations and clean up**

  **Goal:** Move old code behind a feature flag for rollback, remove unused helpers and ALL platform env vars.

  **Requirements:** R1, R2

  **Dependencies:** Units 0-5 verified working

  **Files:**
  - Move to `src/app/api/_deprecated-social/`: all 33 route files
  - Delete: `src/app/dashboard/settings/linkedin-callback/page.tsx`
  - Delete: `src/lib/social/oauth-tokens-storage.ts`
  - Delete: `src/lib/social/image-utils.ts` (verify no other imports)
  - Delete: `src/lib/social/linkedin-commentary-limit.ts`
  - Delete: 6 platform-specific post modals
  - Modify: `src/lib/social/post-helpers.ts` (remove platform-specific constants and patterns)

  **Approach:**
  - Move (not delete) 33 route files to `src/app/api/_deprecated-social/`. Next.js ignores `_` prefixed directories.
  - Add `SOCIAL_PROVIDER` env var (default: `postforme`). Kill switch to route back to old endpoints.
  - **Remove ALL 20+ platform env vars** from `.env.local` AND Vercel — Quickstart mode means we don't need any platform credentials at all. This is a major simplification vs BYOK.
  - Verify `googleapis` not used by RAG routes before removing from `package.json`
  - Deprecate `oauth_tokens` Supabase Storage bucket
  - Update `docs/SOCIAL-POSTING.md` to reflect new architecture
  - Add in-app banner notifying users to reconnect social accounts

  **Test scenarios:**
  - Build succeeds with no imports referencing deleted files
  - No TypeScript errors from removed modules
  - Grep for old route paths confirms no remaining references

  **Verification:**
  - `npm run build` passes clean
  - ~6,800 lines moved to `_deprecated-social/`, ~400 lines added
  - Only `POSTFORME_API_KEY`, `POSTFORME_WEBHOOK_SECRET`, and `SOCIAL_PROVIDER` needed
  - All 20+ platform env vars removed from active code

- [ ] **Unit 7: Final cleanup (2-4 weeks post-migration)**

  **Goal:** Remove deprecated code after confirming stable Post for Me operation.

  **Requirements:** R1

  **Dependencies:** Unit 6 deployed and stable for 2-4 weeks

  **Files:**
  - Delete: `src/app/api/_deprecated-social/`
  - Delete: `SOCIAL_PROVIDER` env var and routing logic
  - Remove: `googleapis` from `package.json` (if confirmed unused)
  - Remove: Platform env vars from Vercel (if any remain)

  **Verification:**
  - `npm run build` passes clean
  - No deprecated references remain

## System-Wide Impact

- **Interaction graph:** `PublishModal` → unified route → Post for Me API. Settings `IntegrationsTab` → unified connect/disconnect → Post for Me OAuth. Webhook route → `content_output_posts`. Agent `publish_content` tool and `/api/content-feed/[id]/publish` are pre-existing dead paths — not affected but documented as follow-up.
- **Error propagation:** Post for Me errors mapped to existing `handlePostFailure()` flow. Auth errors trigger `social_connections` disconnect. Client sees same sanitized messages.
- **State lifecycle risks:** Webhook failure leaves posts at `uploading`. Mitigated by `cleanupStalePosts()` (30min). CAS transition prevents races.
- **API surface parity:** `posting-registry.ts` and `post-capabilities.ts` unchanged. Potential regressions: X thread splitting, Facebook/IG page targeting (spike-dependent).
- **npm dependencies:** `googleapis` only used by YouTube routes. Verify RAG route before removing.
- **Env var reduction:** From 20+ platform vars to 3 (`POSTFORME_API_KEY`, `POSTFORME_WEBHOOK_SECRET`, `SOCIAL_PROVIDER`). Biggest operational simplification in the migration.
- **Integration coverage:** 6 platforms × ~3 content types = ~18 test cases. Plus: reconnection flow (6 platforms), disconnect flow, webhook delivery.

## Risks & Dependencies

- **Post for Me stability**: Smaller/newer company (open source, AGPL-3.0). Mitigated by: open-source codebase inspectable, thin client wrapper makes switching providers localized, `_deprecated-social/` enables fast rollback.
- **Quickstart branding**: Users see "Post for Me" on OAuth consent. Accepted trade-off. Can upgrade to White Label later (but that requires platform app registration).
- **Undocumented capabilities**: X threads and TikTok `is_aigc` not confirmed. Mitigated by: Unit 1 spike and direct contact with Post for Me team (postforme@daymoon.dev or Discord).
- **User reconnection required**: Mitigated by: bulk disconnect SQL in Unit 0, in-app banner, simple reconnection flow.
- **Webhook reliability**: Schema not publicly documented. Mitigated by: Unit 1 spike, `cleanupStalePosts` (30min) safety net, polling fallback.
- **Video upload limits**: Not documented. Mitigated by: spike testing with real videos.
- **Media URL accessibility**: Post for Me needs to fetch media from URLs. Mitigated by: `prepareMediaForPostForMe()` generates 1h signed URLs for private content.
- **Facebook/IG multi-page regression**: Mitigated by: Unit 1 spike before building UnifiedPostModal.
- **One-way door for tokens**: Old tokens stale after reconnection. Mitigated by: feature flag rollback allows native reconnection if needed.

## Documentation / Operational Notes

- Update `docs/SOCIAL-POSTING.md` to reflect Post for Me architecture
- Update `CLAUDE.md` social posting gotchas (remove LinkedIn PKCE gotcha, remove all platform-specific OAuth notes, add Post for Me notes)
- Remove ALL 20+ platform-specific env vars from Vercel
- Add `POSTFORME_API_KEY` and `POSTFORME_WEBHOOK_SECRET` to Vercel
- Communicate to users: "Please reconnect your social accounts in Settings" via in-app banner
- Monitor Post for Me API for first week (error rates, latency)
- Contact Post for Me team about TikTok `is_aigc` support before or during spike

## Sources & References

- **Origin document:** [docs/brainstorms/2026-04-16-social-posting-api-migration-requirements.md](docs/brainstorms/2026-04-16-social-posting-api-migration-requirements.md)
- Related code: `src/lib/social/`, `src/app/api/{youtube,tiktok,facebook,instagram,linkedin,x}/`, `src/components/library/PublishModal.tsx`, `src/components/settings/IntegrationsTab.tsx`
- Institutional learnings: `docs/solutions/security-issues/social-media-posting-idor-cross-platform-hardening.md`, `docs/solutions/code-review/social-posting-pr117-code-review-fixes.md`, `docs/solutions/architecture-decisions/tiktok-direct-posting-vercel-after-pattern.md`
- External docs: [Post for Me](https://www.postforme.dev/), [Post for Me Developers](https://www.postforme.dev/developers), [Post for Me GitHub](https://github.com/DayMoonDevelopment/post-for-me)
