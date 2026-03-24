---
status: complete
priority: p1
issue_id: "349"
tags: [code-review, performance, reliability, pr-145]
dependencies: []
---

# Infinite Retry Loop on Permanent Reupload Failures

## Problem Statement

When `downloadAndUploadVideo` fails in the cron, the catch block resets `reupload_status` to `'pending'`. There is no retry counter or max-retry guard. A permanently failing video (expired CDN URL, DNS failure) will be retried every 60 seconds **forever**, blocking the entire reupload queue since the cron processes 1 video/minute FIFO.

A single bad row can permanently starve all other pending reuploads.

## Findings

- **File:** `src/app/api/cron/ai-video-reupload/route.ts`, lines 124-133 (catch block)
- **Impact:** Single broken CDN URL blocks entire pipeline indefinitely
- **Agents flagged:** Performance Oracle (P1), Architecture Strategist (HIGH), TypeScript Reviewer (WARN)
- **The plan acknowledges this** as "Phase 1 simplification" but the risk is real for production/hackathon

## Proposed Solutions

### Option A: Simple attempt counter with max retries (Recommended)
Track attempts in an existing or new field. After N failures, transition to `'failed'`.

In the catch block:
```typescript
const MAX_REUPLOAD_ATTEMPTS = 5
// On failure, increment attempt and fail permanently if exceeded
await serviceClient
  .from('ai_video_generations')
  .update({
    reupload_status: attempts >= MAX_REUPLOAD_ATTEMPTS ? 'failed' : 'pending',
  })
  .eq('id', row.id)
```
- **Pros:** Bounds blast radius, simple
- **Cons:** Needs a way to track attempts (could use updated_at heuristic or new column)
- **Effort:** Small-Medium

### Option B: Time-based cutoff (no new column)
Skip rows where `completed_at` is older than 24 hours (CDN TTL). The cron query adds `.gt('completed_at', 24hAgo)`.
- **Pros:** No schema change, leverages known CDN TTL
- **Cons:** Doesn't help with non-TTL failures
- **Effort:** Small

## Acceptance Criteria

- [ ] Permanently failing rows stop retrying after bounded attempts
- [ ] Reupload queue is never blocked by a single bad row
- [ ] Failed rows are visible for manual investigation
