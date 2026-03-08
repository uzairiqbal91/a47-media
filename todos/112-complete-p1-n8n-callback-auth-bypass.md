---
status: complete
priority: p1
issue_id: "112"
tags:
  - code-review
  - security
  - pr-93
dependencies: []
---

# n8n Callback Endpoint Auth Bypass When Secret Not Configured

## Problem Statement

The n8n callback endpoint (`/api/webhook/n8n-callback`) uses lenient auth that skips authentication entirely when `N8N_CALLBACK_SECRET` is not set. If this env var is accidentally unset in production, the endpoint is completely open — any attacker can overwrite `generated_image_urls` and inject arbitrary `sourceImageUrls` into `carousel_copy` for any `runId`. The endpoint uses `createServiceClient()` which bypasses RLS.

## Findings

- **Security Sentinel**: CRITICAL. Auth logic `if (expectedSecret && ...)` means no secret = no auth. Endpoint is publicly accessible, predictable path, documented payload format. Attacker can inject malicious image URLs, modify DB records for any run.
- **TypeScript Reviewer**: Medium. Acknowledged as documented in CLAUDE.md for "local dev" but dangerous if env var accidentally unset in production.
- **Learnings Researcher**: Known Pattern — previous todo #001 addressed a similar missing auth issue on webhook routes.

### Evidence

```typescript
// src/app/api/webhook/n8n-callback/route.ts:25
if (expectedSecret && authHeader !== `Bearer ${expectedSecret}`) {
  // When expectedSecret is falsy (not set), this ENTIRE check is skipped
```

## Proposed Solutions

### Option A: Gate lenient mode on NODE_ENV (Recommended)
```typescript
const isDev = process.env.NODE_ENV === 'development'
if (!isDev && (!expectedSecret || authHeader !== `Bearer ${expectedSecret}`)) {
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
}
if (isDev && expectedSecret && authHeader !== `Bearer ${expectedSecret}`) {
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
}
```
- **Pros**: Strict in production, lenient in dev
- **Cons**: Slightly more complex logic
- **Effort**: Small
- **Risk**: Low

### Option B: Always require secret, set it in .env.local for dev
```typescript
if (!expectedSecret || authHeader !== `Bearer ${expectedSecret}`) {
  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
}
```
- **Pros**: Simplest, most secure
- **Cons**: Breaks local dev without .env.local setup
- **Effort**: Small
- **Risk**: Low

### Option C: Add console.warn for missing secret in production
Keep lenient but warn loudly.
- **Pros**: No behavior change
- **Cons**: Still vulnerable if warning is missed
- **Effort**: Small
- **Risk**: Medium — doesn't actually fix the issue

## Recommended Action

## Technical Details

**Affected files:**
- `src/app/api/webhook/n8n-callback/route.ts` (line 25)

## Acceptance Criteria

- [ ] Endpoint rejects unauthenticated requests in production
- [ ] Endpoint still works in local dev
- [ ] Verify `N8N_CALLBACK_SECRET` is set in Vercel production env vars

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-08 | Created from PR #93 review | Security sentinel flagged as CRITICAL |

## Resources

- PR #93: https://github.com/andreteow/a47-newsroom-platform-andre/pull/93
- Previous related todo: #001 (n8n webhook missing auth)
