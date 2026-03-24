# Brainstorm: Hackathon Day Load Scaling & Stress Testing

**Date:** 2026-03-11
**Status:** Draft
**Author:** Ken (with Claude)

---

## Confirmed Infrastructure (as of 2026-03-11)

| Layer | Provider | Plan |
|---|---|---|
| Frontend/API | Vercel | Unknown (need to verify — Pro vs Hobby affects function timeouts) |
| Database + Auth | Supabase | **Pro ($25/mo)** — 8 GB DB, 100 GB storage, 250 GB bandwidth |
| Video API | BytePlus Seedance 2.0 | Rate limits unknown — **must check account dashboard** |
| VPS | Hostinger KVM2 | 2 vCPU, 8 GB RAM — NOT in critical path for hackathon |

**Hackathon scope:** Simple AI Video only (`/dashboard/ai-videos`). Full production pipeline (VPS) is NOT being featured.

---

## What We're Building

Preparing the A47 platform to survive and perform well under **1,000+ simultaneous visitors** on hackathon day, with:
- Heavy signup traffic
- Majority of users trying the AI video function
- Zero tolerance for crashes or data loss
- Acceptable response times under load

This is a **one-day event** (not permanent traffic), so solutions should be cost-effective and reversible.

---

## Current State: What We Have

### Frontend / Hosting
- **Vercel Pro** — auto-scales Next.js serverless functions, no action needed here. Vercel handles concurrent requests natively.

### Database
- **Supabase** (project: `cfsktcwxalknmohpuocg`) — PostgreSQL + Auth + Storage
- RLS policies active on all key tables
- Indexes on `ai_video_generations` for rate limit queries
- No connection pooler config visible in codebase — default Supabase direct connections

### AI Video (Simple Generator — `/dashboard/ai-videos`)
- **BytePlus Seedance 1.5** — async text-to-video
- **DashScope Wan 2.6** — async text-to-video
- Rate limit: 10 videos/hour per user (DB-backed)
- Client-side polling with 10s debounce
- Videos downloaded from provider → re-uploaded to Supabase Storage

### AI Video (Production Pipeline — VPS)
- **Single Hostinger KVM2 VPS**: 2 vCPU, 8 GB RAM, 100 GB NVMe
- PM2 managed, port 3100
- In-memory job queue — **sequential, 1 job at a time**
- OmniHuman (BytePlus): **hard 1-concurrent-request limit** per account
- GCP YouTube proxy (`a47-yt-proxy`) — single VM, no HA
- ComfyUI also on same VPS (Figma renders, carousel)

---

## The Core Problem (Revised: Simple Video Only)

**1,000 users signing up on the day, majority trying Simple AI Video (Seedance 2.0)**

Expected pattern:
- **Auth spike**: 1,000 signups in 2–3 hours = ~150 signups/hour bursts → Supabase Auth under load
- **Video submissions**: ~600–800 submissions over the event window (some users submit multiple, some don't try video)
- **Polling load**: Each submission polls every ~10–30s for up to 2 minutes = ~4–12 poll requests per job → up to 9,600 Supabase/Vercel function calls at peak

Since we're using Seedance 2.0 (BytePlus async), the flow is:
`Submit → BytePlus accepts (instant) → poll DB/BytePlus for status → download + re-upload to Supabase`

The bottleneck is **not the VPS** — it's BytePlus Seedance capacity and our Supabase connection pool.

**Key bottlenecks ranked by severity (Simple Video only):**

| # | Bottleneck | Impact | Severity |
|---|---|---|---|
| 1 | BytePlus Seedance 2.0 rate limits (unknown) | Could cap total concurrent video jobs | 🔴 Critical (unknown) |
| 2 | Supabase connection pool exhaustion | Serverless functions spike = connection errors | 🔴 Critical |
| 3 | Per-user rate limit too low (10/hr) for demo | Users hit limit after 10 videos, frustrating at hackathon | 🟠 Medium |
| 4 | Video download + re-upload on Vercel (maxDuration=120) | Large videos may timeout if provider is slow | 🟠 Medium |
| 5 | No monitoring — blind to outages | Silent failures undetected | 🟠 High |
| 6 | Supabase Storage bandwidth (250 GB/mo on Pro) | 600 videos × avg 50 MB = 30 GB — well within limit | 🟢 Low |
| 7 | Vercel plan unknown (Hobby = 60s timeout) | Could kill download/upload step | 🟠 High if Hobby |

---

## BytePlus: What to Check and Request

Since you have a BytePlus relationship and can escalate, this is your highest-leverage action. Here's exactly what to ask them:

### Questions to Ask BytePlus
1. **Concurrent task limit for Seedance 2.0**: How many video generation tasks can we have running simultaneously on our account? (Default is often 5–20 for standard accounts)
2. **Per-minute / per-hour submission rate limit**: How many `POST /contents/generations/tasks` calls can we make per minute?
3. **Throughput per task**: What is typical queue wait time on their side when load is high? (Affects our <2min SLA)
4. **Can they reserve capacity for us for the hackathon day?** Dedicated capacity or priority queue for a specific time window
5. **Seedance 2.0 ETA and API compatibility**: Will the API endpoint/schema change from 1.5, or is it a model swap? Our code points to `seedance-1-5` in model enum — do we need to update that?
6. **Webhook support**: Does Seedance 2.0 support webhooks instead of polling? Webhooks would eliminate the Vercel polling load entirely
7. **Rate limit error format**: What HTTP status + body do they return when we hit rate limits? (Currently we may not handle this gracefully — need to verify)

### What to Request
- **Raise concurrent task limit to 50–100** for our account ahead of hackathon
- **Pre-notify them of expected traffic spike** (date, estimated 500–800 submissions over 4 hours)
- **Webhook endpoint support** if available — game-changer for reliability
- **Priority support contact** on hackathon day in case of issues

---

## Approaches

### Approach A: Minimum Viable Hardening (Recommended)
**Scope:** 1–2 days of work, targeted fixes, low risk
**Focus:** Simple AI Video pipeline only

**Infrastructure fixes:**
1. **Supabase**: Enable PgBouncer connection pooler in dashboard (Settings → Database → Connection Pooling → Transaction mode) — prevents connection exhaustion from serverless spikes
2. **Verify Vercel plan**: If on Hobby, upgrade to Pro before hackathon (the video download+upload step needs >60s timeout; currently set to `maxDuration=120`)
3. **BytePlus capacity**: Request raised concurrent limit + reserve capacity (see BytePlus section above)

**Code changes:**
4. **Raise per-user rate limit** from 10/hr → 30–50/hr for hackathon demo (simple config change in route.ts)
5. **Add global pending job cap**: If total `pending`/`processing` jobs across ALL users > 200, return a friendly "high demand" message with estimated wait — prevents BytePlus quota exhaustion
6. **Graceful BytePlus rate limit handling**: If BytePlus returns 429, catch it and return a user-friendly retry message rather than silently failing
7. **Supabase Storage**: Enable CDN for the `ai_videos` bucket — video delivery to users will be faster and reduces Supabase egress

**Monitoring (30-min setup):**
8. **UptimeRobot** free tier on the Supabase project URL and Next.js app URL — alerts via Slack/email if down
9. **Pre-hackathon smoke test**: Submit 5 test videos the night before to verify the full flow

**Day-of operations:**
10. **Keep Supabase dashboard open** — watch DB connections, storage usage, auth event rate
11. **Keep BytePlus console open** — monitor task queue depth in real time

**Pros:** Fast, low risk, reversible, no architecture changes
**Cons:** Relies on BytePlus cooperating — if they don't raise limits, we're capped by their defaults

---

### Approach B: Add Queue Visibility UI (Nice to Have)
**Scope:** 0.5–1 day of work

Instead of users staring at a spinner for 2 minutes:
- Show "Your video is #N in queue" using a DB count of `status=pending` rows
- Show estimated wait time based on avg completion time
- If BytePlus is overloaded (429 detected), show a banner: "High demand — estimated wait 3–5 min"

**Pros:** Better UX, reduces user frustration, makes load visible
**Cons:** Small extra dev work

---

### Approach C: Webhook-first Architecture (If BytePlus Supports It)
**Scope:** 1–2 days, eliminates polling load entirely

If BytePlus Seedance 2.0 supports webhooks:
- Register a Next.js webhook route `/api/ai-videos/webhook`
- BytePlus calls us when video is ready → we download + upload → update DB row
- Eliminates all client polling traffic (currently the dominant load on Supabase/Vercel at scale)

**Pros:** Cleanest architecture, lowest DB load at scale, no 120s timeout risk
**Cons:** Requires BytePlus webhook support (unconfirmed), new code + security (HMAC verification needed)

---

## Load Testing Plan

### Goals
- Simulate 1,000 concurrent users signing up and using Simple AI Video
- Identify breaking points before hackathon day
- Validate rate limits, connection pool, and BytePlus integration hold under load
- Measure P95/P99 response times against the <2 min SLA

### Recommended Tool: k6

**Why k6:**
- Free, open source, runs locally (no SaaS needed)
- JavaScript scripting — easy to write realistic flows
- Built-in metrics: P95, P99, error rate, throughput
- Grafana Cloud has free tier for storing results if wanted
- `brew install k6` to install on Mac

### Test Scenarios

---

**Scenario 1: Signup Storm**
Simulate 1,000 users all registering within a 10-minute window (realistic hackathon-day pattern).

```
Ramp: 0 → 100 users/min over 10 minutes
Action: POST to Supabase Auth signup endpoint with unique emails
Measure: Auth response time, Supabase DB connections, email rate limit (Supabase: 4/hr on free, 200/hr on Pro)
Pass criteria: P95 < 3s, 0% auth failures
```

**Important:** Supabase Pro sends real confirmation emails — use `@example.com` test addresses or disable email confirmation in Auth settings for the test.

---

**Scenario 2: Authenticated Dashboard Load**
After signup, users navigate to the dashboard.

```
VUs: 500 concurrent
Action: GET /dashboard (authenticated with valid JWT)
Measure: Vercel cold start rate, TTFB, Supabase session validation time
Pass criteria: P95 < 2s TTFB
```

---

**Scenario 3: Video Submission Spike (Critical)**
The most important test — simulate the rush when everyone hits "Generate" at a demo.

```
Ramp: 0 → 200 concurrent video submissions over 60 seconds
Action: POST /api/ai-videos with a realistic prompt + model=seedance-2-0
Measure:
  - DB insert time (should be < 200ms)
  - BytePlus acceptance time (< 3s)
  - Error rate — watch for 429 from BytePlus and our own rate limit errors
  - Total pending jobs in DB (should not spike beyond BytePlus concurrent limit)
Pass criteria: P95 submission < 3s, < 5% error rate, 0% DB errors
```

**Note:** This test will actually submit real BytePlus tasks — coordinate with BytePlus before running at full scale. Run at 20 VUs first to calibrate, then scale up.

---

**Scenario 4: Polling Load (Sustained)**
After submission, every user polls for their result every ~15s for up to 2 minutes.

```
Duration: 10 minutes
VUs: 300 concurrent pollers (each polling every 15s)
Action: GET /api/ai-videos/[id] with valid session
Measure:
  - Supabase connection pool (watch pg connections in dashboard — should stay < 80% of max)
  - 10s debounce working correctly (BytePlus should NOT be hit more than once per 10s per job)
  - Vercel function invocations per minute
Pass criteria: P95 < 1s, Supabase connections < 90% max, 0% 500 errors
```

---

**Scenario 5: End-to-End Flow (Smoke Test)**
Full realistic user journey, not just individual endpoints.

```
VUs: 50 concurrent full flows
Flow: signup → login → navigate to AI videos → submit video → poll until complete or timeout
Measure: Full flow completion rate, end-to-end time (submit to video URL returned)
Pass criteria: > 90% completion rate, median time < 2 min
```

---

### Recommended Test Sequence

Run in this order, 24–48h before hackathon:

1. **Scenario 1** (signup only) — no cost, safe to run
2. **Scenario 2** (dashboard only) — no cost, safe to run
3. **Scenario 3 at 20 VUs** — small BytePlus cost, validate integration
4. **Scenario 4** — no external cost (just DB polling)
5. **Scenario 3 at 100 VUs** — coordinate with BytePlus first
6. **Scenario 5 at 20 VUs** — full flow validation

### What to Watch During Tests

| Dashboard | What to Watch |
|---|---|
| Supabase → Database → Monitoring | Active connections, query duration, cache hit rate |
| Supabase → Auth | Signups per hour, email send rate |
| Supabase → Storage | Bucket size growth, bandwidth |
| Vercel → Analytics | Invocations/min, P99 duration, error rate |
| BytePlus Console | Task queue depth, rejection rate |

### k6 Sample Script Skeleton

```javascript
// k6-video-submission.js
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '1m', target: 50 },   // ramp up
    { duration: '3m', target: 200 },  // sustained load
    { duration: '1m', target: 0 },    // ramp down
  ],
  thresholds: {
    http_req_duration: ['p(95)<3000'],  // 95% of requests < 3s
    http_req_failed: ['rate<0.05'],     // < 5% failure rate
  },
};

export default function () {
  // Step 1: authenticate (use pre-created test accounts)
  const loginRes = http.post('https://your-supabase-url/auth/v1/token?grant_type=password', {
    email: `testuser+${__VU}@example.com`,
    password: 'TestPassword123',
  });
  check(loginRes, { 'login 200': (r) => r.status === 200 });
  const token = loginRes.json('access_token');

  // Step 2: submit video
  const submitRes = http.post(
    'https://a47.vercel.app/api/ai-videos',
    JSON.stringify({ prompt: 'A sunrise over mountains', model: 'seedance-2-0' }),
    { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } }
  );
  check(submitRes, { 'submit 202': (r) => r.status === 202 });

  sleep(15); // simulate user wait between polls
}
```

---

## Key Decisions to Make

1. **Which video product to feature on hackathon day?** Simple (Seedance/Wan) vs. Full pipeline — determines VPS scaling urgency
2. **Acceptable wait time for video generation?** 5 min? 15 min? Determines queue depth tolerance
3. **BytePlus OmniHuman concurrency limit** — can we get this raised before the event?
4. **VPS upgrade budget** — upgrade to KVM4 ($30–50/month extra) just for hackathon week?
5. **Per-user rate limit for hackathon day** — keep at 10/hr or raise?

---

## Open Questions

- **Q1**: What is our BytePlus Seedance 2.0 concurrent task limit and per-minute submission rate limit? **Must check account dashboard + contact BytePlus before hackathon.**
- **Q2**: Does Seedance 2.0 support webhooks? If yes, switch from polling to webhook architecture (eliminates the largest load category).
- ~~**Q3**: What is the Vercel plan?~~ **Resolved: Pro ✅**
- **Q4**: What's the expected video generation pattern — one per user or multiple? Affects per-user rate limit decision (currently 10/hr).

---

## Resolved Questions

- **R1**: Supabase plan = **Pro** ✅ — storage and bandwidth limits are fine for hackathon scale
- **R2**: VPS in critical path? **No** — hackathon features Simple AI Video only, VPS not needed
- **R3**: Signup timing = **all on the day** — auth spike is a real concern, PgBouncer is a must
- **R4**: Video model = **Seedance 2.0** — need to confirm API schema vs 1.5 before hackathon
- **R5 (updated)**: Videos per user = **5–10** → rate limit needs to be raised from 10/hr to at least 15–20/hr
- **R6 (updated)**: Vercel = **Pro** ✅ — `maxDuration=120` is safe
- **R5**: Acceptable wait = **< 2 minutes** — this is the SLA to test against
- **R6**: BytePlus relationship = **yes, can escalate** — use this to request raised limits + reserved capacity

---

## Next Steps

1. Answer Open Questions above
2. Choose Approach (A recommended)
3. Run load tests before hackathon (allow 2–3 days before event)
4. Set up monitoring (UptimeRobot takes 5 minutes)
5. Day-of: have VPS SSH ready, monitor `/health` endpoint manually
