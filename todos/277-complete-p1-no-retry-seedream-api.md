---
name: No retry/backoff on Seedream API calls
description: generateSingleImage has zero retry logic — 4 parallel calls will likely hit 429
type: code-review
status: pending
priority: p1
issue_id: "277"
tags: [code-review, reliability, api, pr-121]
dependencies: []
---

## Problem Statement

`generateSingleImage()` in `route.ts` has no retry logic. The video path has `submitSeedanceJob()` with 3x retry + exponential backoff + jitter on 429/5xx. For batch operations (4 parallel calls), hitting a 429 from BytePlus is likely. A single transient failure permanently fails that image with no recovery.

## Findings

- **Source**: Architecture Strategist, Learnings Researcher
- **File**: `src/app/api/ai-images/route.ts:36-78`
- Video retry: `ai-video-providers.ts` has `sleepWithJitter`, 3 retries, 1s/2s/4s base backoff
- Image: Single attempt, any failure is terminal
- Past learning: BytePlus APIs commonly return 429 under concurrent load

## Proposed Solutions

### Solution 1: Add retry with backoff to generateSingleImage (Recommended)

Replicate the video's retry pattern:
```typescript
async function generateSingleImage(..., retries = 3): Promise<{ tempUrl: string }> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    const res = await fetch(SEEDREAM_ENDPOINT, { ... })
    if (res.ok) { /* parse and return */ }
    if (res.status === 429 || res.status >= 500) {
      if (attempt < retries) {
        await sleep((2 ** attempt) * 1000 + Math.random() * 500)
        continue
      }
    }
    throw new Error(`Seedream API error ${res.status}: ...`)
  }
}
```

**Pros**: Handles transient failures, matches video pattern
**Effort**: Small (15 min)
**Risk**: Low

## Acceptance Criteria

- [ ] `generateSingleImage` retries on 429 and 5xx errors
- [ ] Exponential backoff with jitter between retries
- [ ] Client errors (400/401/403) fail immediately without retry
- [ ] Max 3 retries before giving up

## Work Log

| Date | Action | Learnings |
|------|--------|-----------|
| 2026-03-17 | Created from PR #121 review | BytePlus APIs need retry — documented in past solutions |

## Resources

- PR: #121
- Pattern: `src/lib/ai/ai-video-providers.ts` retry logic
- Past learning: `docs/solutions/integration-issues/byteplus-seedream-ai-image-studio-implementation.md`
