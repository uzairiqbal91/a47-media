---
status: complete
priority: p1
issue_id: 322
tags: [code-review, quality, pr-131]
dependencies: []
---

# Dead/Broken Email Pattern Matching in cleanup-test-users.ts

## Problem Statement

`scripts/stress-test/cleanup-test-users.ts:59-65` contains a broken pattern matching clause that is dead code. The `TEST_EMAIL_PATTERNS.some(...)` branch never correctly matches any email — the regex fallback on line 64 does all the actual work.

The expression `prefix.split('@')[0].replace('-', '').length > 0` always evaluates to `true` (since "stresstest"/"stresssignup"/"stresshackathon" all have length > 0), making the ternary meaningless. Then `prefix.split('%')[0]` returns the full string including `@domain`, so `startsWith()` never matches any real email.

## Findings

- **TypeScript Reviewer**: Flagged as CRITICAL — dead code with logic bug.
- **Simplicity Reviewer**: Flagged as highest-impact simplification. ~10 lines removable.

**Location**: `scripts/stress-test/cleanup-test-users.ts`, lines 59-65

## Proposed Solutions

### Option A: Replace with regex only (Recommended)
```typescript
const testUserEmails = authUsers.users.filter(u =>
  u.email?.match(/^stress-(test|signup|hackathon)-.*@a47-test\.local$/)
)
```
Delete the `TEST_EMAIL_PATTERNS` array entirely.
- **Pros**: Correct, simple, the regex already does the work
- **Cons**: None
- **Effort**: Small (5 min)
- **Risk**: None — regex is already the only working filter

## Acceptance Criteria

- [ ] Dead `TEST_EMAIL_PATTERNS.some()` clause removed
- [ ] Regex filter is the sole matching mechanism
- [ ] Cleanup script correctly identifies all test user patterns

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-18 | Created from PR #131 code review | SQL LIKE to JS conversion was broken silently |
