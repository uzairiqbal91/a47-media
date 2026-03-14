# Social Posting (Library Publish Modal)

Social publishing is **Library-only** (the `/dashboard/library` “Publish” quick action). The wizard no longer owns posting state/UI.

## Data Model

### Connection state: `social_connections`

- One row per `{ publisher_id, platform }`
- Used by Settings → Integrations to show connected/disconnected
- OAuth token payloads are stored in Supabase Storage (see “Token storage” below)

### Posting state: `content_output_posts`

Source of truth for whether an output has been posted and the result URL/error.

Key fields:

- `content_output_id` — FK to `content_outputs.id` (the specific generated output/version)
- `platform` — e.g. `youtube`, `tiktok`, `facebook`, `x`, `instagram`, `linkedin`
- `status` — `queued` | `uploading` | `completed` | `failed`
- `external_id` — platform-specific post/video id (e.g. YouTube video id, X tweet id)
- `url` — permalink if available
- `error_message` — human-safe error string for UI
- `payload` — JSON metadata (caption, target ids, visibility, etc.)

Constraints:

- `UNIQUE (content_output_id, platform)` — v1 supports **one post per output per platform**. Retrying overwrites the same row.

Migration reference:

- `supabase/migrations/20260312_create_content_output_posts.sql`
- `supabase/migrations/20260312_drop_content_outputs_social_columns.sql`

## Token Storage (Supabase Storage)

We store OAuth tokens in the **`oauth_tokens`** bucket (server-side) and store **connection state** in `social_connections`. The bucket is private; only the service role can read/write.

Path pattern:

- `oauth_tokens/{publisherId}/{platform}/token.json`

Code uses `OAUTH_TOKENS_BUCKET` from `@/lib/social/oauth-tokens-storage`. This keeps tokens out of the DB and separate from the `videos` bucket (media).

## Posting Lifecycle (API + `after()`)

All post routes follow the same shape:

1. Authenticate user session (`supabase.auth.getUser()`).
2. Look up `content_outputs` by `content_output_id` and verify ownership via `runs.publisher_id`.
3. Immediately `upsert` `content_output_posts` `{ status: 'uploading', payload: ... }`.
4. Start the long upload in `after(async () => ...)` so the HTTP request can return quickly.
5. Background job updates `content_output_posts`:
  - Success → `{ status: 'completed', external_id, url, error_message: null }`
  - Failure → `{ status: 'failed', error_message }`
6. On auth-related failures, also set `social_connections.connected = false` (forces user to reconnect).

Frontend polling:

- Library `PublishModal` reads `content_output_posts` by `content_output_id` and maps by `platform`.
- Buttons show `Posted` when `status === 'completed'` and can optionally link to `url`.
- **Success UI**: When a post modal (YouTube, TikTok, Facebook, X, Instagram, LinkedIn) detects completion via polling, it calls `onPosted()`. In `PublishModal`, `onPosted` must call `refresh({ background: true })` so the parent refreshes post state **without** setting `isLoading(true)`. Otherwise the main content (and the open modal) would unmount and the user would see the form again instead of the success screen.

Client helper:

- `src/lib/social/content-output-posts.ts`

## Content capabilities

Availability is **content-based**: which platforms a given output can be posted to is derived from the `content_output` row, not from the run’s format.

- **Capabilities** are computed in `src/lib/social/post-capabilities.ts`: `getCapabilities(details)` returns `{ hasVideo, hasText, hasImage, hasCarousel }` from the output’s fields (e.g. `video_status` + `video_url`, extractable text from `content` or `carousel_copy`, `infographic_image`, `generated_image_urls`).
- **Which platforms support which content kinds** is defined by `PLATFORM_CONTENT_MATRIX` in the same file.
- **PublishModal** uses `getCapabilities(details)` and `getPostablePlatforms(caps)` to enable/disable each platform button; it does not use run format for gating.

## Platform Support Matrix (current)

Availability is determined by the content_output’s capabilities (see above). Implemented posting:

- **Video** (when output has completed video): YouTube, TikTok, Facebook, X, Instagram — video upload / Reels / tweet with media.
- **Text** (when output has extractable text): LinkedIn — text-only post (v1); X supports text-only tweets (matrix includes `x` for text; video posting is the current implementation).

## Platform API costs

We use six external platform APIs. Only **X (Twitter)** incurs direct API cost; the others are free at the API level with rate limits.

| Platform   | Direct API cost? | Notes |
|-----------|------------------|--------|
| **X (Twitter)** | **Yes** | Free tier ~500 posts/month, ~50–100 reads; then Basic ~$200/mo or pay-per-use (~$0.01/post, ~$0.005/read). |
| **YouTube**     | No | Free quota (10k units/day); more quota via compliance audit, not standard paid. |
| **Facebook**   | No | Graph API free; rate limits only (e.g. 200 calls/hour). |
| **Instagram**  | No | Same as Facebook (Meta Graph API); app review required. |
| **TikTok**     | No | Official API free with rate limits (~600 req/min); higher limits via support. |
| **LinkedIn**   | No | Posting (UGC/Posts API) free within limits (e.g. 150 req/member/day). Paid tiers apply to profile/data APIs, not posting. |

**Bottom line:** Budget for X API (Basic or pay-per-use) if posting to X at scale. YouTube, Facebook, Instagram, TikTok, and LinkedIn posting do not charge per request; stay within each platform’s rate limits and app-review requirements.

## Key UI Entry Points

- Library page: `src/app/dashboard/library/page.tsx`
- Publish modal: `src/components/library/PublishModal.tsx`

## Key API Routes

OAuth connect + callbacks:

- `GET /api/youtube`, `POST /api/youtube/access-token`
- `GET /api/tiktok`, `POST /api/tiktok/access-token`
- `GET /api/facebook`, `POST /api/facebook/access-token`
- `GET /api/x`, `POST /api/x/access-token` (PKCE S256)
- `GET /api/instagram`, `POST /api/instagram/access-token`
- `GET /api/linkedin`, `POST /api/linkedin/access-token`

Posting:

- `POST /api/youtube/post-video`
- `POST /api/tiktok/post-video`
- `POST /api/facebook/post-video`
- `POST /api/x/post-video`
- `POST /api/instagram/post-video`
- `POST /api/linkedin/post-text`

Auxiliary:

- `GET /api/instagram/accounts` (IG account picker for Reels)

## Adding a New Platform (checklist)

1. Add `social_connections` platform support (connect + callback + disconnect).
2. Add a `post-`* route that writes to `content_output_posts`.
3. Extend `PublishModal` with:
  - connected gating
  - output gating via `getCapabilities` / `getPostablePlatforms` (add the new platform to `PLATFORM_CONTENT_MATRIX` in `src/lib/social/post-capabilities.ts` for the appropriate content kind)
  - “Posted” state via `content_output_posts`
4. Prefer `UNIQUE (content_output_id, platform)` until multi-target posting is required; then add a `target_key` and change uniqueness to `(content_output_id, platform, target_key)`.

