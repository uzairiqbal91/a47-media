---
title: "feat: TikTok Direct Posting Integration"
type: feat
status: completed
date: 2026-02-26
origin: docs/brainstorms/2026-02-26-tiktok-direct-posting-brainstorm.md
---

# feat: TikTok Direct Posting Integration

> **Update (2026-03-12):** Social posting UI is now **Library-only** and posting state is tracked in `content_output_posts` (legacy `content_outputs.tiktok_*` columns were dropped). This plan remains as historical context.

## Overview

Add TikTok direct posting to A47 Media Workbench, letting publishers post AI-generated videos to TikTok from the content wizard. This mirrors the YouTube Direct Posting feature (same branch) 1:1 — same OAuth flow, same `after()` upload pattern, same status tracking, same Settings/Wizard UI integration.

**Scope**: 8 new files, 5 modified files. No new npm dependencies (raw `fetch()` to TikTok API — no SDK).

## Problem Statement

Publishers want to distribute AI-generated video content to TikTok directly from the platform. Currently, they must download the video from A47, then manually upload to TikTok — a friction point that reduces content velocity. The YouTube Direct Posting feature (just shipped) proves the pattern works. TikTok is the natural next platform.

## Proposed Solution

Replicate the YouTube Direct Posting architecture for TikTok using the Content Posting API v2 (Direct Post variant). Key differences from YouTube:

1. **No SDK** — TikTok has no official Node.js SDK. Use raw `fetch()` to `https://open.tiktokapis.com/v2/` endpoints.
2. **Chunked upload** — TikTok FILE_UPLOAD requires init → chunk PUT → status poll (vs YouTube's single `videos.insert()`).
3. **24-hour token expiry** — Proactive refresh before upload (YouTube tokens are longer-lived with auto-refresh via Google SDK).
4. **Single caption field** — TikTok uses one `title` field (2200 chars) instead of YouTube's title + description + tags.
5. **AI content disclosure** — `is_aigc: true` mandatory on all posts (see brainstorm: Key Decision #3).
6. **Scope verification** — Check returned scopes include `video.publish` before marking connected.

## Technical Approach

### Architecture

The architecture mirrors YouTube exactly (see brainstorm: Feasibility Assessment table):

```
┌─────────────────┐     ┌──────────────────────┐     ┌─────────────────┐
│  Settings UI    │────>│  OAuth Routes         │────>│  TikTok OAuth   │
│  (Connect/      │     │  /api/tiktok/         │     │  Consent Page   │
│   Disconnect)   │<────│  /api/tiktok/access-  │<────│                 │
│                 │     │   token               │     │                 │
└─────────────────┘     │  /api/tiktok/         │     └─────────────────┘
                        │   disconnect          │
                        └──────────────────────┘

┌─────────────────┐     ┌──────────────────────┐     ┌─────────────────┐
│  Wizard Step 6  │────>│  Upload Route         │────>│  TikTok Content │
│  "Post to       │     │  /api/tiktok/         │     │  Posting API v2 │
│   TikTok" btn   │     │   post-video          │     │  (Direct Post)  │
│                 │     │                        │     │                 │
│  TikTokPost     │     │  after() callback:    │     │  1. Init upload │
│   Modal         │     │  - Download from Supa │     │  2. PUT chunks  │
│                 │     │  - Token refresh check │     │  3. Status poll │
│  useVideoPolling│<────│  - Chunked upload      │────>│                 │
│  (polls DB)     │     │  - Update DB status    │     │                 │
└─────────────────┘     └──────────────────────┘     └─────────────────┘
```

### Data Flow

```
User clicks "Post to TikTok"
  → TikTokPostModal opens (pre-filled caption + privacy)
  → POST /api/tiktok/post-video { content_output_id, caption, privacy_level }
  → Route sets tiktok_upload_status = 'uploading'
  → Returns 200 immediately
  → after() fires:
    1. Download tokens from Supabase Storage
    2. Check token expiry → refresh if needed
    3. Download video from Supabase Storage → /tmp/
    4. POST /v2/post/publish/video/init/ (get upload_url + publish_id)
    5. PUT video to upload_url (single chunk for <64MB videos)
    6. Store publish_id in DB
    7. Update tiktok_upload_status = 'completed', tiktok_url, tiktok_video_id
  → Frontend polls content_outputs every 5s
  → Modal shows success with TikTok link
```

### Database Schema Changes

```sql
-- Migration: add TikTok upload tracking columns to content_outputs
ALTER TABLE content_outputs
  ADD COLUMN IF NOT EXISTS tiktok_upload_status TEXT
    CHECK (tiktok_upload_status IN ('uploading', 'completed', 'failed')),
  ADD COLUMN IF NOT EXISTS tiktok_video_id TEXT,
  ADD COLUMN IF NOT EXISTS tiktok_url TEXT,
  ADD COLUMN IF NOT EXISTS tiktok_publish_id TEXT;
```

```mermaid
erDiagram
    content_outputs {
        uuid id PK
        uuid run_id FK
        text video_url
        text video_status
        text youtube_upload_status
        text youtube_video_id
        text youtube_url
        text tiktok_upload_status "NEW"
        text tiktok_video_id "NEW"
        text tiktok_url "NEW"
        text tiktok_publish_id "NEW"
    }

    social_connections {
        uuid id PK
        uuid publisher_id FK
        text platform "already includes tiktok"
        boolean connected
        timestamptz connected_at
        timestamptz expires_at
    }

    content_outputs ||--o{ social_connections : "publisher posts to"
```

Note: `social_connections` already supports `'tiktok'` in its CHECK constraint. No migration needed for that table.

### Implementation Phases

#### Phase 1: OAuth Flow (Connect/Disconnect)

Create the TikTok OAuth routes mirroring the YouTube pattern.

**Files to create:**

##### `/src/app/api/tiktok/route.ts` — OAuth URL Generation (GET)

```typescript
// Pattern: mirrors /src/app/api/youtube/route.ts
// Key differences:
// - No googleapis SDK — build URL manually
// - TikTok uses client_key (not client_id)
// - Scopes: "user.info.basic,video.publish" (comma-separated, no spaces)
// - Auth URL: https://www.tiktok.com/v2/auth/authorize/
// - CSRF state stored in HTTP-only cookie: tiktok_oauth_state (10 min TTL)
// Env vars: TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET, TIKTOK_REDIRECT_URI

export async function GET() {
  // 1. Auth check (session)
  // 2. Generate CSRF state: randomBytes(32).toString("hex")
  // 3. Store in cookie: tiktok_oauth_state
  // 4. Build TikTok auth URL with query params:
  //    client_key, response_type=code, scope=user.info.basic,video.publish,
  //    redirect_uri, state
  // 5. Return { auth_url }
}
```

##### `/src/app/api/tiktok/access-token/route.ts` — Token Exchange (POST)

```typescript
// Pattern: mirrors /src/app/api/youtube/access-token/route.ts
// Key differences:
// - Token endpoint: POST https://open.tiktokapis.com/v2/oauth/token/
// - Content-Type: application/x-www-form-urlencoded (NOT JSON)
// - Body: client_key, client_secret, code, grant_type=authorization_code, redirect_uri
// - Response includes: access_token, refresh_token, expires_in (86400), open_id, scope
// - MUST verify returned scope includes "video.publish" — reject if missing
// - Store tokens + expires_at in Supabase Storage: videos/{userId}/tiktok/token.json
// - Upsert social_connections: platform='tiktok', connected=true

export async function POST(req: NextRequest) {
  // 1. Auth check
  // 2. Validate CSRF state cookie
  // 3. Exchange code for tokens via fetch() to TikTok token endpoint
  // 4. CRITICAL: Check scope includes "video.publish"
  //    If missing: return 400 "TikTok connection requires video publishing permission"
  // 5. Store token JSON (include calculated expires_at timestamp)
  // 6. Upsert social_connections
  // 7. Return success
}
```

##### `/src/app/api/tiktok/disconnect/route.ts` — Disconnect (DELETE)

```typescript
// Pattern: identical to /src/app/api/youtube/disconnect/route.ts
// 1. Auth check
// 2. Delete token file: videos/{userId}/tiktok/token.json
// 3. Update social_connections: connected=false, connected_at=null
// Optional: Revoke token via POST /v2/oauth/revoke/ (best effort)
```

##### `/src/app/dashboard/settings/tiktok-callback/page.tsx` — Callback Page

```typescript
// Pattern: mirrors /src/app/dashboard/settings/youtube-callback/page.tsx
// Key differences:
// - TikTok returns ?scopes= (plural) on success, not just ?code=
// - TikTok error on denial: ?error=user_cancelled (not access_denied)
// - Handle both error cases with user-friendly messages
// - On success: redirect to /dashboard/settings?tab=integrations&tiktok=connected
```

**Files to modify:**

##### `/src/components/settings/SocialConnectModal.tsx`

Add `platformId === 'tiktok'` branch (after the YouTube branch):
- Call `GET /api/tiktok` to get auth URL
- Show TikTok-specific permissions list ("Post videos to your TikTok account", "View your basic profile info")
- Style with TikTok brand: `bg-[#000000] hover:bg-[#000000]/85`
- Redirect to `data.auth_url` on click

##### `/src/components/settings/SettingsForm.tsx`

Add `?tiktok=connected` query param handler alongside the existing `?youtube=connected` handler. Consider refactoring to a generic loop over platform IDs to prevent N if-branches as more platforms are added.

**Success criteria:**
- [x] User can connect TikTok via Settings > Integrations
- [x] OAuth consent page shows correct permissions
- [x] Token stored securely in Supabase Storage
- [x] Scope verification rejects connections missing `video.publish`
- [x] User can disconnect TikTok
- [x] CSRF state validated on callback
- [x] Toast shows "TikTok connected!" on return to Settings

---

#### Phase 2: Video Upload Route

Create the TikTok upload API route with chunked FILE_UPLOAD support.

**Files to create:**

##### `/src/app/api/tiktok/post-video/route.ts` — Video Upload (POST)

This is the most complex file. It follows the YouTube `post-video/route.ts` pattern but adds TikTok-specific chunked upload logic.

```typescript
// POST handler:
// 1. Auth check (session → user.id)
// 2. Parse body: { content_output_id, caption, privacy_level }
// 3. Look up video_url from content_outputs (server-side, never from client)
// 4. Set tiktok_upload_status = 'uploading'
// 5. after(uploadToTikTok(...))
// 6. Return 200 { message: "Video upload started!" }

// uploadToTikTok function (runs in after() context):
async function uploadToTikTok(
  userId: string,
  contentOutputId: string,
  caption: string,
  privacyLevel: string,
  videoUrl: string
): Promise<void> {
  // 1. Download tokens from Supabase Storage
  // 2. Check token expiry — refresh if needed:
  //    POST /v2/oauth/token/ with grant_type=refresh_token
  //    Save new tokens back to storage (refresh_token may change)
  // 3. Download video from Supabase Storage → /tmp/{uuid}.mp4
  // 4. Calculate chunk params:
  //    const videoSize = buffer.length
  //    const CHUNK_SIZE = Math.min(videoSize, 64_000_000) // single chunk if <64MB
  //    const totalChunkCount = Math.ceil(videoSize / CHUNK_SIZE)
  // 5. Init upload:
  //    POST /v2/post/publish/video/init/
  //    Headers: Authorization: Bearer {access_token}, Content-Type: application/json
  //    Body: {
  //      post_info: {
  //        privacy_level: privacyLevel,
  //        title: caption,
  //        disable_duet: false,
  //        disable_stitch: false,
  //        disable_comment: false,
  //        is_aigc: true,  // ALWAYS true (brainstorm: Key Decision #3)
  //        brand_content_toggle: false,
  //        brand_organic_toggle: false
  //      },
  //      source_info: {
  //        source: "FILE_UPLOAD",
  //        video_size: videoSize,
  //        chunk_size: CHUNK_SIZE,
  //        total_chunk_count: totalChunkCount
  //      }
  //    }
  //    Response: { data: { publish_id, upload_url } }
  //
  // 6. Upload chunks sequentially:
  //    for (let i = 0; i < totalChunkCount; i++) {
  //      const start = i * CHUNK_SIZE
  //      const end = Math.min(start + CHUNK_SIZE, videoSize) - 1
  //      PUT upload_url
  //      Headers: Content-Type: video/mp4,
  //               Content-Length: end - start + 1,
  //               Content-Range: bytes {start}-{end}/{videoSize}
  //      Body: buffer.subarray(start, end + 1)
  //      Expected: 206 (partial) or 201 (final chunk)
  //    }
  //
  // 7. Update content_outputs:
  //    tiktok_upload_status = 'completed'
  //    tiktok_publish_id = publish_id
  //    tiktok_video_id = publish_id (best available ID until post is published)
  //    tiktok_url = null (TikTok doesn't return a URL until moderation completes)
  //
  // 8. Clean up /tmp/ file
  //
  // Error handling:
  // - On auth errors (access_token_invalid): auto-disconnect
  // - On rate limit (spam_risk_too_many_posts, rate_limit_exceeded): set status='failed'
  // - On any error: set tiktok_upload_status = 'failed', clean up /tmp/
}
```

**Chunk size strategy for A47 videos:**
- Typical A47 video: 20-50MB (30-90 seconds at 1080x1920)
- TikTok max chunk size: 64MB
- **Use single chunk for videos under 64MB** (covers ~all A47 videos)
- This means: 1 init request + 1 PUT request = 2 HTTP calls total (fits in 60s `after()` window)
- Fall back to multi-chunk only for videos >64MB

**Token refresh helper:**

```typescript
// Reusable helper for proactive token refresh
async function getValidTokens(userId: string, serviceClient: SupabaseClient) {
  // 1. Download token JSON from storage
  // 2. Check if access_token is expired (compare expires_at vs Date.now())
  // 3. If expired: refresh via POST /v2/oauth/token/ with grant_type=refresh_token
  // 4. Persist new tokens (refresh_token may change!)
  // 5. Return valid access_token
  // 6. If refresh fails: throw (caller handles auto-disconnect)
}
```

**Success criteria:**
- [x] POST /api/tiktok/post-video accepts content_output_id, caption, privacy_level
- [x] Video URL looked up server-side (never from client)
- [x] Token refresh happens automatically if expired
- [x] Video uploaded to TikTok via FILE_UPLOAD (single chunk for <64MB)
- [x] content_outputs updated with upload status
- [x] Auto-disconnect on auth errors (access_token_invalid)
- [x] /tmp/ cleaned up in finally block

---

#### Phase 3: Frontend UI Integration

Wire up the TikTok posting UI in the wizard and extend polling.

**Files to create:**

##### `/src/components/wizard/hooks/useTikTokConnection.ts`

```typescript
// Pattern: identical to useYouTubeConnection.ts
// Queries social_connections for platform='tiktok', uses .maybeSingle()
// Returns { isConnected: boolean, isLoading: boolean }
```

##### `/src/components/wizard/TikTokPostModal.tsx`

```typescript
// Pattern: mirrors YouTubePostModal.tsx with TikTok-specific fields
// Pre-fill caption: article.title + "\n\n" + angle.one_sentence_thesis +
//   "\n\n" + tags.map(t => `#${t.replace(/\s+/g, '')}`).join(' ')
// Max caption: 2200 characters (use .length — JS counts UTF-16 code units)
//
// Privacy selector with human-readable labels:
//   PUBLIC_TO_EVERYONE → "Everyone — Visible to all TikTok users"
//   MUTUAL_FOLLOW_FRIENDS → "Friends — Mutual followers only"
//   FOLLOWER_OF_CREATOR → "Followers — Your followers only"
//   SELF_ONLY → "Only me — Private"
// Default: SELF_ONLY (safe default; respects unaudited app restriction)
//
// Submit: POST /api/tiktok/post-video
// Poll: content_outputs every 5s for tiktok_upload_status
// Max polls: 24 (2 min timeout)
// Prevent close while uploading
//
// Success state: "Video uploaded to TikTok! It may take a few minutes
//   to appear while TikTok processes it."
// Note: tiktok_url may be null initially (TikTok delays URL until moderation)
```

**Caption pre-fill helper:**

```typescript
function generateDefaultCaption(wizardData: WizardData): string {
  const parts: string[] = []

  // Title
  if (wizardData.article?.title) {
    parts.push(wizardData.article.title)
  }

  // Thesis
  if (wizardData.selectedAngle?.one_sentence_thesis) {
    parts.push(wizardData.selectedAngle.one_sentence_thesis)
  }

  // Credit
  parts.push('Produced with A47 Media Workbench')

  // Hashtags
  const tags = [
    ...(wizardData.selectedAngle?.tags || []),
    wizardData.article?.category,
    'news', 'A47'
  ].filter(Boolean)

  const hashtags = tags.map(t => `#${t!.replace(/\s+/g, '')}`).join(' ')

  const caption = parts.join('\n\n') + '\n\n' + hashtags
  return caption.slice(0, 2200) // TikTok limit
}
```

**Files to modify:**

##### `/src/components/wizard/Step6GenerateContent.tsx`

Add "Post to TikTok" button alongside the YouTube button:

```typescript
// New imports:
import { useTikTokConnection } from './hooks/useTikTokConnection'
import TikTokPostModal from './TikTokPostModal'

// New state (alongside YouTube equivalents):
const tiktokConnection = useTikTokConnection()
const [showTikTokModal, setShowTikTokModal] = useState(false)

// New button (after YouTube button, same conditional rendering):
{isVideoFormat && videoPolling.videoPollingState === 'ready' && videoPolling.videoUrl && (() => {
  const currentOutput = allVersions.find(v => v.is_current)
  const isPosted = currentOutput?.tiktok_upload_status === 'completed'

  return (
    <Button
      variant="outline"
      size="default"
      onClick={() => setShowTikTokModal(true)}
      disabled={!tiktokConnection.isConnected || isPosted}
      className="w-full"
      title={
        isPosted
          ? 'Already posted to TikTok'
          : !tiktokConnection.isConnected
            ? 'Connect TikTok in Settings > Integrations'
            : 'Post this video to TikTok'
      }
    >
      <TikTokIcon className="w-4 h-4" />
      {isPosted ? 'Posted to TikTok' : 'Post to TikTok'}
    </Button>
  )
})()}

// New modal (alongside YouTube modal):
{isVideoFormat && (
  <TikTokPostModal
    open={showTikTokModal}
    onOpenChange={setShowTikTokModal}
    wizardData={wizardData}
    videoUrl={videoPolling.videoUrl || ''}
    contentOutputId={currentOutput?.id || ...}
    onPosted={() => fetchAllVersions()}
  />
)}
```

Also add `tiktok_upload_status` to the `ContentOutputRow` interface at the top of the file.

##### `/src/components/wizard/hooks/useVideoPolling.ts`

Extend the select query and return values:

```typescript
// Add to select string:
.select('video_status, video_url, video_progress, video_stage, youtube_upload_status, youtube_video_id, youtube_url, tiktok_upload_status, tiktok_video_id, tiktok_url')

// Add to return interface and values:
tiktokUploadStatus: data?.tiktok_upload_status || null,
tiktokVideoId: data?.tiktok_video_id || null,
tiktokUrl: data?.tiktok_url || null,
```

##### `/src/types/database.ts`

Add TikTok columns to `ContentOutput` interface:

```typescript
tiktok_upload_status?: 'uploading' | 'completed' | 'failed' | null
tiktok_video_id?: string | null
tiktok_url?: string | null
tiktok_publish_id?: string | null
```

**Success criteria:**
- [x] "Post to TikTok" button appears for video format when video is ready
- [x] Button disabled when TikTok not connected (tooltip explains)
- [x] Button disabled when already posted (shows "Posted to TikTok")
- [x] Modal pre-fills caption with article title + thesis + hashtags
- [x] Privacy selector shows human-readable labels
- [x] Default privacy: SELF_ONLY (safe for unaudited app)
- [x] Caption character counter (2200 max)
- [x] Upload progress shown in modal
- [x] Modal prevents closing during upload
- [x] Success state shown on completion

---

#### Phase 4: Database Migration + Environment Setup

##### `/supabase/migrations/YYYYMMDD_add_tiktok_upload_columns.sql`

```sql
ALTER TABLE content_outputs
  ADD COLUMN IF NOT EXISTS tiktok_upload_status TEXT
    CHECK (tiktok_upload_status IN ('uploading', 'completed', 'failed')),
  ADD COLUMN IF NOT EXISTS tiktok_video_id TEXT,
  ADD COLUMN IF NOT EXISTS tiktok_url TEXT,
  ADD COLUMN IF NOT EXISTS tiktok_publish_id TEXT;
```

##### Environment Variables

Update `.env.local` redirect URI:
```
TIKTOK_REDIRECT_URI=http://localhost:3000/dashboard/settings/tiktok-callback
```

Update Vercel environment variables:
```
TIKTOK_CLIENT_KEY=sbaw4cvcrcysqnt0bw
TIKTOK_CLIENT_SECRET=b0uokWJdcYWLR5lpcXGWStX1iAboOeWx
TIKTOK_REDIRECT_URI=https://www.a47media.com/dashboard/settings/tiktok-callback
```

Note: Update the redirect URI in TikTok Developer Portal to match.

**Success criteria:**
- [x] Migration runs without errors
- [x] content_outputs table has 4 new TikTok columns
- [x] Environment variables set locally
- [ ] Environment variables set on Vercel (manual step)
- [ ] TikTok Developer Portal redirect URI updated (manual step)

---

## System-Wide Impact

### Interaction Graph

1. User clicks "Connect" in Settings → `SocialConnectModal` renders TikTok branch → `GET /api/tiktok` generates auth URL + sets CSRF cookie → redirects to TikTok → TikTok redirects to `/dashboard/settings/tiktok-callback` → callback POSTs to `/api/tiktok/access-token` → tokens stored in Supabase Storage → `social_connections` upserted → redirect to Settings with toast.

2. User clicks "Post to TikTok" in Wizard → `TikTokPostModal` opens → user fills caption/privacy → `POST /api/tiktok/post-video` → `content_outputs.tiktok_upload_status = 'uploading'` → `after()` fires upload → `useVideoPolling` detects status change → modal shows result.

### Error Propagation

| Error Source | Error Type | Handler | User Impact |
|---|---|---|---|
| TikTok OAuth | User denies consent | Callback page shows "cancelled" message | No connection created |
| TikTok OAuth | Missing `video.publish` scope | access-token route rejects with 400 | Error message, not connected |
| Token exchange | Invalid code | access-token route returns 400 | Callback shows error + "Try Again" |
| Token refresh | Refresh token expired | upload function throws → auto-disconnect | Connection removed, user must re-connect |
| TikTok init | `access_token_invalid` | upload function → auto-disconnect | Connection removed |
| TikTok init | `reached_active_user_cap` | upload function → status='failed' | Modal shows error |
| TikTok init | `unaudited_client_can_only_post_to_private_accounts` | Handled gracefully — post goes through as private | Post is private (not public) |
| Chunk upload | 403 (URL expired) | upload function → status='failed' | Modal shows error |
| Chunk upload | 5xx | upload function → status='failed' | Modal shows error |
| Vercel timeout | `after()` exceeds 60s | Status stays 'uploading' | Modal polls for 2 min, then times out |

### State Lifecycle Risks

1. **Stuck 'uploading' state**: If `after()` is killed by Vercel timeout, `tiktok_upload_status` stays at `'uploading'` forever. Mitigation: frontend polling times out after 2 min and shows a "something went wrong" message. No automated cleanup needed — user can retry.

2. **Token deleted during upload**: If user disconnects while upload runs, the in-memory tokens still work for the current upload. The upload may complete successfully but the connection is already marked as disconnected. No harm — the video is posted.

3. **Concurrent YouTube + TikTok uploads**: Both `after()` callbacks write to different columns on the same `content_outputs` row. Supabase UPDATE only touches specified columns, so no conflict.

### API Surface Parity

| Interface | YouTube | TikTok (new) |
|---|---|---|
| `GET /api/{platform}` | OAuth URL | OAuth URL |
| `POST /api/{platform}/access-token` | Token exchange | Token exchange |
| `DELETE /api/{platform}/disconnect` | Disconnect | Disconnect |
| `POST /api/{platform}/post-video` | Upload | Upload |
| Callback page | `/settings/youtube-callback` | `/settings/tiktok-callback` |
| Connection hook | `useYouTubeConnection` | `useTikTokConnection` |
| Post modal | `YouTubePostModal` | `TikTokPostModal` |
| Polling fields | `youtube_*` | `tiktok_*` |

## Acceptance Criteria

### Functional Requirements

- [x] Connect TikTok via OAuth in Settings > Integrations
- [x] Disconnect TikTok removes tokens and updates UI
- [x] CSRF state validated on OAuth callback
- [x] Scope verification rejects connections without `video.publish`
- [x] "Post to TikTok" button visible for completed videos
- [x] Button disabled when not connected (with tooltip)
- [x] Button disabled when already posted (shows "Posted to TikTok")
- [x] Modal pre-fills caption from article/angle context
- [x] Privacy selector with human-readable labels
- [x] `is_aigc: true` set on all posts automatically
- [x] Video uploaded via FILE_UPLOAD (chunked)
- [x] Upload status tracked in content_outputs (uploading → completed/failed)
- [x] Token auto-refresh before upload if expired
- [x] Auto-disconnect on auth errors
- [x] /tmp/ file cleaned up after upload

### Non-Functional Requirements

- [x] No new npm dependencies (raw fetch to TikTok API)
- [x] Upload completes within Vercel 60s `after()` window for <64MB videos
- [x] Tokens stored securely in Supabase Storage (not in DB columns)
- [x] CSRF protection on OAuth flow
- [x] video_url looked up server-side (never from client request)

## Dependencies & Prerequisites

1. **TikTok Developer App** — Already registered (credentials in `.env.local`)
2. **TikTok Developer Portal** — Update redirect URI to `/dashboard/settings/tiktok-callback`
3. **`social_connections` table** — Already supports `'tiktok'` in CHECK constraint
4. **`SOCIAL_PLATFORMS` array** — Already has TikTok entry with icon
5. **Supabase `videos` bucket** — Verify bucket has RLS preventing public read of token files

## Risk Analysis & Mitigation

| Risk | Severity | Mitigation |
|---|---|---|
| **Audit gate** — All posts private until TikTok audits app | HIGH | Default privacy to SELF_ONLY. Add info text in modal: "Posts may be private while our integration is in review." Submit for audit immediately. |
| **24-hour token expiry** — Upload fails if token expired | MEDIUM | Proactive refresh check before every upload. Store `expires_at` with tokens. |
| **Vercel 60s timeout** — Large videos may not upload in time | LOW | A47 videos are 20-50MB (single chunk). Only affects edge cases >64MB. |
| **Scope denial** — User declines video.publish | MEDIUM | Verify scopes in access-token route. Reject connection with clear error. |
| **TikTok API changes** — Endpoint changes break integration | LOW | Pin to v2 API. Monitor TikTok developer changelog. |
| **Rate limits** — 6 req/min per user token | LOW | A47 users post one video at a time. Rate limits are per-user, not per-app. |

## TikTok API Reference (Quick Reference)

| Endpoint | Method | URL |
|---|---|---|
| OAuth Authorization | GET | `https://www.tiktok.com/v2/auth/authorize/` |
| Token Exchange | POST | `https://open.tiktokapis.com/v2/oauth/token/` |
| Token Revoke | POST | `https://open.tiktokapis.com/v2/oauth/revoke/` |
| Direct Post Init | POST | `https://open.tiktokapis.com/v2/post/publish/video/init/` |
| Chunk Upload | PUT | `{upload_url}` (from init response) |
| Query Creator Info | POST | `https://open.tiktokapis.com/v2/post/publish/creator_info/query/` |
| Publish Status | POST | `https://open.tiktokapis.com/v2/post/publish/status/fetch/` |

**Headers for API calls**: `Authorization: Bearer {access_token}`, `Content-Type: application/json; charset=UTF-8`
**Headers for chunk upload**: `Content-Type: video/mp4`, `Content-Length: {chunk_bytes}`, `Content-Range: bytes {start}-{end}/{total}`
**Headers for OAuth token**: `Content-Type: application/x-www-form-urlencoded` (no Authorization header)

**Token lifetimes**: Access token = 24 hours, Refresh token = 365 days.

**TikTok uses `client_key`** everywhere (not `client_id`). Confirmed across all endpoints.

**Typo in TikTok API**: The field is `publicaly_available_post_id` (their typo, not ours). TypeScript types must match this exact spelling.

## File Inventory

### New Files (8)

| File | Purpose |
|---|---|
| `/src/app/api/tiktok/route.ts` | OAuth URL generation (GET) |
| `/src/app/api/tiktok/access-token/route.ts` | Token exchange + scope verification (POST) |
| `/src/app/api/tiktok/disconnect/route.ts` | Disconnect flow (DELETE) |
| `/src/app/api/tiktok/post-video/route.ts` | Video upload with chunked FILE_UPLOAD (POST) |
| `/src/app/dashboard/settings/tiktok-callback/page.tsx` | OAuth callback handler |
| `/src/components/wizard/TikTokPostModal.tsx` | Caption + privacy metadata modal |
| `/src/components/wizard/hooks/useTikTokConnection.ts` | Connection check hook |
| `/supabase/migrations/YYYYMMDD_add_tiktok_upload_columns.sql` | DB migration |

### Modified Files (5)

| File | Change |
|---|---|
| `/src/components/settings/SocialConnectModal.tsx` | Add `platformId === 'tiktok'` branch |
| `/src/components/settings/SettingsForm.tsx` | Add `?tiktok=connected` handler |
| `/src/components/wizard/Step6GenerateContent.tsx` | Add "Post to TikTok" button + modal |
| `/src/components/wizard/hooks/useVideoPolling.ts` | Add tiktok_* fields to select + return |
| `/src/types/database.ts` | Add TikTok columns to ContentOutput |

## Sources & References

### Origin

- **Brainstorm document:** [docs/brainstorms/2026-02-26-tiktok-direct-posting-brainstorm.md](../brainstorms/2026-02-26-tiktok-direct-posting-brainstorm.md) — Key decisions: FILE_UPLOAD method, SELF_ONLY default privacy, is_aigc always true, caption + privacy modal only.

### Internal References

- YouTube OAuth route: `/src/app/api/youtube/route.ts` — Template for TikTok OAuth
- YouTube upload route: `/src/app/api/youtube/post-video/route.ts` — Template for chunked upload + `after()` pattern
- YouTube callback: `/src/app/dashboard/settings/youtube-callback/page.tsx` — Template for callback page
- YouTube modal: `/src/components/wizard/YouTubePostModal.tsx` — Template for TikTok modal
- Solution doc: `/docs/solutions/architecture-decisions/youtube-direct-posting-vercel-after-pattern.md` — Security checklist, `after()` pattern docs

### External References

- [TikTok Content Posting API — Direct Post](https://developers.tiktok.com/doc/content-posting-api-reference-direct-post)
- [TikTok Content Posting API — Media Transfer Guide](https://developers.tiktok.com/doc/content-posting-api-media-transfer-guide)
- [TikTok OAuth Token Management](https://developers.tiktok.com/doc/oauth-user-access-token-management)
- [TikTok Login Kit — Web](https://developers.tiktok.com/doc/login-kit-web)
- [TikTok Content Posting API — Query Creator Info](https://developers.tiktok.com/doc/content-posting-api-reference-query-creator-info)
- [TikTok Content Posting API — Publish Status](https://developers.tiktok.com/doc/content-posting-api-reference-get-video-status)
