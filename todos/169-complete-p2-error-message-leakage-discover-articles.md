---
status: pending
priority: p2
issue_id: "169"
tags: [code-review, security, podcast-merge]
---

# Error message leakage in discover-articles catch block

## Problem Statement

The catch block in discover-articles returns `error.message` directly to the client, which may leak internal implementation details (DB errors, API key references, etc.).

## Findings

- **Location**: `src/app/api/runs/[id]/discover-articles/route.ts:180-183`
- `const message = error instanceof Error ? error.message : 'Article discovery failed'`
- This pattern was flagged and fixed in multiple other routes (todos #017, #116, #119)

## Proposed Solutions

### Option A: Return generic error message
Replace with a generic "Article discovery failed" message, log the real error server-side only.

- **Effort**: Small (1 line change)
- **Risk**: None

## Acceptance Criteria

- [ ] Error response returns generic message, not internal error details
