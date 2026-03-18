---
status: pending
priority: p1
issue_id: "305"
tags: [code-review, security, ssrf, pr-122]
dependencies: []
---

# No SSRF validation on image URLs in enhance-prompt route

## Problem Statement

The `enhance-prompt` route accepts `firstFrameUrl`, `lastFrameUrl`, and `referenceImageUrl` from the request body and forwards them to the OpenRouter vision API without any URL validation. The main `POST /api/ai-videos` route validates these URLs with `isValidFrameUrl()` (requiring Supabase storage prefix), but the enhance-prompt route skips this check entirely.

**Attack vector**: Submit arbitrary URLs (internal network, cloud metadata `169.254.169.254`, localhost) that OpenRouter will fetch server-side.

## Findings

- **Security Sentinel**: MEDIUM severity. Second-order SSRF through OpenRouter's infrastructure.
- **Architecture Strategist**: Inconsistency with the main POST route's validation pattern.
- **Learnings Researcher**: Solution doc `byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md` documents the SSRF allowlist pattern already used for video URLs.

## Proposed Solutions

### Option A: Add `isValidFrameUrl()` validation (Recommended)
Import and apply the same validation used in `POST /api/ai-videos`:
```ts
import { isValidFrameUrl } from '@/lib/ai/ai-video-providers'
// After auth check:
if (firstFrameUrl && !isValidFrameUrl(firstFrameUrl)) {
  return NextResponse.json({ error: 'Invalid image URL' }, { status: 400 })
}
```
- **Pros**: Consistent with existing pattern, minimal code
- **Cons**: None
- **Effort**: Small
- **Risk**: Low

## Technical Details

**Affected files:**
- `src/app/api/ai-videos/enhance-prompt/route.ts` (lines 52-53, 76-83)

## Acceptance Criteria
- [ ] All image URLs validated against Supabase storage origin before forwarding to vision API
- [ ] Arbitrary URLs (internal, localhost, metadata) are rejected with 400

## Work Log
- 2026-03-18: Created from PR #122 code review

## Resources
- PR: #122
- Existing SSRF validation: `src/lib/ai/ai-video-providers.ts` (`isValidFrameUrl`)
