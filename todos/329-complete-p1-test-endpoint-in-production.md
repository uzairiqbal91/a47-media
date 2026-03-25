---
status: pending
priority: p1
issue_id: "329"
tags: [code-review, security]
dependencies: []
---

# Test Endpoint `/api/test/tos-upload` Ships to Production

## Problem Statement

`/api/test/tos-upload/route.ts` is marked "TEMPORARY -- remove before production deployment" but has no production guard. Since `main` auto-deploys to production, any authenticated user can upload arbitrary files to TOS storage at `test/{userId}` paths.

## Findings

- **Security Sentinel**: Rated HIGH. No `VERCEL_ENV` guard unlike `stress-test-status`.
- **Architecture Strategist**: Confirmed violation. Recommended removal or environment guard.

## Proposed Solutions

### Option A: Delete the file (Recommended)
- Remove `src/app/api/test/tos-upload/route.ts` entirely
- **Effort**: Small (~2 min)

### Option B: Add production guard
- Add `if (process.env.VERCEL_ENV === 'production') return 404` like stress-test-status
- **Effort**: Small (~5 min)

## Recommended Action

Option A — the file is explicitly temporary.

## Technical Details

- **File**: `src/app/api/test/tos-upload/route.ts`

## Acceptance Criteria

- [ ] Endpoint is not accessible in production

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-20 | Created from PR #134 code review | |
