---
title: "TikTok Direct Posting with Vercel after() and Chunked FILE_UPLOAD"
date: 2026-02-26
category: architecture-decisions
tags:
  - tiktok-api
  - oauth2
  - vercel-after
  - chunked-upload
  - file-upload-protocol
  - polling-hook
  - social-connections
  - csrf-protection
  - serverless-constraints
  - ai-content-disclosure
severity: high
component: Video Publishing / Social Integration / Content Wizard Step 7
symptoms:
  - Users had to manually download videos and upload to TikTok
  - No TikTok OAuth integration existed in the platform
  - YouTube integration existed but TikTok has fundamentally different API patterns
root_cause_type: Architecture Pattern
resolution_type: Feature Implementation
related_docs:
  - docs/solutions/architecture-decisions/youtube-direct-posting-vercel-after-pattern.md
  - docs/solutions/architecture-decisions/fire-and-forget-hero-image-generation.md
---

# TikTok Direct Posting with Vercel `after()` and Chunked FILE_UPLOAD

> **Update (2026-03-12):** Posting status/URLs are now stored in `content_output_posts` (not per-platform columns on `content_outputs`). The `after()` pattern still applies; treat DB column references below as legacy.

## Problem

After implementing YouTube direct posting, users still had to manually download videos and upload them to TikTok — the second most important distribution channel. While the YouTube integration established the `after()` + polling pattern, TikTok's Content Posting API v2 has fundamentally different requirements that couldn't be solved by copy-pasting YouTube code.

Key differences from YouTube:
1. **Chunked FILE_UPLOAD protocol** — TikTok requires a multi-step init → PUT chunks with Content-Range → status check workflow (YouTube uses resumable upload with a single PUT)
2. **Short-lived tokens** — TikTok access tokens expire in 24 hours (YouTube: ~1 hour but with reliable refresh). Requires proactive refresh with a 5-minute buffer
3. **Partial scope grants** — TikTok allows users to deny individual scopes at the consent screen (YouTube is all-or-nothing). Must verify `video.publish` is actually granted
4. **Mandatory AI disclosure** — `is_aigc: true` flag is required on all AI-generated content; non-compliance risks app removal
5. **Different parameter naming** — `client_key` not `client_id`, `application/x-www-form-urlencoded` not JSON for token endpoints

## Investigation

### YouTube Pattern Audit

The YouTube integration (implemented same day) established these reusable patterns:
- **4 API routes**: `route.ts` (OAuth URL), `access-token/route.ts`, `disconnect/route.ts`, `post-video/route.ts`
- **Callback page**: `/dashboard/settings/youtube-callback/page.tsx`
- **Connection hook**: `useYouTubeConnection.ts` — queries `social_connections` table
- **Post modal**: `YouTubePostModal.tsx` — metadata form + upload status polling
- **Polling**: `useVideoPolling.ts` — extended with platform-specific columns
- **Settings**: `SettingsForm.tsx` + `SocialConnectModal.tsx` — connect/disconnect flows

### TikTok API Research

| Aspect | YouTube | TikTok |
|--------|---------|--------|
| Auth URL base | `accounts.google.com/o/oauth2/v2/auth` | `www.tiktok.com/v2/auth/authorize/` |
| Client ID param | `client_id` | `client_key` |
| Token endpoint content type | JSON | `application/x-www-form-urlencoded` |
| Token lifetime | ~1 hour | 24 hours |
| Refresh token rotation | No (reusable) | Yes (new refresh_token each time) |
| Scope validation | All-or-nothing | Partial grants possible |
| Upload method | Resumable upload (single PUT) | FILE_UPLOAD (init → chunked PUT) |
| AI disclosure | Optional | Mandatory (`is_aigc: true`) |
| Error on user cancel | `error=access_denied` | `error=user_cancelled` |
| Privacy options | `public`, `unlisted`, `private` | `SELF_ONLY`, `FOLLOWER_OF_CREATOR`, `MUTUAL_FOLLOW_FRIENDS`, `PUBLIC_TO_EVERYONE` |

### Database Schema

The `social_connections` table already had `'tiktok'` in its CHECK constraint and the TypeScript `SocialPlatform` type union, so no schema changes were needed for connection tracking. Only `content_outputs` needed new columns.

## Solution

### 1. OAuth Flow with Scope Verification

The OAuth flow follows the YouTube pattern (CSRF state in HTTP-only cookie) but adds scope verification — critical because TikTok allows partial scope grants:

```typescript
// In access-token/route.ts — after token exchange
const grantedScopes: string = tokenData.scope || ""
if (!grantedScopes.includes("video.publish")) {
  return NextResponse.json(
    { error: "TikTok connection requires video publishing permission. Please reconnect and grant access." },
    { status: 400 }
  )
}
```

Without this check, a user could connect TikTok but deny the `video.publish` scope, leading to confusing upload failures later.

### 2. Proactive Token Refresh

TikTok tokens expire in 24 hours (short enough that a user returning the next day will have expired tokens). The upload handler proactively refreshes tokens with a 5-minute buffer:

```typescript
async function getValidAccessToken(userId: string, serviceClient: SupabaseClient) {
  const tokenData = await downloadTokenFile(userId, serviceClient)
  const now = Math.floor(Date.now() / 1000)
  const BUFFER_SECONDS = 300 // 5 minutes

  if (tokenData.expires_at && now < tokenData.expires_at - BUFFER_SECONDS) {
    return tokenData.access_token // Still valid
  }

  // Refresh the token
  const refreshRes = await fetch("https://open.tiktokapis.com/v2/oauth/token/", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_key: clientKey,
      client_secret: clientSecret,
      grant_type: "refresh_token",
      refresh_token: tokenData.refresh_token,
    }),
  })

  // CRITICAL: TikTok rotates refresh tokens — save the NEW refresh_token
  const newTokens = await refreshRes.json()
  await persistTokenFile(userId, serviceClient, {
    access_token: newTokens.access_token,
    refresh_token: newTokens.refresh_token, // New refresh token!
    expires_at: now + newTokens.expires_in,
  })

  return newTokens.access_token
}
```

**Key gotcha**: TikTok rotates the refresh token on each refresh call. If you don't persist the new `refresh_token`, the old one becomes invalid and the user must re-authenticate.

### 3. Chunked FILE_UPLOAD Protocol

TikTok's Content Posting API uses a multi-step upload:

```
1. POST /v2/post/publish/video/init/  → { publish_id, upload_url }
2. PUT  upload_url (with Content-Range headers)  → 200/201
3. Update DB with publish_id and status
```

```typescript
// Step 1: Initialize upload
const initRes = await fetch("https://open.tiktokapis.com/v2/post/publish/video/init/", {
  method: "POST",
  headers: {
    Authorization: `Bearer ${accessToken}`,
    "Content-Type": "application/json; charset=UTF-8",
  },
  body: JSON.stringify({
    post_info: {
      title: caption,
      privacy_level: privacyLevel,
      is_aigc: true, // MANDATORY for AI-generated content
    },
    source_info: {
      source: "FILE_UPLOAD",
      video_size: videoSize,
      chunk_size: CHUNK_SIZE,
      total_chunk_count: totalChunkCount,
    },
  }),
})

// Step 2: Upload chunks with Content-Range
const { publish_id, upload_url } = initData.data
for (let i = 0; i < totalChunkCount; i++) {
  const start = i * CHUNK_SIZE
  const end = Math.min(start + CHUNK_SIZE, videoSize) - 1
  await fetch(upload_url, {
    method: "PUT",
    headers: {
      "Content-Type": "video/mp4",
      "Content-Length": String(end - start + 1),
      "Content-Range": `bytes ${start}-${end}/${videoSize}`,
    },
    body: videoBuffer.subarray(start, end + 1),
  })
}
```

**Single-chunk optimization**: A47 videos are typically 20-50MB, well under the 64MB single-chunk limit. The code handles multi-chunk for future-proofing but most uploads complete in a single PUT.

### 4. Vercel `after()` Pattern

Same pattern as YouTube — `after()` keeps the function alive past the response:

```typescript
import { after } from "next/server"

export async function POST(request: NextRequest) {
  // Validate auth, get params...

  // Update status to uploading
  await serviceClient.from("content_outputs")
    .update({ tiktok_upload_status: "uploading" })
    .eq("id", contentOutputId)

  // Start upload in background
  after(uploadToTikTok(userId, contentOutputId, caption, privacyLevel, videoUrl))

  return NextResponse.json({ message: "TikTok upload started!" })
}
```

### 5. Auto-Disconnect on Auth Errors

If TikTok returns auth errors during upload, the handler marks the connection as disconnected so the UI reflects reality:

```typescript
if (errorMsg.includes("access_token_invalid") || errorMsg.includes("scope_not_authorized")) {
  await serviceClient.from("social_connections")
    .update({ connected: false, connected_at: null })
    .eq("publisher_id", userId)
    .eq("platform", "tiktok")
}
```

### 6. Upload Status Tracking

New columns on `content_outputs` (parallel to YouTube columns):

```sql
ALTER TABLE content_outputs
  ADD COLUMN IF NOT EXISTS tiktok_upload_status TEXT
    CHECK (tiktok_upload_status IN ('uploading', 'completed', 'failed')),
  ADD COLUMN IF NOT EXISTS tiktok_video_id TEXT,
  ADD COLUMN IF NOT EXISTS tiktok_url TEXT,
  ADD COLUMN IF NOT EXISTS tiktok_publish_id TEXT;
```

Note the extra `tiktok_publish_id` column (YouTube doesn't have this) — TikTok returns a `publish_id` during init that is needed for status checks and is different from the final `video_id`.

### 7. UI Integration

- **Post modal**: Caption (2200 chars max) + privacy selector (4 levels vs YouTube's 3)
- **Pre-fill**: `article.title + angle.one_sentence_thesis + hashtags` from existing context
- **Audit gate banner**: Info message that posts may appear as private during TikTok's developer review period
- **Settings**: Generic platform handler refactored from YouTube-only to a platform loop

```typescript
// SettingsForm.tsx — generic handler for any platform callback
const platformNames: Record<string, string> = { youtube: 'YouTube', tiktok: 'TikTok' }
for (const [platformId, platformName] of Object.entries(platformNames)) {
  if (searchParams.get(platformId) === 'connected') {
    toast.success(`${platformName} connected successfully!`)
    // refresh connections, clean URL
    break
  }
}
```

## Files Changed

| File | Change |
|------|--------|
| `/src/app/api/tiktok/route.ts` | NEW: OAuth URL generation with CSRF state |
| `/src/app/api/tiktok/access-token/route.ts` | NEW: Token exchange with scope verification |
| `/src/app/api/tiktok/disconnect/route.ts` | NEW: Revoke + cleanup |
| `/src/app/api/tiktok/post-video/route.ts` | NEW: Chunked FILE_UPLOAD with `after()`, proactive token refresh |
| `/src/app/dashboard/settings/tiktok-callback/page.tsx` | NEW: OAuth callback handler |
| `/src/components/wizard/TikTokPostModal.tsx` | NEW: Caption + privacy modal with polling |
| `/src/components/wizard/hooks/useTikTokConnection.ts` | NEW: Connection status hook |
| `/supabase/migrations/20260226_add_tiktok_upload_columns.sql` | NEW: Migration for tiktok columns |
| `/src/components/settings/SocialConnectModal.tsx` | Added TikTok OAuth flow branch |
| `/src/components/settings/SettingsForm.tsx` | Generic platform callback handler |
| `/src/components/wizard/Step6GenerateContent.tsx` | TikTok button + modal integration |
| `/src/components/wizard/hooks/useVideoPolling.ts` | Extended with TikTok polling fields |
| `/src/types/database.ts` | Added TikTok columns to ContentOutput type |

## TikTok API Gotchas

These are specific to TikTok's Content Posting API and are easy to get wrong:

1. **`client_key` not `client_id`** — TikTok uses `client_key` everywhere. Using `client_id` silently fails.
2. **`application/x-www-form-urlencoded` for token endpoints** — Sending JSON returns opaque errors.
3. **Refresh token rotation** — Every refresh returns a NEW refresh_token. The old one is invalidated. Failure to persist = user must re-auth.
4. **Partial scope grants** — Users can deny individual scopes. Always verify `video.publish` is in the granted scope string.
5. **`user_cancelled` not `access_denied`** — TikTok uses a different error code when users deny at consent screen.
6. **`is_aigc: true` is mandatory** — All AI-generated content must set this flag. Non-compliance risks app removal from the developer portal.
7. **`publish_id` vs video ID** — The init endpoint returns a `publish_id` for tracking. The actual TikTok video URL uses a different video ID returned later.
8. **Privacy audit gate** — During developer review, all uploads default to private regardless of the requested privacy level. The app must inform users about this.
9. **Video URL construction** — TikTok video URLs follow `https://www.tiktok.com/@username/video/{video_id}` but the username must be fetched separately from the user info endpoint.
10. **Content-Range header format** — Must be exactly `bytes {start}-{end}/{total}` with zero-indexed start and inclusive end.
11. **Token expiry (24h)** — Much shorter than most OAuth providers. A user returning the next morning will have expired tokens.
12. **`/tmp/` cleanup** — Same as YouTube: download video to `/tmp/`, read into buffer, delete in `finally` block. Vercel `/tmp/` is shared across invocations.

## Prevention Strategies

### 1. Platform Addition Checklist

When adding a new social platform (Instagram, X/Twitter, etc.), follow this checklist:

- [ ] **Check DB constraints**: Verify `social_connections.platform` CHECK constraint includes new platform
- [ ] **Update TypeScript types**: Add to `SocialPlatform` union in `database.ts`
- [ ] **4 API routes**: `route.ts`, `access-token/route.ts`, `disconnect/route.ts`, `post-video/route.ts`
- [ ] **Callback page**: `/dashboard/settings/{platform}-callback/page.tsx`
- [ ] **Connection hook**: `use{Platform}Connection.ts`
- [ ] **Post modal**: `{Platform}PostModal.tsx`
- [ ] **Migration**: `content_outputs` columns for `{platform}_upload_status`, `{platform}_video_id`, `{platform}_url`
- [ ] **Polling**: Extend `useVideoPolling.ts` with platform-specific fields
- [ ] **Settings**: Add branch to `SocialConnectModal.tsx`, add to `platformNames` in `SettingsForm.tsx`
- [ ] **Step6/7 integration**: Button + modal in `Step6GenerateContent.tsx`
- [ ] **Environment variables**: Set in Vercel dashboard (client key, secret, redirect URI)

### 2. Token Storage Convention

All social platform tokens are stored in Supabase Storage at:
```
videos/{userId}/{platform}/token.json
```

Using `createServiceClient()` to bypass RLS. Never store tokens in the database directly (storage provides file-level access control).

### 3. Always Use `after()` for Uploads

Every social platform upload must use the `after()` pattern. Never fire-and-forget. The pattern is:
1. Validate auth + params
2. Set `{platform}_upload_status = 'uploading'`
3. `after(uploadFunction())`
4. Return immediate response
5. Upload function updates to `'completed'` or `'failed'`

### 4. Scope Verification at Connection Time

Check granted scopes during token exchange, not during upload. Fail fast at connection time with a clear error message rather than letting users connect and failing silently on first upload.

### 5. Proactive Token Refresh

For any platform with token expiry under 7 days, implement proactive refresh with a buffer:
```typescript
const BUFFER_SECONDS = 300 // 5 minutes
if (now >= expiresAt - BUFFER_SECONDS) { refresh() }
```

This avoids the race condition where a token expires mid-upload.

## Related Documentation

- [YouTube Direct Posting](youtube-direct-posting-vercel-after-pattern.md) — Same `after()` pattern, simpler upload protocol
- [Fire-and-Forget Hero Image Generation](fire-and-forget-hero-image-generation.md) — External webhook pattern (when work exceeds serverless timeout)
- [Plan: TikTok Direct Posting](../../plans/2026-02-26-feat-tiktok-direct-posting-plan.md) — Implementation plan with 5 phases
- [Brainstorm: TikTok Direct Posting](../../brainstorms/2026-02-26-tiktok-direct-posting-brainstorm.md) — Design decisions and feasibility analysis

## Key Takeaways

1. **Platform integrations share structure but differ in protocol details.** The 1:1 route mapping between YouTube and TikTok validated the architecture, but each platform had 10+ implementation differences that required research.
2. **Scope verification prevents silent failures.** TikTok's partial scope grants mean you can't assume all requested scopes were granted. Verify at connection time, not upload time.
3. **Proactive token refresh prevents upload failures.** With 24-hour token lifetimes, users returning the next day will always have expired tokens. A 5-minute buffer with automatic refresh is essential.
4. **The `after()` + polling + status column pattern is now a proven reusable architecture** for any async upload from Vercel serverless functions. Third platform should be ~30 minutes of implementation.
5. **Generic settings handlers scale better.** Refactoring from YouTube-only to a platform loop in `SettingsForm.tsx` means adding the next platform requires adding one entry to `platformNames`, not restructuring the handler.
