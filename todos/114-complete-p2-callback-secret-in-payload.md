---
status: complete
priority: p2
issue_id: "114"
tags:
  - code-review
  - security
  - pr-93
dependencies: []
---

# Callback Secret Sent in Webhook Payload to n8n

## Problem Statement

The `N8N_CALLBACK_SECRET` is transmitted in the outbound payload to the n8n webhook URL. If n8n logs incoming payloads (default behavior), the secret is persisted in n8n execution logs. Also, the `callbackUrl` is derived from the client-controlled `origin` header.

## Findings

- **Security Sentinel**: HIGH. Secret exposed in transit and in n8n logs. `callbackUrl` from `origin` header could be spoofed (mitigated by Supabase auth on the route).

### Evidence

```typescript
// src/app/api/webhook/n8n-images/route.ts:50,58
const callbackSecret = process.env.N8N_CALLBACK_SECRET || ''
body: JSON.stringify({ ...payload, callbackUrl, callbackSecret })
```

## Proposed Solutions

### Option A: Hardcode callbackUrl from env var (Recommended)
```typescript
const callbackUrl = `${process.env.NEXT_PUBLIC_SITE_URL}/api/webhook/n8n-callback`
```
- **Pros**: Eliminates origin header spoofing
- **Cons**: Requires env var to be set
- **Effort**: Small
- **Risk**: Low

### Option B: Pre-configure shared secret in both systems
Store the secret independently in both Vercel and n8n env vars. Don't send it per-request.
- **Pros**: Secret never transmitted
- **Cons**: Requires n8n workflow modification
- **Effort**: Medium
- **Risk**: Low

## Technical Details

**Affected files:**
- `src/app/api/webhook/n8n-images/route.ts` (lines 48-58)

## Acceptance Criteria

- [ ] `callbackUrl` derived from server-side env var, not client headers
- [ ] n8n webhook URL uses HTTPS
- [ ] Consider removing secret from payload if n8n can use pre-configured secret

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-08 | Created from PR #93 review | |

## Resources

- PR #93: https://github.com/andreteow/a47-newsroom-platform-andre/pull/93
