# Global Concurrency Cap for Hackathon — Brainstorm

**Date:** 2026-03-12
**Context:** 600 participants, single BytePlus account, 4-hour event window
**Status:** CONDITIONAL — depends on Ben/Dylan answer (see Key Decision below)

---

## Key Decision: Do We Even Need This?

**This entire feature depends on one question: Does BytePlus queue or reject excess tasks?**

| BytePlus Behavior | Our Response | Global Cap Needed? |
|---|---|---|
| **Queue** — returns `submitted`, processes when slot opens | Do nothing extra. Their queue handles it. | **NO** |
| **Reject** — returns 429 immediately | Must cap on our side to prevent retry storms | **YES** |

**If BytePlus queues:** We skip the global cap entirely. Per-user rate limit (10/hr) + retry with backoff + BytePlus's own queue = sufficient.

**If BytePlus rejects:** We need the global cap below to act as a "bouncer" — checking in-flight count before sending requests that will just get 429'd.

**Action:** Ask Ben/Dylan before building anything.

---

## The Problem (only applies if BytePlus REJECTS)

Right now we only have **per-user** rate limiting (10 jobs/hr per user). There is **no global limit** on how many Seedance tasks are in-flight system-wide at once. With 600 users hitting the API simultaneously:

- BytePlus account currently allows **10 concurrent tasks** (from ModelArk console)
- This needs to be raised to **100+** before the hackathon (ask Ben/Dylan)
- Even with 100 concurrent slots, 600 users submitting at once can easily exceed it
- Without a global cap, excess requests get 429'd → our retry logic fires → even MORE requests hit BytePlus → thundering herd

## How BytePlus Handles Concurrency

BytePlus ModelArk enforces limits at the **account level** (not per-user):

| Limit | Current Value | Hackathon Target |
|---|---|---|
| Online inference concurrent tasks | **10** | **100–200** (ask Ben/Dylan) |
| RPM (requests per minute) | **600** | Likely sufficient |

**Key behaviors:**
- When you exceed concurrent task limit → **HTTP 429** response
- Tasks remain "processing" on their servers until done (not instantly freed)
- A 5-second 720p video takes ~60-120s to generate → each task holds a slot for that duration
- BytePlus does NOT queue excess requests — they just reject with 429
- RPM limit (600/min) is separate from concurrent tasks — unlikely to be the bottleneck

**What we DON'T know (must ask Ben/Dylan):**
- Can they raise concurrent tasks to 100+? 200+?
- Is there a hard ceiling for hackathon accounts?
- Do they offer a queue/burst mode for events?

---

## Approach: DB-Backed Global Concurrency Counter

Use the existing `ai_video_generations` table to count **system-wide** in-flight tasks.

### How It Works

```
User submits video
  → Count ALL rows with status='processing' across ALL users
  → If count >= GLOBAL_CAP → return 429 "System busy, try again shortly"
  → If count < GLOBAL_CAP → submit to BytePlus → insert row
```

### Implementation (in route.ts POST handler)

```typescript
// Global concurrency cap — prevents exceeding BytePlus account-level limit
const GLOBAL_CONCURRENT_LIMIT = 80  // leave 20% headroom below BytePlus limit

async function checkGlobalConcurrency(
  serviceClient: Awaited<ReturnType<typeof createServiceClient>>
): Promise<{ activeCount: number }> {
  // Clean up stale global jobs first (>30 min)
  const thirtyMinAgo = new Date(Date.now() - 30 * 60 * 1000).toISOString()
  await serviceClient
    .from('ai_video_generations')
    .update({ status: 'failed', error_message: 'Generation timed out' })
    .in('status', ['pending', 'processing'])
    .lt('created_at', thirtyMinAgo)

  const { count, error } = await serviceClient
    .from('ai_video_generations')
    .select('*', { count: 'exact', head: true })
    .in('status', ['pending', 'processing'])

  if (error) throw new Error('Global concurrency check failed')
  return { activeCount: count ?? 0 }
}
```

Then in the POST handler, BEFORE calling `submitSeedanceJob()`:

```typescript
// Global cap check (system-wide, all users)
const { activeCount } = await checkGlobalConcurrency(serviceClient)
if (activeCount + quantity > GLOBAL_CONCURRENT_LIMIT) {
  return NextResponse.json(
    { error: `System is processing ${activeCount} videos. Please wait a moment and try again.` },
    { status: 429 }
  )
}
```

### Why 80% of BytePlus Limit?

If BytePlus grants us 100 concurrent slots:
- **GLOBAL_CAP = 80** — leaves 20 slots as buffer
- Prevents edge cases where DB count is slightly stale (race condition)
- Allows some direct API testing without blocking users
- Can be tuned via env var: `GLOBAL_CONCURRENT_LIMIT`

---

## Safeguards & Edge Cases

### 1. Race Condition (two users submit at the same time)

**Risk:** DB shows 79 active → two users both pass the check → both submit → now at 81

**Mitigation:**
- The 20% headroom absorbs small overages (80 cap on 100 limit = 20 slots of buffer)
- BytePlus will 429 if we go over → our retry logic handles it gracefully
- This is acceptable — perfect consistency would require a distributed lock (overkill)

### 2. Stale Processing Rows (jobs that never complete)

**Risk:** If a row stays in `processing` forever, it permanently eats a concurrency slot

**Mitigation:** Already handled — `cleanupStaleJobs()` marks rows >30 min old as `failed`. The global check reuses this pattern.

### 3. Thundering Herd After Cap Lifts

**Risk:** 100 users get 429'd → all retry at the same time → new stampede

**Mitigation:**
- Client-side: Add a random delay (1-5s) before retry in the UI
- Server-side: The exponential backoff with jitter in `submitSeedanceJob()` already spreads retries
- The 429 response should include a `Retry-After` header (nice-to-have)

### 4. Quantity > 1 Interactions

**Risk:** User requests 4 videos → all 4 must fit under the cap

**Mitigation:** The check already accounts for `quantity`:
```
if (activeCount + quantity > GLOBAL_CONCURRENT_LIMIT)
```

### 5. UI Feedback

**Current:** Generic error toast
**Better:** Show a friendly message with live queue position or ETA
**MVP:** "The system is busy generating videos. Please try again in 30 seconds."

---

## What Users Can Abuse / Misuse

### Rapid-Fire Submissions
- User spams the submit button before rate limit kicks in
- **Mitigation:** Per-user rate limit (10/hr) catches this, plus client-side debounce

### Multiple Accounts
- User creates multiple accounts to bypass per-user limits
- **Mitigation:** Global cap protects the system regardless of how many accounts are used

### Long Prompts / Max Settings
- User always picks 1080p, 12s, with audio to maximize resource consumption
- **Mitigation:** Credit system handles this (1080p costs 2x), global cap prevents overload

### API Direct Access
- User reverse-engineers the API and calls it directly, bypassing UI throttles
- **Mitigation:** Auth required (Supabase JWT), per-user rate limit is server-side, global cap is server-side

---

## Configuration Strategy

```env
# Global concurrency cap (set to ~80% of BytePlus concurrent task limit)
GLOBAL_CONCURRENT_LIMIT=80
```

Make it an env var so we can adjust on hackathon day without redeploying:
- Start conservative (e.g., 50)
- Monitor BytePlus dashboard during event
- Raise if headroom allows

---

## Decision Summary

| Decision | Choice | Rationale |
|---|---|---|
| Cap enforcement | DB count query (no new table) | Simple, uses existing `ai_video_generations` table |
| Cap value | 80% of BytePlus limit (env var) | Headroom for race conditions + manual testing |
| Race condition handling | Accept small overages | BytePlus 429 + retry logic handles overflow |
| Stale job cleanup | Reuse existing 30-min timeout | Already proven pattern in per-user rate limit |
| UI feedback | Friendly 429 message | "System busy, try again shortly" |

---

## Open Questions (for Ben/Dylan)

1. **What concurrent task limit will BytePlus grant us for hackathon?** (Currently 10, need 100+)
2. **Is there a burst/event mode?** (Temporary higher limits for a 4-hour window)
3. **What happens when we exceed their limit?** (Confirm: 429 response? Or silent queuing?)
4. **Can we monitor active tasks via their API/dashboard in real-time?**

---

## Next Steps

1. Get BytePlus concurrent limit confirmed from Ben/Dylan
2. Implement `checkGlobalConcurrency()` in route.ts
3. Add `GLOBAL_CONCURRENT_LIMIT` env var
4. Add client-side retry delay on 429 (random 1-5s)
5. Test with simulated load before hackathon
