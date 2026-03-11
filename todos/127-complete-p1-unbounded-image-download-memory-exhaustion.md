---
status: complete
priority: p1
issue_id: "127"
tags: [code-review, security, performance, pr-96]
dependencies: []
---

# Unbounded Image Download — Memory Exhaustion / DoS

## Problem Statement

In both `extractInstagramPost()` and `extractFacebookPost()`, images are downloaded with `await imgRes.arrayBuffer()` and base64-encoded with no size limit. An attacker-controlled `og:image` could point to a multi-gigabyte file, causing the Vercel serverless function to exhaust memory and crash.

The existing `MAX_URL_BODY_SIZE` (5 MB) limit pattern from `extractURL()` is not applied to image downloads.

## Findings

- **Source**: Security Sentinel + Performance Oracle agents, PR #96 review
- **Evidence**: `extractInstagramPost()` line ~358: `Buffer.from(await imgRes.arrayBuffer()).toString('base64')` — no size check
- **Evidence**: Same pattern in `extractFacebookPost()` line ~418
- **Impact**: Base64 encoding inflates size by ~33%, so a 20MB image = 26MB in memory. Vercel functions have 1024MB default RAM.

## Proposed Solutions

### Option A: Shared `downloadImageAsBase64()` helper with streaming size limit (Recommended)
- Create a helper that uses streaming reads with `MAX_IMAGE_SIZE = 5 * 1024 * 1024`
- Reuse the same pattern from `extractURL()` body size limiting
- Both extractors call this helper
- **Pros**: Fixes size limit + reduces duplication + centralizes validation (combine with #126)
- **Cons**: None
- **Effort**: Small
- **Risk**: Low

## Acceptance Criteria

- [ ] Image downloads have a size limit (e.g., 5MB)
- [ ] Streaming reads used instead of `arrayBuffer()` for large responses
- [ ] Both extractors use a shared helper function
- [ ] Content-Length header checked as first-pass filter

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-09 | Created from PR #96 code review | Always size-limit server-side downloads |

## Resources

- PR #96: https://github.com/andreteow/a47-newsroom-platform-andre/pull/96
