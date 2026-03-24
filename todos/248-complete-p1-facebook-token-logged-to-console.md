---
status: pending
priority: p1
issue_id: 248
tags: [code-review, security, credential-leakage]
dependencies: []
---

# Facebook Token Data Logged to Console

## Problem Statement

A debug `console.log` in the Facebook post-video route logs the **entire `token_data` object** (including access tokens, page tokens, user ID) to Vercel production logs. Comment says "check what's in here" — clearly a leftover debug line.

## Findings

- **Security reviewer**: CRITICAL (C1) — trivial exploitation via Vercel log access
- Line 67 in `src/app/api/facebook/post-video/route.ts`:
  ```typescript
  console.log("[Facebook Upload] Token scopes:", token_data) // check what's in here
  ```

## Proposed Solutions

### Option A: Remove the line (recommended)
Delete the `console.log` entirely.
- **Effort**: Trivial
- **Risk**: None

### Option B: Log non-sensitive fields only
Log `token_data.user_id` or similar without tokens.
- **Effort**: Trivial
- **Risk**: None

## Acceptance Criteria

- [ ] No OAuth tokens appear in Vercel production logs
- [ ] The debug console.log line is removed

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #117 code review | Debug lines with token data must never reach production |
