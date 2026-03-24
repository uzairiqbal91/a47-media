---
status: pending
priority: p1
issue_id: "220"
tags: [code-review, security, idor, pr-114]
dependencies: []
---

# X post-video Route Uses Manual Ownership Check Instead of Shared Utility

## Problem Statement
`src/app/api/x/post-video/route.ts` is the ONLY posting route that does NOT use `verifyContentOutputOwnership()`. It performs a manual two-query ownership check (lines 103-121) using the service client. This is inconsistent with the 6 other routes and introduces maintenance risk -- if the manual check is refactored incorrectly, the IDOR guard breaks.

**Known Pattern**: `docs/solutions/security-issues/social-media-posting-idor-cross-platform-hardening.md` documents the single-query join pattern as the standard.

## Findings
- Lines 103-121: Manual two-query pattern (content_outputs -> runs -> check publisher_id)
- All other new routes use `verifyContentOutputOwnership()` which does a single inner-join query
- The X route also uses `(output as any)` casts (lines 127-129) to access fields that `verifyContentOutputOwnership` already returns typed

## Proposed Solutions

### Option A: Replace with `verifyContentOutputOwnership` (Recommended)
- **Pros**: Consistent, fewer DB queries, eliminates `as any` casts
- **Cons**: Minor refactor needed to pass image URLs
- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria
- [ ] X post-video route uses `verifyContentOutputOwnership()`
- [ ] `as any` casts on lines 127-129 removed
- [ ] Behavior unchanged (video_url, image_urls extracted from owned result)

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #114 security + architecture review | |

## Resources
- PR #114
- `src/lib/social/verify-ownership.ts`
