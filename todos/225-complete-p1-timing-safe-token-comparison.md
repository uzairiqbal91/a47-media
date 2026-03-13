---
status: complete
priority: p1
issue_id: "225"
tags: [code-review, ai-videos, security, webhook]
dependencies: []
---

# Webhook Token Comparison Not Timing-Safe

## Problem Statement

`src/app/api/webhook/byteplus-video/route.ts` line 27 uses `!==` for token comparison, which is vulnerable to timing attacks.

## Proposed Solutions

Replace with `crypto.timingSafeEqual`:
```typescript
import { timingSafeEqual } from 'crypto'
function safeCompare(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a), Buffer.from(b))
}
```

- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria

- [ ] Token comparison uses `timingSafeEqual`
