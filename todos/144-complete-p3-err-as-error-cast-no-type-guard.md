---
status: pending
priority: p3
issue_id: "144"
tags: [code-review, quality, typescript]
dependencies: []
---

# Repeated (err as Error) Cast Without Type Guard

## Problem Statement

The YouTube post-video route casts `(err as Error)` 6+ times without verifying the caught value is actually an Error. If a library throws a string or object, `.message` could be `undefined` and `.toLowerCase()` would throw a secondary unhandled error.

## Findings

- **Source**: TypeScript Reviewer
- **File**: `src/app/api/youtube/post-video/route.ts`

## Proposed Solutions

### Option A: Extract getErrorMessage helper
```typescript
function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message
  return String(err)
}
```
- **Effort**: Small | **Risk**: Low

## Acceptance Criteria
- [ ] All catch blocks use type-safe error message extraction

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-10 | Created from PR #97 code review | |
