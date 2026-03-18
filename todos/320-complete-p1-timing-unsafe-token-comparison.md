---
status: complete
priority: p1
issue_id: 320
tags: [code-review, security, pr-131]
dependencies: []
---

# Timing-Unsafe Token Comparison in stress-test-status Endpoint

## Problem Statement

`src/app/api/stress-test-status/route.ts:32` uses JavaScript strict equality (`!==`) for token comparison, which is vulnerable to timing attacks. The existing BytePlus webhook at `/api/webhook/byteplus-video/route.ts` already uses `timingSafeEqual` via a `safeCompare()` helper — this new endpoint should follow the same pattern.

This endpoint uses `createServiceClient()` (service role), so a compromised token gives read access to all test user data and video generation metadata.

## Findings

- **Security Sentinel**: Flagged as HIGH severity. Timing attack can extract token character-by-character.
- **TypeScript Reviewer**: Flagged as HIGH. Inconsistent with existing codebase pattern.
- **Architecture Strategist**: Flagged weak authentication pattern.
- **Learnings Researcher**: PR #119 solution doc warns about auth bypass patterns — same class of vulnerability.

**Location**: `src/app/api/stress-test-status/route.ts`, line 32

```typescript
// CURRENT (vulnerable):
if (providedToken !== expectedToken) {

// SHOULD BE:
import { timingSafeEqual } from 'crypto'
function safeCompare(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  return timingSafeEqual(Buffer.from(a), Buffer.from(b))
}
if (!providedToken || !safeCompare(providedToken, expectedToken)) {
```

## Proposed Solutions

### Option A: Copy existing safeCompare pattern
- **Pros**: Consistent with byteplus-video webhook, proven pattern
- **Cons**: None
- **Effort**: Small (5 min)
- **Risk**: None

## Recommended Action

Option A — copy `safeCompare` from byteplus-video webhook.

## Technical Details

- **Affected files**: `src/app/api/stress-test-status/route.ts`

## Acceptance Criteria

- [ ] Token comparison uses `timingSafeEqual` from `crypto`
- [ ] Null/undefined token is rejected before comparison
- [ ] Pattern matches existing byteplus-video webhook auth

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-18 | Created from PR #131 code review | Existing `safeCompare` pattern in codebase |

## Resources

- PR: https://github.com/andreteow/a47-newsroom-platform-andre/pull/131
- Past fix: `docs/solutions/code-review/ai-video-queue-pr119-p1-p2-fixes.md`
