# Social Posting (Library Publish Modal)

Social publishing is **Library-only** (the `/dashboard/library` "Publish" quick action). The wizard no longer owns posting state/UI.

## Architecture Overview

As of 2026-04-16, social posting uses a **hybrid architecture**:

- **5 platforms via Post for Me** (Quickstart mode): YouTube, TikTok, Facebook, Instagram, X — uses their managed OAuth apps, so we don't need our own developer apps or platform approvals for these.
- **LinkedIn via direct integration** (fallback): Post for Me's LinkedIn OAuth is currently broken, so LinkedIn uses our own OAuth app credentials directly.

Post for Me ([postforme.dev](https://www.postforme.dev)) is a unified social posting API. In Quickstart mode, they provide pre-approved developer apps on each platform. Users see "Post for Me" on OAuth consent screens — a notice in the `SocialConnectModal` explains this.

### Unified API Routes

All platforms route through unified endpoints that dispatch to Post for Me or the direct LinkedIn integration:

| Route | Method | Purpose |
|-------|--------|---------|
| `/api/social/connect` | POST | Generate OAuth URL (Post for Me or LinkedIn direct) |
| `/api/social/callback` | GET | Handle Post for Me OAuth redirect, sync to `social_connections` |
| `/api/social/disconnect` | DELETE | Disconnect account (Post for Me or LinkedIn direct) |
| `/api/social/post` | POST | Submit post (Post for Me or LinkedIn direct) |
| `/api/social/webhook` | POST | Receive Post for Me webhook events for post status |

### LinkedIn Fallback

The unified routes detect `platform === 'linkedin'` and proxy to the direct integration routes at `/api/linkedin/*`. This includes forwarding auth cookies and Set-Cookie headers (CSRF state). When Post for Me fixes their LinkedIn OAuth, remove the `if (platform === 'linkedin')` blocks in the connect, disconnect, and post routes.

- **LinkedIn OAuth — no PKCE with client_secret** (extracted from CLAUDE.md, Jul 2026): LinkedIn rejects `client_secret` + `code_verifier` together with a misleading auth error. Stay confidential-client only — do NOT re-add PKCE "for defense-in-depth."

LinkedIn direct routes still live at:
- `GET /api/linkedin` — OAuth init
- `POST /api/linkedin/access-token` — token exchange
- `DELETE /api/linkedin/disconnect` — disconnect
- `POST /api/linkedin/post-text` — text post
- `POST /api/linkedin/post-image` — single image post
- `POST /api/linkedin/post-multi-image` — multi-image post
- `/dashboard/settings/linkedin-callback` — OAuth redirect page

### Deprecated Routes

Old direct integration routes for YouTube, TikTok, Facebook, Instagram, and X are preserved in `src/app/api/_deprecated-social/` for rollback safety. Next.js ignores `_` prefixed directories for routing. Remove after 2-4 weeks of stable Post for Me operation.

## Data Model

### Connection state: `social_connections`

- One row per `{ publisher_id, platform }`
- Used by Settings → Integrations to show connected/disconnected
- `postforme_account_id` (nullable) — Post for Me's social account identifier, used for disconnect API calls and webhook mapping. NULL for LinkedIn (direct integration).
- OAuth token payloads for LinkedIn are stored in Supabase Storage (see "Token storage" below). For Post for Me platforms, tokens are managed by Post for Me.

### Posting state: `content_output_posts`

Source of truth for whether an output has been posted and the result URL/error.

Key fields:

- `content_output_id` — FK to `content_outputs.id` (the specific generated output/version)
- `platform` — e.g. `youtube`, `tiktok`, `facebook`, `x`, `instagram`, `linkedin`
- `status` — `queued` | `uploading` | `completed` | `failed`
- `external_id` — platform-specific post/video id (e.g. YouTube video id, X tweet id, or Post for Me post id)
- `url` — permalink if available
- `error_message` — human-safe error string for UI
- `payload` — JSON metadata (caption, target ids, visibility, Post for Me post id, etc.)

Constraints:

- `UNIQUE (content_output_id, platform)` — v1 supports **one post per output per platform**. Retrying overwrites the same row.

Migration reference:

- `supabase/migrations/20260312_create_content_output_posts.sql`
- `supabase/migrations/20260312_drop_content_outputs_social_columns.sql`
- `supabase/migrations/20260416_postforme_migration_prep.sql` — adds `postforme_account_id`, bulk disconnects existing connections

## Token Storage (Supabase Storage)

**LinkedIn only** — tokens stored in the **`oauth_tokens`** bucket (server-side). The bucket is private; only the service role can read/write.

Path pattern: `oauth_tokens/{publisherId}/linkedin/token.json`

Code uses `OAUTH_TOKENS_BUCKET` from `@/lib/social/oauth-tokens-storage`.

**All other platforms** — tokens are managed by Post for Me. We don't store or handle OAuth tokens for YouTube, TikTok, Facebook, Instagram, or X.

## Posting Lifecycle

### Post for Me platforms (YouTube, TikTok, Facebook, Instagram, X)

1. Authenticate user session.
2. Look up `content_outputs` by `content_output_id` and verify ownership via `runs.publisher_id`.
3. Look up `postforme_account_id` from `social_connections`.
4. Immediately upsert `content_output_posts` `{ status: 'uploading' }`.
5. **Fire-and-forget** via `after()`:
   - Prepare media URLs (`prepareMediaForPostForMe()` — generates signed URLs for private Supabase content).
   - Submit to Post for Me's `POST /v1/social-posts` with media, caption, and platform configurations.
   - On immediate rejection: mark as failed.
   - On successful submission: exit `after()` — status updates come via webhook.
6. **Webhook** (`/api/social/webhook`) receives `social.post.result.created` or `social.post.updated` events and updates `content_output_posts` to `completed` or `failed`.
7. **Safety net**: `cleanupStalePosts()` marks posts stuck at `uploading` for >30 minutes as failed.

### LinkedIn (direct integration)

1. Authenticate user session.
2. Verify ownership.
3. Upsert `content_output_posts` `{ status: 'uploading' }`.
4. Upload in `after()` directly to LinkedIn's API using stored OAuth token.
5. Update `content_output_posts` to `completed` or `failed`.
6. On auth errors, set `social_connections.connected = false`.

### Frontend polling

- `PublishModal` reads `content_output_posts` by `content_output_id` and maps by platform.
- Buttons show `Posted` when `status === 'completed'` and optionally link to `url`.
- Polling interval: 5 seconds.

Client helper: `src/lib/social/content-output-posts.ts`

## Platform Configurations (Post for Me)

Post for Me supports per-platform configurations via `platform_configurations` in the create post request:

| Platform | Available fields |
|----------|-----------------|
| YouTube | `title`, `privacy_status` (public/private/unlisted), `made_for_kids` |
| TikTok | `title`, `privacy_status`, `is_ai_generated` (always true for our content), `allow_comment`, `allow_duet`, `allow_stitch` |
| Facebook | `placement` (reels/stories/timeline) |
| Instagram | `placement` (reels/stories/timeline), `collaborators` |
| X | `reply_settings`, `poll` |
| LinkedIn | caption only (base config) |

**Known limitation**: X/Twitter thread splitting is NOT supported by Post for Me. Long text posts to X are truncated to 280 characters.

## Content Capabilities

Availability is **content-based**: which platforms a given output can be posted to is derived from the `content_output` row, not from the run's format.

- **Capabilities** are computed in `src/lib/social/post-capabilities.ts`: `getCapabilities(details)` returns `{ hasVideo, hasText, hasImage, hasCarousel }`.
- **Which platforms support which content kinds** is defined by `PLATFORM_CONTENT_MATRIX` in the same file.
- **PublishModal** uses `getPostablePlatforms()` from `src/lib/social/posting-registry.ts` to enable/disable each platform button.

## Platform Support Matrix

| Platform | Content types | Provider | Cost |
|----------|--------------|----------|------|
| YouTube | Video | Post for Me | Free (Post for Me $10/mo covers all) |
| TikTok | Video | Post for Me | Free |
| Facebook | Video, photo, multi-photo | Post for Me | Free |
| Instagram | Reels, single image, carousel | Post for Me | Free |
| X (Twitter) | Video, text, image | Post for Me | Free |
| LinkedIn | Text, single image, multi-image | Direct integration | Free |

**Post for Me pricing**: $10/mo for 1,000 posts. Unlimited social accounts. No per-platform fees.

## Environment Variables

| Variable | Purpose |
|----------|---------|
| `POSTFORME_API_KEY` | Post for Me API authentication (Bearer token) |
| `POSTFORME_WEBHOOK_SECRET` | Webhook signature validation (optional) |
| `LINKEDIN_CLIENT_ID` | LinkedIn OAuth app (direct integration) |
| `LINKEDIN_CLIENT_SECRET` | LinkedIn OAuth app (direct integration) |
| `LINKEDIN_REDIRECT_URI` | LinkedIn OAuth redirect (points to `/dashboard/settings/linkedin-callback`) |

All other platform env vars (YouTube, TikTok, Facebook, Instagram, X) are no longer needed — Post for Me's Quickstart mode provides its own app credentials.

## Key Files

### Post for Me integration
- `src/lib/social/postforme-client.ts` — API client (auth URLs, posting, webhooks)
- `src/lib/social/prepare-media.ts` — Media URL adapter (signed URLs for private content)
- `src/app/api/social/connect/route.ts` — Unified connect (dispatches to Post for Me or LinkedIn)
- `src/app/api/social/callback/route.ts` — Post for Me OAuth callback handler
- `src/app/api/social/disconnect/route.ts` — Unified disconnect
- `src/app/api/social/post/route.ts` — Unified posting (fire-and-forget)
- `src/app/api/social/webhook/route.ts` — Webhook receiver

### Shared helpers (platform-agnostic)
- `src/lib/social/post-helpers.ts` — Status lifecycle, notifications, error handling
- `src/lib/social/post-capabilities.ts` — Content capability detection
- `src/lib/social/posting-registry.ts` — Format-to-platform mapping
- `src/lib/social/cleanup-stale-posts.ts` — Stale post cleanup (30min timeout)
- `src/lib/social/verify-ownership.ts` — IDOR guard

### UI
- `src/components/library/PublishModal.tsx` — Main publish interface
- `src/components/library/UnifiedPostModal.tsx` — Single modal for all platforms
- `src/components/settings/IntegrationsTab.tsx` — Connect/disconnect UI
- `src/components/settings/SocialConnectModal.tsx` — OAuth connect modal with third-party notice

### LinkedIn direct integration
- `src/app/api/linkedin/` — OAuth + posting routes
- `src/app/dashboard/settings/linkedin-callback/page.tsx` — OAuth redirect page
- `src/lib/social/oauth-tokens-storage.ts` — Token bucket management

### Deprecated (rollback safety)
- `src/app/api/_deprecated-social/` — Old direct integration routes for YouTube, TikTok, Facebook, Instagram, X. Remove after stable Post for Me operation.

## Post for Me Dashboard Setup

1. Create a **Quickstart** project at [postforme.dev](https://www.postforme.dev)
2. Set the **Project Redirect URL** to your callback endpoint:
   - Dev: `http://localhost:3000/api/social/callback`
   - Production: `https://your-domain.com/api/social/callback`
3. Copy the API key to `POSTFORME_API_KEY` env var
4. (Optional) Register a webhook at `POST /v1/webhooks` pointing to `/api/social/webhook` with events: `social.post.result.created`, `social.post.updated`, `social.account.updated`
