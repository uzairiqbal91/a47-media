---
status: pending
priority: p3
issue_id: 327
tags: [code-review, security, pr-131]
dependencies: []
---

# Hardcoded Test Password in Source Code

## Problem Statement

`scripts/stress-test/seed-test-users.ts:30` hardcodes `const PASSWORD = 'StressTest2026!'`. While `test-users.json` is gitignored, the password is in version-controlled source. Anyone with repo access knows the password for all test users, who share the same Supabase instance as production and have 240 credits each.

## Proposed Solutions

```typescript
const PASSWORD = process.env.STRESS_TEST_PASSWORD || 'StressTest2026!'
```

Or use `crypto.randomBytes(16).toString('hex')` to generate a unique password per seed run (written only to the gitignored `test-users.json`).

## Acceptance Criteria

- [ ] Password not hardcoded in committed source, OR documented as acceptable risk for test-only users

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-18 | Created from PR #131 code review | Low priority since test users have limited scope |
