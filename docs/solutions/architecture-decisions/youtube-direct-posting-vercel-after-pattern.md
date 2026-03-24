---
title: "YouTube Direct Posting with Vercel after() Pattern"
date: 2026-02-26
category: architecture-decisions
tags:
  - youtube-api
  - oauth2
  - vercel-after
  - fire-and-forget
  - polling-hook
  - social-connections
  - csrf-protection
  - serverless-constraints
severity: medium
component: YouTube Integration / Content Wizard Step 7
symptoms:
  - Existing YouTube upload routes used fire-and-forget pattern incompatible with Vercel serverless
  - No authentication on YouTube API routes (anyone could call with any user_id)
  - user_id accepted from request body instead of session
  - OAuth credentials stored in git (credentials/youtube_secret.json)
  - No CSRF state parameter in OAuth flow
  - Social connection status never updated during OAuth flow
  - Settings showed "Coming Soon" placeholder instead of real OAuth
root_cause_type: Architecture Pattern
resolution_type: Feature Implementation
---

# YouTube Direct Posting with Vercel `after()` Pattern

> **Update (2026-03-12):** Posting status/URLs are now stored in `content_output_posts` (not per-platform columns on `content_outputs`). The `after()` pattern still applies; treat DB column references below as legacy.

## Problem

Generated videos in A47 ended at a Download button. Users had to manually download, open YouTube Studio, fill metadata, and upload — breaking the content automation promise. The YouTube backend (OAuth + upload) was ~80% built but:

1. **Vercel incompatibility**: `post-video/route.ts` used `uploadToYoutube().catch(...)` fire-and-forget. Vercel terminates serverless functions after response is sent — the background Promise gets killed mid-upload.
2. **Security gaps**: No auth on any YouTube route, `user_id` from request body, credentials in git, no CSRF state.
3. **Missing UI integration**: OAuth flow was placeholder, no callback handler, no disconnect flow, no posting UI.

## Investigation

### Existing Code Audit

The existing YouTube routes at `/src/app/api/youtube/` had three files:
- `route.ts` — OAuth URL generation (read credentials from `credentials/youtube_secret.json`)
- `access-token/route.ts` — Token exchange (no auth, `user_id` from body)
- `post-video/route.ts` — Video upload (no auth, fire-and-forget, `user_id` from body)

All three used raw `createClient` from `@supabase/supabase-js` instead of `createServiceClient()`.

### Vercel Serverless Constraint

The critical issue: on Vercel, when a serverless function returns a response, the runtime kills the process. Any pending Promises (like a YouTube upload) are terminated mid-execution. This is documented in Vercel's serverless function lifecycle — there is no background execution after response.

**Prior art**: The `fire-and-forget-hero-image-generation.md` pattern worked because image generation is triggered via an external webhook (n8n) that runs on its own infrastructure. YouTube upload runs inside the serverless function itself.

## Solution

### 1. Vercel `after()` Pattern

Replace fire-and-forget with `after()` from `next/server`:

```typescript
import { after } from "next/server"

// In POST handler:
after(uploadToYoutube(userId, contentOutputId, title, description, privacy, tags, videoUrl))
return NextResponse.json({ message: "Video upload started!" })
```

`after()` extends the function lifetime past the response (up to the Vercel function timeout — 60s on Pro). The upload Promise runs to completion while the user gets an immediate response.

**Why this works for A47**: Typical videos are 30-90s duration, 20-50MB. YouTube upload of this size completes well within 60s.

### 2. Security Fixes (All 3 Routes)

Every route now:
- Checks authentication via `createClient()` + `supabase.auth.getUser()`
- Derives `user_id` from the authenticated session (never from request body)
- Uses `createServiceClient()` for storage/DB operations requiring RLS bypass
- Reads credentials from environment variables (`YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`)

OAuth flow adds CSRF protection:
```typescript
// Generate state
const state = randomBytes(32).toString("hex")
cookieStore.set("youtube_oauth_state", state, {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  maxAge: 600, // 10 minutes
  path: "/",
})

// Validate on callback
const savedState = cookieStore.get("youtube_oauth_state")?.value
if (!state || !savedState || state !== savedState) {
  return NextResponse.json({ error: "Invalid OAuth state" }, { status: 403 })
}
```

### 3. Upload Status Tracking

New columns on `content_outputs`:
```sql
ALTER TABLE content_outputs
  ADD COLUMN IF NOT EXISTS youtube_upload_status TEXT
    CHECK (youtube_upload_status IN ('uploading', 'completed', 'failed')),
  ADD COLUMN IF NOT EXISTS youtube_video_id TEXT,
  ADD COLUMN IF NOT EXISTS youtube_url TEXT;
```

The `after()` callback updates these columns on completion/failure. Frontend polls via the existing `useVideoPolling` hook (extended with YouTube fields).

### 4. Auto-Disconnect on Token Revocation

If YouTube API returns `invalid_grant` or `token has been expired or revoked`, the upload handler automatically marks the connection as disconnected:

```typescript
if (errorMsg.includes("invalid_grant") || errorMsg.includes("token has been expired or revoked")) {
  await serviceClient.from("social_connections")
    .update({ connected: false, connected_at: null })
    .eq("publisher_id", userId)
    .eq("platform", "youtube")
}
```

### 5. Complete UI Flow

- **Settings > Integrations**: Real OAuth flow (replaces "Coming Soon"), disconnect button
- **OAuth callback page**: `/dashboard/settings/youtube-callback` handles code exchange, errors, redirects
- **Step 7 button**: "Post to YouTube" appears when video is ready + YouTube is connected
- **Metadata modal**: Pre-filled title/description/tags from article+angle context, privacy selector (Unlisted default)
- **Polling**: Modal polls `content_outputs` for upload status (5s interval, 2 min timeout)

## Files Changed

| File | Change |
|------|--------|
| `/src/app/api/youtube/route.ts` | CSRF state, env vars, `createOAuthClient()` export |
| `/src/app/api/youtube/access-token/route.ts` | Auth, session user_id, state validation, social_connections upsert |
| `/src/app/api/youtube/post-video/route.ts` | Auth, `after()`, `/tmp/`, content_output_id lookup, status tracking |
| `/src/app/api/youtube/disconnect/route.ts` | NEW: Delete token + update social_connections |
| `/src/app/dashboard/settings/youtube-callback/page.tsx` | NEW: OAuth callback handler |
| `/src/components/settings/SocialConnectModal.tsx` | YouTube gets real OAuth, others keep placeholder |
| `/src/components/settings/SettingsForm.tsx` | Disconnect button, success toast, localConnections state |
| `/src/components/wizard/YouTubePostModal.tsx` | NEW: Metadata modal with pre-fill + polling |
| `/src/components/wizard/hooks/useYouTubeConnection.ts` | NEW: Connection status hook |
| `/src/components/wizard/hooks/useVideoPolling.ts` | Added YouTube fields to poll query |
| `/src/components/wizard/Step6GenerateContent.tsx` | YouTube button + modal integration |
| `/src/types/database.ts` | Added YouTube columns to ContentOutput |
| `/supabase/migrations/20260226_add_youtube_upload_columns.sql` | NEW: Migration |

## Prevention Strategies

### 1. Never Use Fire-and-Forget on Vercel

**Pattern**: Any background work after response must use `after()` from `next/server`:
```typescript
import { after } from "next/server"
after(asyncWork()) // Runs after response, within function timeout
return NextResponse.json({ ok: true })
```

If the work exceeds Vercel's function timeout (60s Pro, 10s Hobby), it must be offloaded to an external worker (like the VPS video worker).

### 2. Always Derive user_id from Session

**Never** accept `user_id` from request body or query params. Always:
```typescript
const supabase = await createClient()
const { data: { user } } = await supabase.auth.getUser()
if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
const userId = user.id
```

### 3. OAuth Flows Need CSRF State

Every OAuth redirect must include a random `state` parameter stored in an HTTP-only cookie and validated on callback. Without this, attackers can initiate OAuth flows on behalf of users.

### 4. Credentials in Environment Variables, Not Files

Never read secrets from files in the repo (`credentials/*.json`). Use environment variables set in Vercel dashboard. Files don't exist in serverless deployments and may be accidentally committed.

### 5. Track Async Operation Status in Database

For any fire-and-forget / `after()` pattern, store status in the database so the frontend can poll:
- Set status to `'uploading'` before starting
- Update to `'completed'` or `'failed'` in the `after()` callback
- Frontend polls on interval with timeout + graceful degradation message

## Related Documentation

- [Fire-and-Forget Hero Image Generation](fire-and-forget-hero-image-generation.md) — Similar pattern for hero images, but uses external webhook instead of `after()`
- [Publishers Table Column Mismatch](../logic-errors/publishers-table-column-mismatch-silent-failure.md) — `.eq('id', user.id)` gotcha applied in social_connections queries
- [Clip Acquisition YouTube Bot Detection](../integration-issues/clip-acquisition-youtube-bot-detection-pexels-schema-fix.md) — YouTube API patterns used in B-roll pipeline
- [Plan: YouTube Direct Posting](../../plans/2026-02-26-feat-youtube-direct-posting-plan.md) — Implementation plan with 5 phases
- [Brainstorm: YouTube Direct Posting](../../brainstorms/2026-02-26-youtube-direct-posting-brainstorm.md) — Design decisions and approach selection

## Key Takeaways

1. **Vercel `after()` is the correct replacement for fire-and-forget** in serverless functions. It runs after the response but within the function timeout.
2. **Social connections lifecycle** needs both connect AND disconnect flows, plus auto-disconnect on token revocation.
3. **Pre-filled metadata from existing context** (article + angle) avoids an extra AI call and gives users a good starting point they can edit.
4. **Polling pattern reuse**: Extending `useVideoPolling` with YouTube fields was simpler than creating a separate polling mechanism.
