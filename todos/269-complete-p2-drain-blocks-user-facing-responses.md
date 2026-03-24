---
status: pending
priority: p2
issue_id: "269"
tags: [code-review, performance, pr-119]
dependencies: []
---

# drainPendingJobs blocks user-facing poll/webhook responses

## Problem Statement

When a video completes (via poll or webhook), `await drainPendingJobs(serviceClient)` runs before returning the response. The drain function does 2 DB queries + N × (CAS claim + BytePlus API call + task ID update) sequentially. With 5 available slots, this adds 5-20+ seconds to the response.

At the March 28 hackathon with 600 users, poll timeouts could cascade into retry storms.

## Findings

- `src/app/api/ai-videos/[id]/route.ts:148` — blocks poll GET response
- `src/app/api/ai-videos/[id]/route.ts:159` — blocks poll GET response (failure path)
- `src/app/api/webhook/byteplus-video/route.ts:87,153` — blocks webhook response
- The cron already serves as a reliable safety net (60s interval)
- BytePlus API calls take 1-4 seconds each with retry backoff

## Proposed Solutions

### Option 1: Fire-and-forget drain in poll/webhook (Recommended)

**Approach:** Don't await the drain — let the cron catch anything missed.

```typescript
// Fire-and-forget — cron is the safety net
drainPendingJobs(serviceClient).catch(err =>
  console.error('[drain] Background drain failed:', err)
)
return NextResponse.json(completedRow ?? ...)
```

**Pros:**
- Zero added latency to user-facing responses
- Cron guarantees drain within 60s
- Drain still fires immediately in most cases (just doesn't block)

**Cons:**
- On Vercel, function may be killed before drain completes (but cron catches it)
- Queue promotion latency increases from ~instant to up to 60s worst case

**Effort:** 10 minutes
**Risk:** Low

## Technical Details

**Affected files:**
- `src/app/api/ai-videos/[id]/route.ts:148,159`
- `src/app/api/webhook/byteplus-video/route.ts:87,153`

## Acceptance Criteria

- [ ] Poll GET returns immediately after completion
- [ ] Webhook returns immediately after completion
- [ ] Pending jobs still drain within 60s via cron

## Work Log

### 2026-03-16 - Initial Discovery

**By:** Claude Code (ce-review)
**Source:** Performance Oracle agent, PR #119 review
