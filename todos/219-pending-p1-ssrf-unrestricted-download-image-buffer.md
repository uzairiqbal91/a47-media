---
status: pending
priority: p1
issue_id: "219"
tags: [code-review, security, ssrf, pr-114]
dependencies: []
---

# SSRF via Unrestricted `downloadImageBuffer`

## Problem Statement
`src/lib/social/image-utils.ts` `downloadImageBuffer()` fetches from **any URL** with zero host validation. While URLs currently come from DB-stored `generated_image_urls`, the function accepts arbitrary strings. If a malicious URL were injected into content_outputs (via any other flow), it could fetch internal network addresses (`http://169.254.169.254/`, `http://localhost:*`).

**Known Pattern**: This codebase already has `ALLOWED_VIDEO_HOSTS` in `ai-video-providers.ts` for SSRF protection. See `docs/solutions/integration-issues/byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md`.

## Findings
- `downloadImageBuffer` at `src/lib/social/image-utils.ts:9` has no URL validation
- Called by `ensureJpeg()`, LinkedIn `post-image/route.ts:62`, LinkedIn `post-multi-image/route.ts:62`
- No scheme validation (could fetch `file://`, `ftp://`, etc.)
- No response size limit (could cause OOM via sharp processing)

## Proposed Solutions

### Option A: URL Allowlist (Recommended)
Add hostname allowlist restricting to Supabase storage domain.
- **Pros**: Follows established SSRF pattern, simple to implement
- **Cons**: Needs maintenance if storage hosts change
- **Effort**: Small
- **Risk**: Low

### Option B: URL Scheme + Host Validation
Validate `https://` scheme and check against Supabase project URL.
- **Pros**: More flexible than allowlist
- **Cons**: Less strict than allowlist
- **Effort**: Small
- **Risk**: Low

## Recommended Action
Option A - reuse the ALLOWED_HOSTS pattern from ai-video-providers.ts.

## Technical Details
- **Affected files**: `src/lib/social/image-utils.ts`
- **Reference**: `src/lib/ai/ai-video-providers.ts` ALLOWED_VIDEO_HOSTS pattern

## Acceptance Criteria
- [ ] `downloadImageBuffer` validates URL hostname against allowlist before fetching
- [ ] Only `https://` scheme is accepted
- [ ] Response size limit added (e.g., 20MB)
- [ ] Tests cover rejection of internal/disallowed URLs

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-14 | Created from PR #114 security review | Known SSRF pattern from ai-video-providers.ts |

## Resources
- PR #114: Enhanced social posting capabilities
- `docs/solutions/integration-issues/byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md`
