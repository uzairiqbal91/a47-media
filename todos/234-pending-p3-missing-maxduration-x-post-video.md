---
status: pending
priority: p3
issue_id: "234"
tags: [code-review, reliability, pr-114]
dependencies: []
---

# Missing maxDuration Export on X post-video Route

## Problem Statement
`src/app/api/x/post-video/route.ts` has no `maxDuration` export. Vercel will use the default timeout, which can kill video uploads mid-stream.

## Proposed Solutions
Add `export const maxDuration = 300` to the route file.

## Acceptance Criteria
- [ ] `maxDuration` exported from X post-video route

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #114 security review | |
