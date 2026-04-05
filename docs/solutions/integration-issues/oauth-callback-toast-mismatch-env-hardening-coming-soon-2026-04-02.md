---
title: "OAuth callback toast platform mismatch, env var hardening, and coming-soon UI guard"
date: 2026-04-02
category: integration-issues
module: Social Integrations
problem_type: logic_error
component: authentication
symptoms:
  - "Facebook/TikTok OAuth callbacks show 'YouTube connected successfully!' toast"
  - "Facebook OAuth fails silently when env vars contain trailing whitespace or newlines"
  - "Users can attempt to connect Facebook/Instagram integrations that are not production-ready"
root_cause: logic_error
resolution_type: code_fix
severity: high
tags:
  - oauth
  - facebook
  - instagram
  - toast
  - env-var-validation
  - coming-soon
  - integration-hardening
---

# OAuth callback toast platform mismatch, env var hardening, and coming-soon UI guard

## Problem

Three integration issues in the social platform OAuth flow: (1) hardcoded "YouTube" toast messages shown for all platforms, (2) unvalidated Facebook/Meta OAuth environment variables with non-null assertions, and (3) no UI guard preventing users from connecting unfinished Facebook/Instagram integrations.

## Symptoms

- Users connecting Facebook or TikTok via OAuth saw "YouTube connected successfully!" in the toast notification
- Facebook OAuth failures produced generic "Failed to get access token" errors instead of diagnostic messages when env vars contained whitespace
- Facebook and Instagram appeared fully connectable in the Integrations settings tab despite not being production-ready

## What Didn't Work

These issues were discovered during structured code review of PR #169 (originally focused on the "coming soon" UI guard). The hardcoded toast bug was not caught during the original multi-platform OAuth implementation — it was a copy-paste artifact from when only YouTube OAuth existed. The `endpointMap` was correctly extended for new platforms, but the toast messages were never parameterized.

## Solution

### Fix 1: Dynamic toast messages

The `pendingPlatform` variable and `displayName` lookup were moved **before** the `try` block so the `catch` block can reference them.

```typescript
// BEFORE — hardcoded "YouTube" for all platforms
try {
  const pendingPlatform = sessionStorage.getItem('oauth_pending_platform') || 'youtube'
  // ... OAuth exchange ...
  if (res.ok) {
    toast.success('YouTube connected successfully!')
  } else {
    toast.error('YouTube connection failed. Please try again.')
  }
} catch {
  toast.error('YouTube connection failed. Please try again.')
}

// AFTER — platform-aware messages
const pendingPlatform = sessionStorage.getItem('oauth_pending_platform') || 'youtube'
const displayName = platformNames[pendingPlatform] ?? pendingPlatform
try {
  // ... OAuth exchange ...
  if (res.ok) {
    toast.success(`${displayName} connected successfully!`)
  } else {
    toast.error(`${displayName} connection failed. Please try again.`)
  }
} catch {
  toast.error(`${displayName} connection failed. Please try again.`)
}
```

**File:** `src/components/settings/IntegrationsTab.tsx`

### Fix 2: Env var validation with trim + numeric format check

Replaced `process.env.X!` non-null assertions with validated local variables.

```typescript
// BEFORE — non-null assertions, no validation
const tokenParams = new URLSearchParams({
  client_id: process.env.FACEBOOK_APP_ID!,
  client_secret: process.env.FACEBOOK_APP_SECRET!,
  redirect_uri: process.env.FACEBOOK_REDIRECT_URI!,
  code,
})

// AFTER — trim + null check + format validation
const facebookAppId = process.env.FACEBOOK_APP_ID?.trim()
const facebookAppSecret = process.env.FACEBOOK_APP_SECRET?.trim()
const facebookRedirectUri = process.env.FACEBOOK_REDIRECT_URI?.trim()
const metaAppId = process.env.META_APP_ID?.trim()
const metaAppSecret = process.env.META_APP_SECRET?.trim()

if (!facebookAppId || !facebookAppSecret || !facebookRedirectUri || !metaAppId || !metaAppSecret) {
  return NextResponse.json({ error: "Facebook OAuth credentials not configured" }, { status: 500 })
}
if (!/^\d+$/.test(facebookAppId) || !/^\d+$/.test(metaAppId)) {
  return NextResponse.json({ error: "Facebook/Meta App ID is invalid (check for whitespace/newlines)" }, { status: 500 })
}
```

**Files:** `src/app/api/facebook/access-token/route.ts`, `src/app/api/facebook/route.ts`

### Fix 3: Coming-soon UI guard

Module-level constant (not inside component body — avoids Set recreation on every render).

```typescript
const COMING_SOON_PLATFORMS = new Set(['facebook', 'instagram'])

// In render loop:
const isComingSoon = COMING_SOON_PLATFORMS.has(platform.id)
// Shows "Coming soon" badge, disables Connect button, changes variant to outline
```

**File:** `src/components/settings/IntegrationsTab.tsx`

## Why This Works

**Toast fix:** The `platformNames` map (already defined for the connected-success redirect handler) provides display names for all platforms. By looking up `pendingPlatform` from sessionStorage and computing `displayName` before the `try` block, all three message paths (success, error, catch) use the correct platform name.

**Env var fix:** `.trim()` removes whitespace/newlines that cause silent OAuth failures (Facebook API rejects malformed credentials without helpful error messages). The numeric regex (`/^\d+$/`) validates that App IDs are well-formed before they reach API calls. Explicit 500 responses with diagnostic messages replace silent failures.

**UI guard:** Client-side `COMING_SOON_PLATFORMS` Set disables the Connect button and shows a badge for platforms not yet production-ready. This is intentionally client-side only — the backend routes still have proper auth checks, and the guard's purpose is preventing accidental user confusion, not security enforcement.

## Prevention

1. **Parameterize user-facing strings when adding new platforms** — When extending multi-platform handlers, always use a name lookup map. Never hardcode platform names in toast/error messages.

2. **Use validated env vars, not non-null assertions** — Replace `process.env.X!` with `.trim()` + null check + format validation. Facebook/Meta App IDs are always numeric; validate with `/^\d+$/`.

3. **Gate unfinished integrations before they reach the UI** — Add new platforms to `COMING_SOON_PLATFORMS` until the integration is production-tested. Remove from the set when ready.

4. **Scope variables for error handlers** — When a variable is needed in both `try` and `catch` blocks, declare it before `try`. Variables declared inside `try` are not accessible in `catch`.

## Related Issues

- [Facebook API Security Hardening](facebook-api-security-hardening-and-ui-integration.md) — Original Facebook OAuth architecture (PR #65)
- [Env Var Naming Mismatch & Vercel Drift](env-var-naming-mismatch-vercel-drift.md) — Comprehensive env var validation patterns
- [Social Media Posting IDOR Hardening](../security-issues/social-media-posting-idor-cross-platform-hardening.md) — Cross-platform auth/ownership patterns
