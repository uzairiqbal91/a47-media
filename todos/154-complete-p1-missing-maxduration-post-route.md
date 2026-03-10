---
status: complete
priority: p1
issue_id: "154"
tags: [code-review, security, api, vercel]
dependencies: []
---

# Missing `maxDuration` on POST /api/ai-videos Route

## Problem Statement
The POST route at `src/app/api/ai-videos/route.ts` does not export `maxDuration`. The handler calls `submitSeedanceJob()` or `submitWanJob()`, both of which have 30-second `AbortSignal.timeout`. Vercel's default timeout is 10s (Hobby) / 60s (Pro), so the function will be killed before the external API responds.

The GET route in `[id]/route.ts` correctly exports `maxDuration = 120`, but the POST route is missing it.

## Findings
- **Source**: TypeScript Reviewer, Architecture Strategist, Learnings Researcher
- **Evidence**: `src/app/api/ai-videos/route.ts` has no `maxDuration` export. External API calls timeout at 30s.
- **Known Pattern**: docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md documents this exact pattern.

## Proposed Solutions

### Option A: Add maxDuration = 60 (Recommended)
Add `export const maxDuration = 60` to the POST route. 60s gives comfortable headroom for the 30s API timeout.
- **Pros**: Simple 1-line fix, matches the timeout hierarchy
- **Cons**: None
- **Effort**: Small (1 line)
- **Risk**: None

## Technical Details
- **Affected files**: `src/app/api/ai-videos/route.ts`

## Acceptance Criteria
- [ ] POST route exports `maxDuration = 60`
- [ ] Vercel deployment does not kill video submission requests

## Work Log
| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-11 | Created from PR #100 code review | - |

## Resources
- PR #100: feat: AI Video Generator page
- docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md
