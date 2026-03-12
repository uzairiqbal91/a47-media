---
status: pending
priority: p2
issue_id: "223"
tags: [code-review, ai-videos, webhook, typescript]
dependencies: []
---

# Webhook Payload Uses `as` Type Assertions Instead of Runtime Validation

## Problem Statement

`src/app/api/webhook/byteplus-video/route.ts` lines 39-41 use `as` casts on unvalidated external JSON:
```typescript
const taskId = body.id as string | undefined
const status = body.status as string | undefined
```
If BytePlus sends `id` as a number, the `as string` cast silently passes through with a number value typed as string.

## Proposed Solutions

Replace with runtime type checks:
```typescript
const taskId = typeof body.id === 'string' ? body.id : undefined
const status = typeof body.status === 'string' ? body.status : undefined
```

- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria

- [ ] All webhook payload fields validated at runtime, not via `as` casts
