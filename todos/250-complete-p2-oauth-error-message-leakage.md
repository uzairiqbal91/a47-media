---
status: pending
priority: p2
issue_id: 250
tags: [code-review, security, social-posting]
dependencies: []
---

# OAuth Error Messages Leak Internal Details to Client

## Problem Statement

Facebook and TikTok OAuth routes return `(err as Error).message` directly to clients, potentially exposing internal API error details, storage paths, or token information. LinkedIn correctly uses a generic message.

## Findings

- **Security reviewer**: HIGH (H2) — error message leakage
- **Learnings researcher**: PR #114 established `sanitizeErrorForUser()` pattern in `post-helpers.ts`
- Affected files:
  - `src/app/api/facebook/access-token/route.ts` line 144
  - `src/app/api/tiktok/access-token/route.ts` line 102

## Proposed Solutions

### Option A: Use generic error messages (recommended)
Return `"Authentication failed. Please try again."` like LinkedIn does.
- **Effort**: Trivial
- **Risk**: None

## Acceptance Criteria

- [ ] All OAuth routes return generic error messages to clients
- [ ] Raw errors logged server-side only

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #117 code review | Matches pattern from PR #114 code review |
