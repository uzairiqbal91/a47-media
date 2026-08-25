---
title: "PR #117 Code Review: OAuth Token Migration + Social Posting Fixes"
category: code-review
date: 2026-03-15
tags: [oauth, token-migration, linkedin, x-twitter, tiktok, facebook, security, pkce, social-posting]
modules: [src/lib/social, src/app/api/linkedin, src/app/api/x, src/app/api/facebook, src/app/api/tiktok, src/app/api/instagram, src/app/api/youtube]
severity: p1
pr: 117
---

# PR #117 Code Review: OAuth Token Migration + Social Posting Fixes

## Problem

PR #117 (contributor fork) migrated OAuth tokens from `videos` bucket to a new `oauth_tokens` private bucket, updated X media upload to API v2, simplified LinkedIn OAuth, and restructured the posting registry. Multi-agent review (7 agents) found 2 P1 and 6 P2 issues.

## Root Cause

1. **No token migration fallback** — Code switched all 18 routes to read from `oauth_tokens` but existing tokens remained in `videos`. Every existing social connection would break on deploy.
2. **Credential leakage** — Debug `console.log(token_data)` in Facebook post-video logged full OAuth tokens to Vercel production logs.
3. **PKCE removal** — LinkedIn OAuth dropped PKCE (code_verifier/code_challenge), relying solely on client_secret. PKCE provides defense-in-depth even for server-side flows.
4. **Error message leakage** — Facebook/TikTok OAuth routes returned raw `(err as Error).message` to clients.
5. **Missing guards** — X video upload had no file size limit (memory exhaustion risk) and no `video_status` check (could upload incomplete videos).
6. **Unit mismatch** — TikTok `expires_at` stored in milliseconds vs seconds (all other platforms use seconds).
7. **Type safety** — `Record<string, any>` in X tweet body.

## Solution

### P1: Dual-read token fallback (`oauth-tokens-storage.ts`)

Added `downloadTokenData()` helper that tries `oauth_tokens` first, falls back to `videos`:

```typescript
export async function downloadTokenData(
  serviceClient: SupabaseClient,
  userId: string,
  platform: string
): Promise<Record<string, unknown>> {
  const path = `${userId}/${platform}/token.json`
  const { data, error } = await serviceClient.storage
    .from(OAUTH_TOKENS_BUCKET).download(path)
  if (!error && data) return JSON.parse(await data.text())

  // Fallback to legacy bucket for pre-migration tokens
  const { data: legacyData, error: legacyError } = await serviceClient.storage
    .from("videos").download(path)
  if (legacyError || !legacyData) throw new Error(`Token download failed...`)
  return JSON.parse(await legacyData.text())
}
```

Refactored all 18 token-downloading routes to use this helper.

### P1: Remove credential leakage

Deleted: `console.log("[Facebook Upload] Token scopes:", token_data) // check what's in here`

### P2: Restore PKCE + client_secret (LinkedIn)

Restored `code_verifier`/`code_challenge` generation in `/api/linkedin/route.ts` and `code_verifier` in token exchange in `/api/linkedin/access-token/route.ts`, alongside `client_secret`. Both mechanisms complement each other.

### P2: Generic error messages

```typescript
// Before (leaks internals)
return NextResponse.json({ error: `Authentication failed: ${(err as Error).message}` }, ...)
// After
return NextResponse.json({ error: "Authentication failed. Please try again." }, ...)
```

### P2: Video guards (X post-video)

```typescript
// File size guard
const MAX_VIDEO_SIZE = 150 * 1024 * 1024
if (file_size > MAX_VIDEO_SIZE) throw new Error("Video exceeds maximum upload size for X (150MB)")

// Status check
if (video_url && video_status !== "completed") {
  return NextResponse.json({ error: "Video is not ready for posting" }, { status: 400 })
}
```

### P2: TikTok expires_at fix

```typescript
// Before (milliseconds — never appears expired)
const expiresAt = Date.now() + (tokenData.expires_in || 86400) * 1000
// After (seconds — matches all other platforms)
const expiresAt = Math.floor(Date.now() / 1000) + (tokenData.expires_in || 86400)
```

## Prevention

- **Token bucket migrations**: Always implement dual-read fallback before switching bucket names. Never assume existing data has been copied.
- **Debug logging**: Never log token/credential objects. Use structured logging with explicit field selection.
- **OAuth security**: Use PKCE alongside client_secret for defense-in-depth, even on server-side flows (OAuth 2.1 recommendation).
- **Error responses**: Always return generic messages to clients. Log raw errors server-side only. Use `sanitizeErrorForUser()` from `post-helpers.ts`.
- **Unit consistency**: All `expires_at` values should use Unix seconds. Audit new OAuth integrations for timestamp unit consistency.

## Related

- [PR #116 code review fixes](./social-posting-pr116-code-review-fixes.md) — Same contributor, same module, similar patterns
- [PR #114 code review fixes](./social-posting-pr114-code-review-fixes.md) — Established `post-helpers.ts` shared utilities
- [Social media IDOR hardening](../security-issues/social-media-posting-idor-cross-platform-hardening.md) — Security patterns for all posting routes
