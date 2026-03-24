---
status: pending
priority: p2
issue_id: 253
tags: [code-review, security, tiktok]
dependencies: []
---

# TikTok expires_at Uses Milliseconds Instead of Seconds

## Problem Statement

TikTok `access-token/route.ts` stores `expires_at` in milliseconds (`Date.now() + expires_in * 1000`) while all other platforms use seconds (`Math.floor(Date.now() / 1000) + expires_in`). Any cross-platform expiration check would always see TikTok tokens as non-expired.

## Findings

- **Security reviewer**: MEDIUM (M2) — pre-existing issue, silent logic error
- File: `src/app/api/tiktok/access-token/route.ts` line 60

## Proposed Solutions

### Option A: Normalize to seconds (recommended)
```typescript
const expiresAt = Math.floor(Date.now() / 1000) + (tokenData.expires_in || 86400)
```
- **Effort**: Trivial
- **Risk**: Low (verify TikTok refresh logic uses same unit)

## Acceptance Criteria

- [ ] TikTok `expires_at` stored in seconds (Unix timestamp)
- [ ] Token refresh logic works correctly with new format

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #117 code review | Pre-existing issue, not introduced by this PR |
