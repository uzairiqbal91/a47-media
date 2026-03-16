---
status: pending
priority: p2
issue_id: "258"
tags: [code-review, architecture, pr-118]
dependencies: []
---

# Extract Shared Download+Validate Logic from Poll and Webhook Routes

## Problem Statement

The download validation pipeline (SSRF check → CAS claim → fetch → content-type check → size guard → buffer conversion) is duplicated as ~70 lines of nearly identical code between the poll route and webhook route. The webhook file header comment acknowledges this: "Keep in sync if that logic changes." If a validation step is added or modified in one handler but not the other, they will silently diverge — this exact pattern caused past bugs (see webhook P1 fixes doc).

## Findings

- **TypeScript Reviewer**: Flagged as Critical — extract `downloadAndPersistVideo()`
- **Architecture Strategist**: Flagged as P1 — most significant architectural gap
- **Simplicity Reviewer**: Disagrees partially — says remaining duplication (SSRF, content-type, size guard) is context-specific
- **Learnings Researcher**: Past solution `byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md` documents a bug caused by this exact duplication pattern

**Location**: `src/app/api/ai-videos/[id]/route.ts` lines 76-176 and `src/app/api/webhook/byteplus-video/route.ts` lines 93-202

## Proposed Solutions

### Solution A: Extract `downloadAndPersistVideo()` (Recommended)
Create a shared function that handles: SSRF check, fetch with timeout, content-type validation, size guards, buffer conversion, and call to `uploadVideoToStorage`.

- **Pros**: Single source of truth, eliminates divergence risk
- **Cons**: Function needs to handle both poll and webhook error reporting styles
- **Effort**: Medium (~50 lines new function, ~40 lines removed from each route)
- **Risk**: Low — existing tests cover both paths

### Solution B: Keep Inline, Add Integration Test
Add a test that verifies both handlers apply identical validation steps.

- **Pros**: No refactor needed
- **Cons**: Doesn't prevent divergence, just detects it
- **Effort**: Medium
- **Risk**: Low

## Technical Details

- **Affected files**: `src/app/api/ai-videos/[id]/route.ts`, `src/app/api/webhook/byteplus-video/route.ts`, `src/lib/storage/upload-video.ts` (or new file)

## Acceptance Criteria

- [ ] Download+validate logic exists in exactly one place
- [ ] Both poll and webhook routes use the shared function
- [ ] All error paths still refund credits correctly
- [ ] Stale "Keep in sync" comment removed from webhook route

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-16 | Created from PR #118 code review | 3/4 agents flagged duplication |

## Resources

- PR: https://github.com/andreteow/a47-newsroom-platform-andre/pull/118
- Past bug: `docs/solutions/security-issues/byteplus-webhook-p1-fixes-credit-refund-idempotency-size-guard.md`
