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

We store OAuth tokens in Storage (server-side) and store **connection state** in `social_connections`.

Typical path pattern:
- `videos/{publisherId}/{platform}/token.json`

This keeps tokens out of the DB while still allowing the UI to show connected status from `social_connections`.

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

Client helper:
- `src/lib/social/content-output-posts.ts`

## Platform Support Matrix (current)

Video outputs (requires `content_outputs.video_status === 'completed'` and `video_url` present):
- YouTube: video upload
- TikTok: video upload
- Facebook: video upload
- X: video tweet (tweet id + `https://x.com/i/status/{id}`)
- Instagram: Reels publish (stores permalink when available)

Text outputs (requires “best text” non-empty):
- LinkedIn: **text-only** posting (v1)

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
2. Add a `post-*` route that writes to `content_output_posts`.
3. Extend `PublishModal` with:
   - connected gating
   - output gating (video-ready vs text-ready)
   - “Posted” state via `content_output_posts`
4. Prefer `UNIQUE (content_output_id, platform)` until multi-target posting is required; then add a `target_key` and change uniqueness to `(content_output_id, platform, target_key)`.

