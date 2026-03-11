---
status: pending
priority: p1
issue_id: "188"
tags: [code-review, security, ai-videos, pr-105]
dependencies: []
---

# SSRF Relay via Unvalidated Frame URLs to BytePlus

## Problem Statement

`firstFrameUrl` and `lastFrameUrl` from user-submitted JSON body are passed directly to the BytePlus Seedance API without any validation that they point to Supabase storage. An attacker can submit arbitrary URLs (e.g., `http://169.254.169.254/latest/meta-data/`, internal network URLs) which BytePlus servers will then fetch, creating an SSRF relay.

**Why it matters**: Leaks internal infrastructure info, enables abuse of your API key for fetching arbitrary content via BytePlus as proxy.

## Findings

- **File**: `src/app/api/ai-videos/route.ts`, lines 130-131
- `firstFrameUrl` and `lastFrameUrl` extracted from `safeOptions` and passed to `submitSeedanceJob()` without origin check
- The upload endpoint creates proper Supabase URLs, but nothing prevents bypassing it with a direct POST
- Flagged by: security-sentinel (P1), architecture-strategist (P1), kieran-typescript-reviewer (P2), code-simplicity-reviewer (P2)

## Proposed Solutions

### Option A: Supabase URL prefix validation (Recommended)
Validate frame URLs match expected Supabase storage pattern before forwarding.

```typescript
const SUPABASE_FRAME_PREFIX = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/ai_videos/`

if (seedanceOpts.firstFrameUrl && !seedanceOpts.firstFrameUrl.startsWith(SUPABASE_FRAME_PREFIX)) {
  return NextResponse.json({ error: 'Frame URLs must be uploaded via the frame upload endpoint' }, { status: 400 })
}
// Same for lastFrameUrl
```

- **Pros**: Simple, 5 lines, no dependencies
- **Effort**: Small
- **Risk**: Low

### Option B: User-scoped URL validation
Additionally verify the URL contains the authenticated user's ID in the path.

- **Pros**: Prevents cross-user frame reference
- **Effort**: Small
- **Risk**: Low

## Recommended Action
Option A minimum, Option B preferred.

## Technical Details
- **Affected files**: `src/app/api/ai-videos/route.ts`
- **Components**: POST handler, SeedanceOptions builder

## Acceptance Criteria
- [ ] Frame URLs validated against Supabase storage origin before forwarding to provider
- [ ] Arbitrary URLs rejected with 400 error
- [ ] Valid Supabase URLs still work for I2V generation

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-12 | Created from PR #105 review | Multiple agents flagged this independently |

## Resources
- PR #105: https://github.com/andreteow/a47-newsroom-platform-andre/pull/105
- Past solution: `docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md`
