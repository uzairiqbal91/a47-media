---
status: pending
priority: p1
issue_id: "328"
tags: [code-review, security, ssrf]
dependencies: []
---

# SSRF via `/api/ai-videos/analyze-video` -- No URL Allowlist

## Problem Statement

The new `analyze-video` endpoint accepts `video_url` from the client and passes it to `extractKeyframes()` which downloads the full content via `fetch()`. The only validation is `startsWith('https://')`. Any authenticated user can make the server fetch arbitrary HTTPS URLs, enabling SSRF attacks (internal service scanning, cloud metadata endpoints, proxy abuse).

The codebase already has `ALLOWED_VIDEO_HOSTS` and `isAllowedVideoUrl()` in `ai-video-providers.ts` — this endpoint ignores the established pattern.

## Findings

- **Security Sentinel**: Rated CRITICAL. Documented existing `ALLOWED_VIDEO_HOSTS` pattern.
- **Architecture Strategist**: Confirmed SSRF vector, rated High.
- **Agent-Native Reviewer**: Noted weaker validation vs `enhance-prompt` which validates against user's Supabase prefix.
- **Learnings Researcher**: Past solution `byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md` documents the exact allowlist pattern. Past solution `social-media-posting-idor-cross-platform-hardening.md` recommends accepting resource IDs not URLs.

## Proposed Solutions

### Option A: Restrict to Supabase storage URLs only (Recommended)
- Validate `video_url` starts with `${NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/ai_videos/`
- This matches the `enhance-prompt` pattern for frame URLs
- **Pros**: Tightest restriction, only user's own videos analyzable
- **Effort**: Small (~15 min)
- **Risk**: Low

### Option B: Use existing `isAllowedVideoUrl()` + Supabase
- Allow both Supabase storage and allowlisted video provider domains
- **Pros**: Also allows analyzing videos still on provider CDN
- **Effort**: Small (~15 min)
- **Risk**: Low

### Option C: Accept video ID instead of URL (best practice per learnings)
- Accept `video_id`, look up `video_url` from DB after ownership check
- **Pros**: Eliminates SSRF entirely, follows established ownership pattern
- **Effort**: Medium (~30 min)
- **Risk**: Low

## Recommended Action

Option A for immediate fix; Option C as follow-up.

## Technical Details

- **File**: `src/app/api/ai-videos/analyze-video/route.ts:41-43`
- **Pattern to follow**: `src/lib/ai/ai-video-providers.ts` (`ALLOWED_VIDEO_HOSTS`, `isAllowedVideoUrl()`)

## Acceptance Criteria

- [ ] `analyze-video` rejects URLs not pointing to allowed hosts
- [ ] Supabase storage URLs for the user's own videos are accepted
- [ ] Arbitrary HTTPS URLs return 400

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-20 | Created from PR #134 code review | All 4 security-relevant agents flagged this |

## Resources

- PR: #134
- Past solution: `docs/solutions/integration-issues/byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md`
- Past solution: `docs/solutions/security-issues/social-media-posting-idor-cross-platform-hardening.md`
