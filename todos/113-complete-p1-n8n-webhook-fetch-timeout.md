---
status: complete
priority: p1
issue_id: "113"
tags:
  - code-review
  - performance
  - pr-93
dependencies: []
---

# n8n Webhook Fetch Missing Timeout — Can Block Vercel Function Indefinitely

## Problem Statement

The `n8n-images` route changed from fire-and-forget to `await fetch()` to prevent Vercel from killing the function before n8n receives the payload. However, the fetch has no timeout. If n8n is slow or unresponsive, the Vercel function blocks indefinitely until Vercel's own function timeout (60s default) kills it, wasting a serverless execution slot.

## Findings

- **Performance Oracle**: Medium. n8n should acknowledge quickly (webhook receipt, not image generation). Without a timeout, the function occupies a slot for up to 60s on failure. Multiple concurrent users could exhaust Vercel function limits.

### Evidence

```typescript
// src/app/api/webhook/n8n-images/route.ts:54
const n8nResponse = await fetch(N8N_GRAPHIC_WEBHOOK_URL, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ ...payload, callbackUrl, callbackSecret }),
  // NO timeout signal
})
```

## Proposed Solutions

### Option A: Add AbortSignal.timeout (Recommended)
```typescript
const n8nResponse = await fetch(N8N_GRAPHIC_WEBHOOK_URL, {
  // ...existing config...
  signal: AbortSignal.timeout(15_000), // 15s for webhook acknowledgment
})
```
- **Pros**: 1-line fix, clear semantics
- **Cons**: None
- **Effort**: Small (1 line)
- **Risk**: Low

## Recommended Action

## Technical Details

**Affected files:**
- `src/app/api/webhook/n8n-images/route.ts` (line 54)

## Acceptance Criteria

- [ ] Fetch to n8n has a timeout (15s recommended)
- [ ] Timeout errors are caught and return a meaningful error to the client

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-08 | Created from PR #93 review | Performance oracle flagged as blocking |

## Resources

- PR #93: https://github.com/andreteow/a47-newsroom-platform-andre/pull/93
