---
title: Facebook API Routes Missing Authentication, CSRF Protection, and UI Integration
category: integration-issues
severity: critical
component: Social Media Integration (Facebook API)
tags:
  - facebook
  - oauth
  - csrf
  - authentication
  - social-media
  - api-security
  - session-management
  - vercel-after
  - fire-and-forget
date_resolved: 2026-03-01
symptoms:
  - Routes accepted user_id from request body instead of deriving from authenticated session
  - OAuth state parameter generated but never validated on callback
  - No UI integration for Facebook connection workflow
  - Video uploads were synchronous, vulnerable to Vercel 60s timeout
  - No database tracking of upload status or connection state
  - Using outdated Graph API v19.0 instead of v22.0
  - Raw Supabase client instantiation instead of project's service client pattern
root_cause: Facebook OAuth and video upload routes were implemented without following the project's established 5-layer authentication, CSRF validation, and social media integration architecture pattern used for YouTube and TikTok
---

# Facebook API Routes — Security Hardening & Full UI Integration

> **Update (2026-03-12):** Posting status/URLs are now stored in `content_output_posts` (not per-platform columns on `content_outputs`). This document describes the original rollout and security patterns; treat the DB column references as legacy.

## Problem

PR #65 introduced 3 Facebook API routes (`route.ts`, `access-token/route.ts`, `post-video/route.ts`) with critical security gaps and incomplete infrastructure. Routes accepted `user_id` from the request body without session validation, lacked CSRF protection for the OAuth flow, used the raw Supabase client instead of the project's `createServiceClient()`, and had no mechanism for async upload handling. The implementation was missing the entire UI layer (callback page, post modal, connection hook, Settings wiring) and had no database columns for tracking upload status — all of which the YouTube and TikTok integrations already had.

## Root Cause

The initial implementation followed a naive OAuth pattern without studying the established YouTube/TikTok social posting architecture in the codebase. It assumed synchronous upload would work on Vercel (it times out at 60s), missed the requirement to store social connection state in the `social_connections` table, and lacked the fire-and-forget `after()` pattern that enables long-running operations within serverless request boundaries.

## Solution

**16 files changed** (+1,512 / -174 lines) across 4 phases:

### Phase 1: Security Hardening (3 existing routes rewritten)

**`/api/facebook/route.ts`** — OAuth initiation with CSRF cookie:
```typescript
// Session auth — derive user from session, never from request body
const supabase = await createClient()
const { data: { user } } = await supabase.auth.getUser()
if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

// CSRF state in HttpOnly cookie (600s TTL, secure, samesite=lax)
const state = randomBytes(32).toString("hex")
const cookieStore = await cookies()
cookieStore.set("facebook_oauth_state", state, {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  maxAge: 600,
  path: "/",
})

// Graph API v22.0 (upgraded from v19.0)
const auth_url = `https://www.facebook.com/v22.0/dialog/oauth?${params.toString()}`
```

**`/api/facebook/access-token/route.ts`** — Token exchange with CSRF validation + scope verification:
```typescript
// 1. Validate CSRF state from HttpOnly cookie
const cookieStore = await cookies()
const savedState = cookieStore.get("facebook_oauth_state")?.value
if (!savedState || savedState !== state) {
  return NextResponse.json({ error: "Invalid state" }, { status: 403 })
}
cookieStore.delete("facebook_oauth_state") // One-time use

// 2. Verify scopes via debug_token endpoint
const debugRes = await fetch(
  `https://graph.facebook.com/v22.0/debug_token?input_token=${accessToken}&access_token=${appId}|${appSecret}`
)
const { data: debugData } = await debugRes.json()
if (!debugData.scopes?.includes("publish_video")) {
  return NextResponse.json({ error: "Missing publish_video permission" }, { status: 403 })
}

// 3. Upsert social_connections via createServiceClient()
const serviceClient = createServiceClient()
await serviceClient.from("social_connections").upsert({
  publisher_id: user.id,
  platform: "facebook",
  connected: true,
  connected_at: new Date().toISOString(),
}, { onConflict: "publisher_id,platform" })
```

**`/api/facebook/post-video/route.ts`** — Fire-and-forget with `after()`:
```typescript
// Session auth + content_output_id lookup from DB (not video_url from body)
const { data: output } = await serviceClient
  .from("content_outputs")
  .select("video_url")
  .eq("id", content_output_id)
  .single()

// Set uploading status before after()
await serviceClient.from("content_outputs").update({
  facebook_upload_status: "uploading",
}).eq("id", content_output_id)

// Fire-and-forget — response returns immediately, upload runs in background
after(async () => {
  try {
    // 3-phase resumable upload: start → transfer → finish
    // ... upload logic ...
    await serviceClient.from("content_outputs").update({
      facebook_upload_status: "completed",
      facebook_video_id: videoId,
      facebook_url: `https://www.facebook.com/${targetId}/videos/${videoId}/`,
    }).eq("id", content_output_id)
  } catch (err) {
    // Auto-disconnect on auth errors
    if (err.type === "OAuthException" || err.code === 190) {
      await serviceClient.from("social_connections").update({
        connected: false,
      }).eq("publisher_id", user.id).eq("platform", "facebook")
    }
    await serviceClient.from("content_outputs").update({
      facebook_upload_status: "failed",
    }).eq("id", content_output_id)
  }
})
return NextResponse.json({ ok: true })
```

### Phase 2: Backend Infrastructure

- **DB migration**: Added `facebook_upload_status`, `facebook_video_id`, `facebook_url` columns to `content_outputs`
- **Disconnect route**: Auth check, best-effort token revocation via `DELETE graph.facebook.com/v22.0/{userId}/permissions`, delete token from Storage, update `social_connections`
- **Pages helper route**: Reads stored token, returns `{ pages: [{ page_id, page_name, category }] }`
- **TypeScript types**: Added Facebook columns to `ContentOutput` interface

### Phase 3: Frontend Infrastructure

- **OAuth callback page** at `/dashboard/settings/facebook-callback` — loading/success/error state machine
- **`useFacebookConnection` hook** — queries `social_connections` for Facebook connection status
- **`SocialConnectModal`** — Facebook branch with OAuth flow (brand color `#1877F2`)
- **`SettingsForm`** — added `facebook: 'Facebook'` to platformNames map

### Phase 4: Post Flow

- **`FacebookPostModal`** — page/personal target selector, title (100 chars), description (5000 chars), 5s/24-poll pattern
- **Step6GenerateContent** — "Post to Facebook" button wired with connection check and posted state
- **`useVideoPolling`** — extended with `facebook_upload_status`, `facebook_video_id`, `facebook_url` fields

## Key Patterns

### 1. Session Auth (Never Trust Request Body)
```typescript
// WRONG (PR #65)
const { user_id } = await req.json()

// CORRECT
const { data: { user } } = await supabase.auth.getUser()
```

### 2. CSRF via HttpOnly Cookie
```typescript
// Set on OAuth initiation
cookieStore.set("facebook_oauth_state", state, { httpOnly: true, secure: true, sameSite: "lax", maxAge: 600 })

// Validate on callback, then delete
if (savedState !== state) throw new Error("CSRF validation failed")
cookieStore.delete("facebook_oauth_state")
```

### 3. Fire-and-Forget via `after()`
```typescript
import { after } from "next/server"
// Set status before after(), update inside after(), return 200 immediately
after(async () => { /* long-running upload */ })
return NextResponse.json({ ok: true })
```

### 4. Auto-Disconnect on Auth Errors
```typescript
if (err.type === "OAuthException" || err.code === 190) {
  await serviceClient.from("social_connections")
    .update({ connected: false })
    .eq("publisher_id", user.id).eq("platform", "facebook")
}
```

## Prevention Strategies

### Code Review Checklist for Social Platform PRs

**Security (non-negotiable):**
- [ ] All routes derive `user_id` from `supabase.auth.getUser()` session — never from request body
- [ ] OAuth flow stores CSRF state in HttpOnly cookie and validates on callback
- [ ] All routes use `createServiceClient()` for RLS bypass operations
- [ ] No tokens logged or exposed in error responses
- [ ] Platform API version is current and documented

**Architecture (5-layer pattern):**
- [ ] OAuth routes: `route.ts` (auth URL), `access-token/route.ts` (exchange), `disconnect/route.ts` (cleanup)
- [ ] `social_connections` upsert on successful token exchange
- [ ] DB migration for status tracking columns on `content_outputs`
- [ ] Callback page at `/dashboard/settings/{platform}-callback`
- [ ] Connection hook: `use{Platform}Connection`
- [ ] Post modal: `{Platform}PostModal` with polling
- [ ] `useVideoPolling` extended with platform's status fields
- [ ] `SocialConnectModal` branch for the platform
- [ ] `SettingsForm` platformNames entry

**Vercel compatibility:**
- [ ] Long-running uploads use `after()` from `next/server` — never synchronous
- [ ] Status tracking columns enable frontend polling
- [ ] Auto-disconnect on auth errors prevents stuck states

### Checklist for Next Social Platform (Instagram, LinkedIn, etc.)

1. Study YouTube (`/api/youtube/`) and TikTok (`/api/tiktok/`) implementations
2. Create 4 API routes following the exact same pattern
3. Add DB migration for `{platform}_upload_status`, `{platform}_video_id`, `{platform}_url`
4. Create callback page, connection hook, post modal
5. Wire into Step6GenerateContent and useVideoPolling
6. Add to SocialConnectModal and SettingsForm
7. Run `npm run build` to verify TypeScript

## Related Documentation

- [YouTube direct posting architecture](../architecture-decisions/youtube-direct-posting-vercel-after-pattern.md) — foundational `after()` + CSRF + polling pattern
- [TikTok direct posting architecture](../architecture-decisions/tiktok-direct-posting-vercel-after-pattern.md) — platform adaptation guide (chunked upload, token rotation, AI disclosure)
- [Security: auth guards and error sanitization](../security-issues/inconsistent-error-sanitization-and-auth-guards.md) — auth guard patterns for all API routes
- [Facebook brainstorm](../../brainstorms/2026-03-01-facebook-direct-posting-brainstorm.md) — design decisions (page + personal posting, v22.0, auto-disconnect, dual storage)
- [Facebook implementation plan](../../plans/2026-03-01-feat-facebook-direct-posting-plan.md) — 4-phase plan with file inventory
- [YouTube brainstorm](../../brainstorms/2026-02-26-youtube-direct-posting-brainstorm.md) — original YouTube integration design
- [TikTok brainstorm](../../brainstorms/2026-02-26-tiktok-direct-posting-brainstorm.md) — TikTok-specific adaptation decisions
