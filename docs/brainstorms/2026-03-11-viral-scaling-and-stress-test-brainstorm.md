# Brainstorm: Viral Scaling (10,000+ Users) & Stress Testing Strategy

**Date:** 2026-03-11
**Status:** Draft
**Author:** Ken (with Claude)
**Companion doc:** `2026-03-11-hackathon-load-scaling-brainstorm.md`

---

## Current Stack Capacity — Honest Assessment

Before talking about 10,000 users, let's be precise about what each layer can handle today.

| Layer | Current Ceiling | Bottleneck |
|---|---|---|
| **Vercel (Next.js)** | ~100,000 req/min | None — auto-scales infinitely, pay-per-use |
| **Supabase Auth** | ~10,000 signups/hr on Pro | Email SMTP (4/hr free, ~200/hr Pro SMTP) |
| **Supabase DB connections** | 60 direct connections (Pro, no pooler) | Connection exhaustion from serverless spikes |
| **Supabase DB connections (with PgBouncer)** | ~1,000+ concurrent | Transaction pooling — this is the fix |
| **Supabase Storage** | 250 GB/mo bandwidth | Fine for hackathon; Pro tier scales |
| **BytePlus Seedance** | Unknown concurrent limit | The true unknown — must confirm |
| **VPS (not used for hackathon)** | 1 job at a time | Irrelevant for Simple AI Video |

**The honest answer:** With PgBouncer enabled and BytePlus limits raised, the current stack can probably handle **2,000–3,000 users** on hackathon day without architectural changes. Beyond that, things start breaking.

---

## Scenario: 10,000 Users — What Breaks First

### The Math

| Metric | 1,000 users | 10,000 users | Factor |
|---|---|---|---|
| Signups/hr peak | ~150/hr | ~1,500/hr | 10× |
| Video submissions/event | ~700 | ~7,000 | 10× |
| Concurrent pollers | ~300 | ~3,000 | 10× |
| Supabase poll calls/min | ~1,800 | ~18,000 | 10× |
| BytePlus concurrent tasks | ~50–100 needed | ~500 needed | 10× |

### What Breaks (in order)

**1. BytePlus Seedance capacity (breaks first)**
Even with a raised limit of 100 concurrent tasks, 7,000 submissions means a backlog of 6,900 queued jobs. At 60s per video, that's a 115-minute wait for the last user. This is a hard ceiling we can't fix on our side — it requires BytePlus to provision more capacity or we need a second BytePlus account.

**2. Supabase connection pool (breaks second)**
18,000 poll calls/min = ~300 requests/second to Supabase. Even with PgBouncer (transaction pooling handles bursts well), sustained 300 req/s of authenticated DB queries will stress the Supabase Pro instance. At some point you'd need Supabase Team/Enterprise or a read replica.

**3. Supabase Auth email (breaks third)**
1,500 signups/hr at hackathon pace. Supabase Pro's built-in SMTP caps at ~200 emails/hr. Beyond that, confirmation emails start queuing and failing. Fix: configure a custom SMTP (Resend, SendGrid) with higher throughput.

**4. Vercel (doesn't break)**
Vercel serverless is genuinely auto-scaling. 10,000 users creates more invocations and costs more money, but it won't go down. This layer is not a concern.

**5. Storage bandwidth (~OK at hackathon scale)**
7,000 videos × 20 MB average = 140 GB in one day. Supabase Pro is 250 GB/month. This **would exceed the monthly limit in one event** — need to upgrade to Team ($599/mo) or configure Supabase Storage with a custom S3 bucket (Alibaba Cloud OSS) to handle the overflow.

---

## The 10,000-User Plan

### Phase 1: Hardening (do before hackathon — covers 1,000–3,000 users)
*Cost: ~$0–100 extra/month*

1. Enable **Supabase PgBouncer** (connection pooler) — 2 clicks in dashboard
2. Configure **custom SMTP** (Resend free tier: 3,000 emails/day) for auth emails
3. Contact BytePlus — raise concurrent limit to 100+
4. Add **global pending job cap** in code — show queue position UI
5. Enable **Supabase Storage CDN** — video delivery via CDN, reduces origin load

### Phase 2: Growth Mode (if 3,000–10,000 users become regular)
*Cost: ~$200–500/month extra*

6. **Supabase Team plan** ($599/mo) — removes storage limits, adds read replicas, PITR backups
7. **Second BytePlus account** — doubles Seedance concurrent capacity (coordinate with BytePlus)
8. **Switch Supabase Storage → Alibaba Cloud OSS** for video files — cheaper egress, unlimited scale, already in your stack
9. **Add a server-side submission queue** (BullMQ + Redis or Supabase queue) — rate-paces BytePlus submissions so bursts don't cause 429s
10. **Webhook architecture** (if BytePlus supports it) — eliminates polling load entirely

### Phase 3: Gone Viral (10,000+ sustained daily users)
*Cost: ~$1,000–3,000/month — business decision*

11. **Multi-region Vercel** — serve users from closest region (Asia, US, EU)
12. **Supabase Enterprise** or migrate to **self-hosted Postgres on Alibaba RDS** — removes all connection and storage limits
13. **Multiple BytePlus accounts** or negotiate enterprise tier
14. **Alibaba Cloud ECS** for the production video pipeline (see ECS section below)
15. **CDN for all assets** — Alibaba CDN or Cloudflare in front of everything

---

## Do We Need ECS (Elastic Compute / Auto-Scaling VMs)?

### What ECS Is

ECS (Alibaba Cloud Elastic Compute Service) = virtual machines that can be scaled horizontally. You define a template (CPU, RAM, Docker image) and an auto-scaling group spins up/down instances based on load. AWS equivalent: EC2 Auto Scaling. GCP: Managed Instance Groups.

### For the Simple AI Video Path: No

The simple AI video flow is:
```
User → Vercel (serverless) → BytePlus (external API) → Supabase
```

**Vercel is already ECS.** It's serverless compute that auto-scales to any number of concurrent requests. You don't manage instances. The bottleneck is BytePlus (external) and Supabase (DB), not your compute layer.

Adding ECS here would mean replacing Vercel with self-managed Node.js servers on Alibaba Cloud — more ops work, more cost, same result. **Not worth it for this path.**

### For the Production VPS Pipeline: Yes, Eventually

The production pipeline (VPS at `72.62.254.27`) is the opposite — a single VM with a fixed capacity ceiling. This is exactly the use case for ECS:

```
Job submitted → Queue (Redis) → ECS Auto-Scaling Group picks up job → processes video → uploads result
```

With ECS you could:
- Run 0 workers when no jobs (zero cost)
- Auto-scale to 10 workers under load
- Each worker processes a job independently
- If a worker crashes, the job goes back to the queue

**But: this is a 1–2 week engineering project** and is not needed for hackathon day (VPS pipeline not in scope).

### Decision Framework: When to Add ECS

| Trigger | Action |
|---|---|
| Simple video hits BytePlus limit consistently | Add second BytePlus account, not ECS |
| Production pipeline queue depth > 20 jobs regularly | Add ECS workers for VPS pipeline |
| Vercel costs > $500/mo | Evaluate moving API routes to self-hosted ECS |
| You need GPU compute (e.g. running your own model) | ECS with GPU instances on Alibaba |

**Verdict: Not needed now. Revisit if production pipeline becomes the main product at scale.**

---

## Stress Testing Strategy

### The Right Mental Model

Stress testing has two goals:
1. **Find the breaking point** before users do
2. **Verify fixes work** after you harden the system

You run it in this order: harden → test → find new bottleneck → harden again → test again. It's a loop, not a one-time thing.

---

### Tool Recommendation: k6

**Why k6 over alternatives:**
- Free, open source, runs on your Mac — no SaaS account needed
- JavaScript-based scripts — easy to write realistic multi-step flows
- Built-in metrics: P50/P95/P99, error rate, throughput, data sent/received
- Can ramp users up/down in stages (realistic traffic shape)
- Can run distributed from multiple machines if you need to simulate 10,000 users (k6 Cloud, free tier available)

**Install:** `brew install k6`

---

### Test 1: Auth Stress Test (Safe — No Cost)

Simulates 1,000 signups in 10 minutes.

```javascript
// tests/k6/signup-storm.js
import http from 'k6/http';
import { check } from 'k6';

const SUPABASE_URL = 'https://cfsktcwxalknmohpuocg.supabase.co';

export const options = {
  stages: [
    { duration: '2m', target: 100 },  // ramp to 100 VUs
    { duration: '6m', target: 200 },  // hold at 200 VUs (1,200 signups/min)
    { duration: '2m', target: 0 },    // ramp down
  ],
  thresholds: {
    http_req_duration: ['p(95)<3000'],
    http_req_failed: ['rate<0.01'],   // less than 1% failure
  },
};

export default function () {
  // Use fake emails — won't trigger real SMTP
  const email = `loadtest+${Date.now()}-${Math.random()}@example.com`;

  const res = http.post(
    `${SUPABASE_URL}/auth/v1/signup`,
    JSON.stringify({ email, password: 'LoadTest123!' }),
    { headers: { 'Content-Type': 'application/json', 'apikey': __ENV.SUPABASE_ANON_KEY } }
  );

  check(res, {
    'signup 200': (r) => r.status === 200,
    'has user id': (r) => r.json('user') !== null,
  });
}
```

**Run:** `SUPABASE_ANON_KEY=xxx k6 run tests/k6/signup-storm.js`
**Watch:** Supabase Dashboard → Auth → Users (watch signups/min), Database → Monitoring (connections)
**Safe to run:** Yes — `@example.com` addresses, no real emails sent if you turn off email confirmation

---

### Test 2: Dashboard Load (Safe — No Cost)

500 concurrent authenticated users hitting the dashboard.

```javascript
// tests/k6/dashboard-load.js
import http from 'k6/http';
import { check, sleep } from 'k6';

// Pre-create 50 test accounts manually, store tokens here
const TEST_TOKENS = JSON.parse(open('./test-tokens.json'));

export const options = {
  vus: 500,
  duration: '5m',
  thresholds: {
    http_req_duration: ['p(95)<2000'],
    http_req_failed: ['rate<0.01'],
  },
};

export default function () {
  const token = TEST_TOKENS[__VU % TEST_TOKENS.length];

  const res = http.get('https://a47.vercel.app/dashboard', {
    headers: { Cookie: `sb-access-token=${token}` },
  });

  check(res, { 'dashboard 200': (r) => r.status === 200 });
  sleep(5); // user spends 5s on page before next action
}
```

**Pre-step:** Create 50 test user accounts, log in, save their JWT tokens to `test-tokens.json`

---

### Test 3: Video Submission Spike (Costs Money — Coordinate with BytePlus First)

The critical test. Ramp to 200 concurrent video submissions.

```javascript
// tests/k6/video-submission-spike.js
import http from 'k6/http';
import { check, sleep } from 'k6';

const TEST_TOKENS = JSON.parse(open('./test-tokens.json'));
const APP_URL = 'https://a47.vercel.app';

export const options = {
  stages: [
    { duration: '30s', target: 20 },   // Start small — validate first
    { duration: '2m',  target: 100 },  // Scale to 100
    { duration: '2m',  target: 200 },  // Peak load
    { duration: '1m',  target: 0 },    // Ramp down
  ],
  thresholds: {
    http_req_duration: ['p(95)<5000'],  // 5s to accept submission
    http_req_failed: ['rate<0.05'],     // < 5% error rate
  },
};

const PROMPTS = [
  'A futuristic city skyline at sunset',
  'Ocean waves crashing on a rocky shore',
  'A forest path in autumn with falling leaves',
  'Time-lapse of clouds over mountains',
  'A busy street market in Southeast Asia',
];

export default function () {
  const token = TEST_TOKENS[__VU % TEST_TOKENS.length];
  const prompt = PROMPTS[Math.floor(Math.random() * PROMPTS.length)];

  const res = http.post(
    `${APP_URL}/api/ai-videos`,
    JSON.stringify({
      prompt,
      model: 'seedance-1-5', // use 1.5 until 2.0 API confirmed
      options: { ratio: '16:9', duration: 5 },
    }),
    {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
    }
  );

  check(res, {
    'accepted 202': (r) => r.status === 202,
    'has video id': (r) => r.json('id') !== null,
  });

  sleep(30); // don't hammer — wait 30s between submissions per VU
}
```

**Run order:**
1. First run with `target: 10` only (1-stage) — validate integration
2. Then ramp to 50 — check BytePlus console for queue depth
3. Only go to 200 after BytePlus confirms capacity is raised

---

### Test 4: Polling Endurance (Safe — No Cost)

300 users all polling for video status simultaneously for 10 minutes.

```javascript
// tests/k6/polling-endurance.js
import http from 'k6/http';
import { check, sleep } from 'k6';

// Pre-generate 300 video IDs that are in 'processing' state
// Or use IDs of videos that completed — the route returns fast for terminal states
const VIDEO_IDS = JSON.parse(open('./test-video-ids.json'));
const TEST_TOKENS = JSON.parse(open('./test-tokens.json'));

export const options = {
  vus: 300,
  duration: '10m',
  thresholds: {
    http_req_duration: ['p(95)<1000'],   // poll response < 1s
    http_req_failed: ['rate<0.001'],     // near-zero errors
  },
};

export default function () {
  const token = TEST_TOKENS[__VU % TEST_TOKENS.length];
  const videoId = VIDEO_IDS[__VU % VIDEO_IDS.length];

  const res = http.get(`https://a47.vercel.app/api/ai-videos/${videoId}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  check(res, { 'poll 200': (r) => r.status === 200 });

  sleep(10); // poll every 10s (matches app's debounce)
}
```

**Key thing to watch:** Supabase Dashboard → Database → Monitoring → Active connections. If it spikes toward the connection limit, PgBouncer isn't working or isn't in transaction mode.

---

### Test 5: Full End-to-End Flow (Costs Money)

The most realistic test — full user journey from signup to video received.

```javascript
// tests/k6/e2e-flow.js
import http from 'k6/http';
import { check, sleep } from 'k6';

const SUPABASE_URL = 'https://cfsktcwxalknmohpuocg.supabase.co';
const APP_URL = 'https://a47.vercel.app';

export const options = {
  vus: 50,
  duration: '15m',
  thresholds: {
    'video_completed': ['rate>0.85'],  // >85% of videos must complete
    http_req_failed: ['rate<0.05'],
  },
};

export function setup() {
  // nothing — users sign up as part of the test
}

export default function () {
  // 1. Sign up
  const email = `e2e+${__VU}-${Date.now()}@example.com`;
  const signupRes = http.post(
    `${SUPABASE_URL}/auth/v1/signup`,
    JSON.stringify({ email, password: 'LoadTest123!' }),
    { headers: { 'Content-Type': 'application/json', 'apikey': __ENV.SUPABASE_ANON_KEY } }
  );
  const token = signupRes.json('access_token');
  check(signupRes, { 'signup ok': (r) => token !== null });

  sleep(2);

  // 2. Submit video
  const submitRes = http.post(
    `${APP_URL}/api/ai-videos`,
    JSON.stringify({ prompt: 'A sunrise over mountains', model: 'seedance-1-5' }),
    { headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } }
  );
  check(submitRes, { 'submit accepted': (r) => r.status === 202 });
  const videoId = submitRes.json('id');

  // 3. Poll until complete (max 2 min)
  let completed = false;
  for (let i = 0; i < 12; i++) {  // 12 × 10s = 2 min
    sleep(10);
    const pollRes = http.get(`${APP_URL}/api/ai-videos/${videoId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const status = pollRes.json('status');
    if (status === 'completed' || status === 'failed') {
      completed = status === 'completed';
      break;
    }
  }

  // Custom metric — track completion rate
  check(null, { 'video_completed': () => completed });
}
```

---

### Recommended Test Sequence & Schedule

```
T-7 days:  Test 1 (signup) + Test 2 (dashboard) — safe, run any time
T-5 days:  Test 3 at 10 VUs — validate BytePlus integration works
T-3 days:  Test 4 (polling endurance) — validate PgBouncer is working
T-2 days:  Test 3 at 100 VUs — coordinate with BytePlus, confirm limits raised
T-1 day:   Test 5 at 20 VUs — full flow validation, smoke test
T-0 (day): Manual 5-video smoke test in morning before event opens
```

### Monitoring Dashboard Setup (Day-Of)

Open these in separate browser tabs before the event starts:

| Tab | URL | What to Watch |
|---|---|---|
| Supabase DB | Dashboard → Database → Monitoring | Active connections (stay < 80% of max) |
| Supabase Auth | Dashboard → Authentication | Signups/hr, email queue |
| Supabase Storage | Dashboard → Storage | `ai_videos` bucket size, bandwidth |
| Vercel | vercel.com/team → Analytics | Invocations/min, P99 duration, error rate |
| BytePlus | console.bytepluses.com | Task queue depth, rejection rate |

---

## ECS / Auto-Scaling: Full Analysis

### What Problem ECS Solves

ECS (Elastic Compute Service — Alibaba) or any equivalent auto-scaling VM group solves **stateful compute that needs to scale horizontally**. The pattern:

```
Load Balancer
    ↓
[Worker 1] [Worker 2] [Worker 3]  ← auto-scale up/down
    ↓           ↓           ↓
  [Shared Queue — Redis or DB]
```

You define a minimum/maximum instance count, a scaling trigger (CPU > 70%, queue depth > 10), and Alibaba automatically provisions/terminates VMs.

### Why We Don't Need It Now (for Simple AI Video)

The Simple AI Video flow has **no stateful compute on our side**:

```
User → Vercel Serverless (stateless) → BytePlus (their compute) → Supabase
```

Vercel is already ECS. It scales from 0 to 10,000 concurrent function invocations automatically. The bottleneck is BytePlus (external, can't ECS it) and Supabase (database, can't ECS it either — databases don't scale that way). Adding our own ECS workers here would just replicate what Vercel already does, with more ops overhead.

**Adding ECS to the simple video path = solving the wrong problem.**

### When We DO Need ECS (Production Pipeline)

The production pipeline has stateful compute we own:

```
Job Queue → [VPS Worker — 1 instance, 2 vCPU, 8 GB RAM]
               ↓
         FFmpeg + Remotion + TTS + I2V + b-roll
               ↓
          Supabase Storage
```

This is exactly the ECS use case:
- The VPS is the bottleneck — fixed capacity
- Jobs are queue-able — natural fit for worker pool
- Work is stateless per-job — each job is independent

**ECS architecture for production pipeline:**
```
runs table (Supabase) acts as the queue
    ↓
Alibaba ECS Auto-Scaling Group (1–10 worker VMs)
    ↓ each worker polls for pending jobs
    ↓ processes one job
    ↓ uploads result to Supabase Storage
    ↓ marks job complete
```

**Cost:** ~$50–150/month per ECS worker (Alibaba ECS c6 2-core 8GB). With auto-scaling, idle time costs nothing if you scale to 0.

### ECS Decision: Before or After?

| Situation | Recommendation |
|---|---|
| Hackathon: 1,000 users, Simple AI Video | **No ECS** — Vercel is already auto-scaling |
| 10,000 users, Simple AI Video | **No ECS** — fix BytePlus limits + Supabase pooling |
| Production pipeline becomes primary product | **Yes ECS** — replace single VPS with worker pool |
| You want to run your own video model (GPU) | **Yes ECS with GPU** — Alibaba GN6 GPU instances |
| Budget is a concern right now | **No ECS** — adds $100–500/month ops cost |

**The single biggest scaling win is free: enable Supabase PgBouncer + contact BytePlus. ECS is a phase 3 concern.**

---

## Summary: Scaling Ceiling by Phase

| Phase | Users | Stack Changes | Cost Delta |
|---|---|---|---|
| **Now** | Up to ~1,000 | Nothing | $0 |
| **Hackathon ready** | Up to ~3,000 | PgBouncer + BytePlus limits + rate limit fix | $0–50 |
| **Growth** | Up to ~10,000 | Custom SMTP + BytePlus 2nd account + server queue + Supabase Team | +$800/mo |
| **Viral** | 10,000+ sustained | ECS for production pipeline + Alibaba OSS for storage + CDN | +$1,500–3,000/mo |

**The architecture is more scalable than it looks.** Vercel + Supabase + BytePlus (external API) is a genuinely serverless-friendly stack. The main ceiling is BytePlus's account limits — which is a business relationship problem, not an engineering problem.
