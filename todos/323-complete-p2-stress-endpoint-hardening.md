---
status: complete
priority: p2
issue_id: 323
tags: [code-review, security, architecture, pr-131]
dependencies: []
---

# Stress-Test-Status Endpoint Hardening (4 Issues)

## Problem Statement

The new `/api/stress-test-status` endpoint has several security and architecture issues that should be addressed before the stress test.

## Findings

### Issue 1: Token in query parameter exposes secret in logs
- **Location**: `src/app/api/stress-test-status/route.ts:28`
- Query parameters are logged by Vercel, CDN, and browser history
- The `Authorization: Bearer` header path exists but query param remains available
- **Fix**: Remove `url.searchParams.get('token')`, require header-only auth

### Issue 2: DB error message leaked to external party
- **Location**: `src/app/api/stress-test-status/route.ts:59`
- `{ error: error.message }` exposes internal Supabase error details to BytePlus team
- **Fix**: Return `{ error: 'Internal error' }` instead

### Issue 3: No environment guard — deploys to production
- **Location**: `src/app/api/stress-test-status/route.ts`
- Endpoint ships to production even though it's test tooling
- "Disabled when token not set" is weak — someone could accidentally set the env var
- **Fix**: Add `if (process.env.VERCEL_ENV === 'production') return 404` guard

### Issue 4: `admin.listUsers()` on every request is wasteful
- **Location**: `src/app/api/stress-test-status/route.ts:39`
- Fetches ALL users, filters client-side — adds latency per request
- Also selects `model` and `options` JSONB columns that aren't used in response
- **Fix**: Cache testUserIds with TTL, drop unused columns from SELECT

## Proposed Solutions

All 4 issues are independent, small fixes. Apply all.

## Acceptance Criteria

- [ ] Query param auth removed — header-only
- [ ] Error messages are generic (no `error.message`)
- [ ] Production environment guard added
- [ ] Unused columns dropped from SELECT

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-18 | Created from PR #131 code review | Multiple agents flagged different aspects |
