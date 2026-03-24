---
status: pending
priority: p2
issue_id: "242"
tags: [code-review, security, social-posting, pr-116]
dependencies: []
---

# OAuth and disconnect routes leak raw error messages to clients

## Problem Statement

Multiple OAuth and disconnect routes return raw `(err as Error).message` to clients, which can leak internal details (Supabase error codes, stack traces, API responses). The post routes properly use `sanitizeErrorForUser()` via `handlePostFailure()`, but OAuth/disconnect routes do not.

Affected files:
- `src/app/api/linkedin/disconnect/route.ts` line 33
- `src/app/api/x/disconnect/route.ts` line 68
- `src/app/api/facebook/disconnect/route.ts` line 57
- `src/app/api/linkedin/route.ts` line 44
- `src/app/api/x/access-token/route.ts` line 106
- `src/app/api/linkedin/access-token/route.ts` line 111

## Proposed Solution

Replace raw error messages with generic client-facing messages. Log raw errors server-side only.

- **Effort**: Small (30 min across 6 files)

## Acceptance Criteria
- [ ] No raw error messages returned to clients in OAuth/disconnect routes
- [ ] Errors logged server-side with full detail

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #116 code review | |
