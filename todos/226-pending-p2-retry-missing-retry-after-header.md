---
status: pending
priority: p2
issue_id: "226"
tags: [code-review, ai-videos, performance, scaling]
dependencies: []
---

# Retry Logic Ignores Retry-After Header

## Problem Statement

`src/lib/ai/ai-video-providers.ts` retry logic uses fixed 1s/2s/4s backoff but ignores the `Retry-After` header from 429 responses. At 600 concurrent users, short backoff creates a thundering herd against BytePlus API.

## Proposed Solutions

Parse `Retry-After` header and use it when present:
```typescript
const retryAfter = res.headers.get('retry-after')
const delay = retryAfter
  ? parseInt(retryAfter, 10) * 1000
  : SUBMIT_BASE_DELAY_MS * Math.pow(2, attempt - 1)
```

- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria

- [ ] `Retry-After` header respected when present
- [ ] Fallback to exponential backoff when header absent
