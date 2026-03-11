---
status: complete
priority: p2
issue_id: "117"
tags:
  - code-review
  - performance
  - pr-93
dependencies: []
---

# callOpenRouterVision Retries Non-Retryable 4xx Errors

## Problem Statement

`callOpenRouterVision` retries all errors including 400/401/403, which will never succeed on retry. With large base64 image payloads (~5MB), each retry re-transmits the full payload, wasting 6+ seconds and bandwidth.

## Findings

- **Performance Oracle**: LOW severity but easy fix. Skip retries on 4xx client errors.

## Proposed Solutions

Add non-retryable status check:
```typescript
if (response.status >= 400 && response.status < 500) {
  throw new Error(`Non-retryable: ${response.status} - ${JSON.stringify(errorData)}`)
}
```
- **Effort**: Small (3 lines)
- **Risk**: Low

## Technical Details

**Affected files:**
- `src/lib/ai/openrouter.ts` (lines 394-434, retry loop)

## Acceptance Criteria

- [ ] 4xx errors do not trigger retries
- [ ] 5xx and network errors still retry

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-08 | Created from PR #93 review | Same pattern exists in callOpenRouter — could fix both |

## Resources

- PR #93: https://github.com/andreteow/a47-newsroom-platform-andre/pull/93
