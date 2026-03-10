---
status: complete
priority: p1
issue_id: "147"
tags: [code-review, security, idor, pr-98]
dependencies: []
---

# IDOR Vulnerability Missing in Facebook, TikTok, Instagram, X Post-Video Routes

## Problem Statement

PR #98 correctly added an IDOR ownership check to the YouTube `post-video` route (content_outputs → runs → publisher_id). However, the same vulnerability still exists in all four sibling platform posting routes. Any authenticated user can post any other user's video to their social accounts by guessing a `content_output_id`.

## Findings

**Source**: Explore agent + Architecture strategist + Learnings researcher (PR #98 review)

| Route | File | Issue |
|-------|------|-------|
| Facebook | `src/app/api/facebook/post-video/route.ts` | Queries `videos` table (wrong table), no ownership chain |
| TikTok | `src/app/api/tiktok/post-video/route.ts` | Queries `videos` table (wrong table), no ownership chain |
| Instagram | `src/app/api/instagram/post-video/route.ts` | Accepts `video_url` directly from request body, no DB lookup at all |
| X/Twitter | `src/app/api/x/post-video/route.ts` | Accepts `video_url` directly from request body, no DB lookup at all |

The YouTube route's fix pattern (lines 186-205 of `post-video/route.ts`) is the correct model:
```typescript
content_outputs.select('video_url, run_id') → runs.select('publisher_id') → verify publisher_id === user.id
```

Past solution `docs/solutions/security-issues/inconsistent-error-sanitization-and-auth-guards.md` specifically warns: "When applying a security fix to one API route, search for all related routes in the same directory and apply uniformly."

## Proposed Solutions

### Option A: Copy YouTube ownership pattern to each route (Recommended)
- **Pros**: Simple, direct, no new abstractions
- **Cons**: Duplicated ownership check logic across 4 files
- **Effort**: Small (30 min)
- **Risk**: Low

### Option B: Extract shared `verifyContentOutputOwnership()` helper
- **Pros**: DRY, single source of truth for ownership checks
- **Cons**: Slightly more work upfront
- **Effort**: Small-Medium (45 min)
- **Risk**: Low

## Recommended Action

<!-- To be filled during triage -->

## Technical Details

**Affected files:**
- `src/app/api/facebook/post-video/route.ts`
- `src/app/api/tiktok/post-video/route.ts`
- `src/app/api/instagram/post-video/route.ts`
- `src/app/api/x/post-video/route.ts`

## Acceptance Criteria

- [ ] All 4 platform routes resolve video_url from DB, not client body
- [ ] All 4 routes verify content_output ownership via runs.publisher_id
- [ ] Unauthorized access returns 404 (not 403, to avoid enumeration)

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-10 | Created during PR #98 review | IDOR fix applied to YouTube but not propagated to sibling routes |

## Resources

- PR #98: YouTube IDOR fix reference implementation
- `docs/solutions/security-issues/inconsistent-error-sanitization-and-auth-guards.md`
- `docs/solutions/architecture-decisions/youtube-direct-posting-vercel-after-pattern.md`
