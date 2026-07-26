# Social Posting (Library and Workspace Publish Modals)

Social publishing is available from the self-serve Library and the workspace content feed.

## Architecture Overview

As of ENG-89, social posting uses one provider-backed architecture:

- **6 platforms via Post for Me** (Quickstart mode): YouTube, TikTok, Facebook, Instagram, LinkedIn, and X.
- Mission Control connections are scoped to `client_workspace_id`; an operator's self-serve connections keep a NULL workspace for backward compatibility.

Post for Me ([postforme.dev](https://www.postforme.dev)) is a unified social posting API. In Quickstart mode, they provide pre-approved developer apps on each platform. Users see "Post for Me" on OAuth consent screens — a notice in the `SocialConnectModal` explains this.

### Unified API Routes

All platforms route through unified Post for Me endpoints:

| Route | Method | Purpose |
|-------|--------|---------|
| `/api/social/connect` | POST | Generate a Post for Me OAuth URL, optionally workspace-scoped |
| `/api/social/callback` | GET | Handle Post for Me OAuth redirect, sync to `social_connections` |
| `/api/social/disconnect` | DELETE | Disconnect a self-serve Post for Me account |
| `/api/w/[workspaceId]/connectors/social` | GET/DELETE | Read or disconnect a workspace social binding |
| `/api/social/post` | POST | Submit a format-validated post through Post for Me |
| `/api/social/webhook` | POST | Receive Post for Me webhook events for post status |

LinkedIn Quickstart connections pass
`platform_data.linkedin.connection_type = organization`, as required by Post for Me.
The older direct LinkedIn and X routes remain for rollback/legacy surfaces, but the
unified and workspace connector flows no longer dispatch to them.

### Deprecated Routes

Old direct integration routes for YouTube, TikTok, Facebook, Instagram, and X are preserved in `src/app/api/_deprecated-social/` for rollback safety. Next.js ignores `_` prefixed directories for routing. Remove after 2-4 weeks of stable Post for Me operation.

## Data Model

### Connection state: `social_connections`

- One row per `{ publisher_id, client_workspace_id, platform }` (`NULLS NOT DISTINCT`)
- Used by Settings → Integrations to show connected/disconnected
- `postforme_account_id` — Post for Me's social account identifier, used for publishing, disconnect calls, and webhook mapping.
- OAuth tokens for all six unified destinations are managed by Post for Me and are never exposed to the browser or stored in this database.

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

The unified six-platform flow stores no provider OAuth tokens. Post for Me manages
them; A47 stores only the provider account identifier and public display metadata.

## Posting Lifecycle

### Post for Me platforms (all six)

1. Authenticate user session.
2. For workspace publishing, authorize the actor and verify the output belongs to that exact workspace.
3. Derive the valid destinations from the run format/spec and actual generated output; reject invalid combinations again on the server.
4. Look up `postforme_account_id` from the same workspace's `social_connections` row.
5. Immediately upsert `content_output_posts` `{ status: 'uploading' }`.
6. **Fire-and-forget** via `after()`:
   - Prepare media URLs (`prepareMediaForPostForMe()` — generates signed URLs for private Supabase content).
   - Submit to Post for Me's `POST /v1/social-posts` with media, caption, and platform configurations.
   - On immediate rejection: mark as failed.
   - On successful submission: exit `after()` — status updates come via webhook.
7. **Webhook** (`/api/social/webhook`) receives `social.post.result.created` or `social.post.updated` events and updates `content_output_posts` to `completed` or `failed`.
8. **Safety net**: `cleanupStalePosts()` marks posts stuck at `uploading` for >30 minutes as failed.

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

**Known limitation**: X thread splitting is not supported by Post for Me. The composer therefore enforces a 280-character single-post limit.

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
| LinkedIn | Text, single image, multi-image | Post for Me | Included |

**Post for Me pricing**: $10/mo for 1,000 posts. Unlimited social accounts. No per-platform fees.

## Environment Variables

| Variable | Purpose |
|----------|---------|
| `POSTFORME_API_KEY` | Post for Me API authentication (Bearer token) |
| `POSTFORME_WEBHOOK_SECRET` | Webhook signature validation (required; endpoint fails closed without it) |

All other platform env vars (YouTube, TikTok, Facebook, Instagram, X) are no longer needed — Post for Me's Quickstart mode provides its own app credentials.

## Key Files

### Post for Me integration
- `src/lib/social/postforme-client.ts` — API client (auth URLs, posting, webhooks)
- `src/lib/social/prepare-media.ts` — Media URL adapter (signed URLs for private content)
- `src/app/api/social/connect/route.ts` — Unified Post for Me connection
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

### Deprecated (rollback safety)
- `src/app/api/_deprecated-social/` — Old direct integration routes for YouTube, TikTok, Facebook, Instagram, X. Remove after stable Post for Me operation.

## Post for Me Dashboard Setup

1. Create a **Quickstart** project at [postforme.dev](https://www.postforme.dev)
2. Set the **Project Redirect URL** to your callback endpoint:
   - Dev: `http://localhost:3000/api/social/callback`
   - Production: `https://your-domain.com/api/social/callback`
3. Copy the API key to `POSTFORME_API_KEY` env var
4. Register a webhook at `POST /v1/webhooks` pointing to `/api/social/webhook` with events: `social.post.result.created`, `social.post.updated`, `social.account.updated`
