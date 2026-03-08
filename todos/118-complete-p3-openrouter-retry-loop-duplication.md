---
status: complete
priority: p3
issue_id: "118"
tags:
  - code-review
  - quality
  - pr-93
dependencies: []
---

# callOpenRouter and callOpenRouterVision Share 90% Identical Retry Logic

## Problem Statement

`callOpenRouterVision` (lines 358-435) duplicates the retry loop, headers, error handling, and response parsing from `callOpenRouter` (lines 41-108). ~50 lines of identical code. The only difference is the message format.

## Findings

- **TypeScript Reviewer**: Medium. Could extract shared `callOpenRouterBase` helper.
- **Simplicity Reviewer**: Flagged same issue. Estimated ~50 LOC reduction.

## Proposed Solutions

Extract shared helper:
```typescript
async function callOpenRouterRaw(payload: object, timeout: number): Promise<any> {
  // shared retry loop, fetch, headers, response parsing
}
```
- **Effort**: Medium
- **Risk**: Low

## Technical Details

**Affected files:**
- `src/lib/ai/openrouter.ts`

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-08 | Created from PR #93 review | Follow-up refactor, not blocking |

## Resources

- PR #93: https://github.com/andreteow/a47-newsroom-platform-andre/pull/93
