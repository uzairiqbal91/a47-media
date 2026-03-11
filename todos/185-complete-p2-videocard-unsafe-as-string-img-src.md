---
status: complete
priority: p2
issue_id: 185
tags: [code-review, pr-104, type-safety, security, ai-videos]
dependencies: []
---

# VideoCard Unsafe `as string` Cast on img src

## Problem Statement

`VideoCard.tsx` lines 199 and 206 render `video.options.firstFrameUrl as string` and `video.options.lastFrameUrl as string` directly into `<img src>`. The `options` column is `Record<string, unknown>` — the `as string` cast silences TypeScript without runtime validation. If the value is undefined, null, or a non-string, it passes through to the DOM.

Additionally, there is no URL validation — if a future code path writes untrusted URLs to the options column, this becomes a tracking pixel / stored XSS vector.

## Findings

- TypeScript Reviewer: Use runtime type guard `typeof url === 'string'` instead of `as string` cast.
- Security Sentinel: No write path currently exists for these fields, but no defense-in-depth against future writes.

## Proposed Solutions

### Option A: Runtime type guard (Recommended)
```tsx
const firstFrameUrl = typeof video.options?.firstFrameUrl === 'string' ? video.options.firstFrameUrl : null
const lastFrameUrl = typeof video.options?.lastFrameUrl === 'string' ? video.options.lastFrameUrl : null
```
Then conditionally render based on these validated values.
- **Effort**: Small | **Risk**: None

## Acceptance Criteria
- [ ] No `as string` casts on img src attributes
- [ ] Runtime type check before rendering URL

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-11 | Created from PR #104 review | |
