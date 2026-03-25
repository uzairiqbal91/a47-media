# BytePlus: What to Ask & Why — Reference Doc

**Date:** 2026-03-11
**Purpose:** Reference for the BytePlus conversation before hackathon day

---

## What We Need From BytePlus

### Question 1: Concurrent Task Limit for Seedance 2.0
**Ask:** "How many video generation tasks can run simultaneously on our account?"

**Why:** BytePlus caps how many videos your account can have generating at the same time. If the limit is 20 and 200 users submit simultaneously, 180 get silently rejected. Our code currently doesn't handle this gracefully — the job just fails in the DB with no friendly message to the user.

**Best case:** They raise it to 100–200 concurrent tasks for hackathon day.
**Worst case:** Limit stays at 20, users see unexplained failures, chaos ensues.

---

### Question 2: Per-Minute / Per-Hour Submission Rate Limit
**Ask:** "How many POST requests to `/contents/generations/tasks` can we make per minute?"

**Why:** Separate from concurrent tasks. Even if async jobs are fine, you can be rate-limited on how fast you *submit* new ones. 200 users hitting Generate simultaneously = 200 API calls in ~5 seconds. If BytePlus allows only 30/min, 170 calls get 429 rejected.

**Best case:** Rate is 100+/min → no server-side queue needed.
**Worst case:** Low rate limit → we need to add a submission queue that paces requests, which is extra dev work.

---

### Question 3: Seedance 2.0 API Compatibility
**Ask:** "What is the model ID string for Seedance 2.0? Does the API endpoint or request schema change from 1.5?"

**Why:** Our code has `model: 'seedance-1-5'` hardcoded. If Seedance 2.0 uses a different string (e.g. `seedance-2-0`), every single video submission will fail with a 400 error. This is a silent breaking change — the rest of the code is fine but the wrong model string = 100% failure rate.

**Best case:** They confirm the new model ID, we do a 1-line code change.
**Worst case:** We don't ask, launch with wrong string, 100% of videos fail at the event.

---

### Question 4: Webhook / `callback_url` Confirmation
**Status:** ✅ FOUND — `callback_url` parameter exists in the "Create a video generation task" API ([docs](https://docs.byteplus.com/en/docs/ModelArk/1520757))

**Ask:** "We found the `callback_url` parameter in your video generation task API. Can you confirm: (a) it works with Seedance 2.0, (b) the callback body includes the video URL when status is `succeeded`, and (c) there are any rate limits on callback delivery?"

**Why:** We plan to use `callback_url` to replace polling. The docs say it retries 3x within 5 seconds and supports statuses: queued, running, succeeded, failed, expired. We need to confirm the callback payload includes everything we need (especially the video download URL) so we can download+reupload in the webhook handler.

**Best case:** Confirmed working with Seedance 2.0 → implement webhook + reduced polling → ~75% load reduction.
**Worst case:** `callback_url` is only for certain models or doesn't include video URL → keep polling with optimizations.

**Brainstorm doc:** `docs/brainstorms/2026-03-11-webhook-polling-migration-brainstorm.md`

---

### Question 5: Reserve Capacity for Hackathon Day
**Ask:** "We're expecting 500–800 video submissions over a 4-hour window on [hackathon date]. Can you reserve dedicated capacity or give us priority queue access for that window?"

**Why:** Even if your account limit is raised, BytePlus's shared infrastructure can be slow on a busy day. Pre-reserving is like booking a restaurant vs. walking in — you're guaranteed throughput.

**Best case:** BytePlus assigns dedicated capacity + provides a support contact on the day.
**Worst case:** Can't reserve → generation times balloon from 30s to 3+ min on their end → breach <2 min SLA.

---

### Question 6: Rate Limit Error Format
**Ask:** "When our account hits a rate limit or concurrent task limit, what HTTP status code and response body do you return?"

**Why:** Our current code treats all BytePlus errors the same — the job goes to `failed` state. If we know the exact 429 format, we can catch it specifically and show "high demand — try again in 30 seconds" instead of "your video failed." This is the difference between users thinking the product is broken vs. waiting patiently.

**Best case:** We handle 429 gracefully, show friendly message, auto-retry after delay.
**Worst case:** We don't know the format → all rate limit errors look like failures → users spam retry → makes overload worse.

---

### Question 7: Typical Video Generation Time Under Load
**Ask:** "What is the typical queue wait time on your side when many tasks are submitted simultaneously? What's the P95 time to complete a Seedance 2.0 video under normal and high load?"

**Why:** Our SLA is <2 minutes end-to-end. If BytePlus takes 90 seconds on their side under load, that leaves us only 30 seconds for download + upload + DB operations. We need to know if our SLA is achievable at scale.

**Best case:** P95 < 60s even under load → our <2 min SLA is achievable.
**Worst case:** P95 > 90s under load → we need to revise user expectations upfront ("videos take 3–5 min").

---

## Summary: What to Request

| Ask | Priority | Impact |
|---|---|---|
| Raise concurrent task limit to 100+ | 🔴 Critical | Eliminates silent rejections at scale |
| Confirm Seedance 2.0 model ID string | 🔴 Critical | Prevents 100% failure rate |
| Reserve capacity for hackathon date/time | 🔴 Critical | Guarantees throughput SLA |
| Confirm rate limit error format (429 body) | 🟠 High | Enables graceful degradation |
| Webhook support | 🟠 High | Reduces infrastructure load ~70% |
| Per-minute submission rate limit | 🟠 High | Determines if we need a server queue |
| P95 generation time under load | 🟡 Medium | Validates <2 min SLA is achievable |

---

## Meeting #1 Results (Mar 11, 2026)

Attendees: Ken, Alex (BytePlus account manager)

### ✅ Answered

| Question | Answer |
|---|---|
| Concurrent task limit | Currently **50**. Possible increase to **100** — pending product team approval |
| Credits / billing | **$20,000 credit** to Ken's single API account. **200 credits per participant** (~3 min video). No need to credit 600 individual accounts |
| CDA 2.0 access | Requires **company whitelisting** (internal use only, IP compliance — no Disney/Netflix content). Policy may open to all by end of month |
| Commercial reselling | CDA 1.5 allowed reselling; 2.0 policy undecided. Contract required post-hackathon |
| TOS storage | Confirmed **S3-compatible**, CDN available |
| Reserve capacity | Discussed — **peak load window 2-3pm March 28** identified |

### ⏳ Partially Answered / Needs Follow-Up

| Question | Status | What's missing |
|---|---|---|
| Concurrency increase to 100 | Pending product team approval | Need confirmed YES before March 28 |
| Webhook / `callback_url` | "Unclear" per meeting | Show Ben/Dylan the docs screenshot — needs technical confirmation |
| Queue system | Celery was suggested by BytePlus | Not needed — see `webhook-polling-migration-brainstorm.md` |

### ❌ Not Discussed

| Question | Priority |
|---|---|
| Seedance 2.0 exact model ID string | 🔴 Critical |
| Per-minute submission rate limit | 🟠 High |
| Rate limit error format (429 body) | 🟠 High |
| P95 generation time under load | 🟡 Medium |
| TOS pricing + lifecycle rules | 🟡 Medium |

---

## Questions for Technical Deep-Dive (Ben/Dylan)

Next session with solutions architects. 5 questions, ordered by priority.

---

### 1. Concurrency Increase — Confirmation Needed

Last meeting confirmed current limit is **50 concurrent tasks**, with a possible increase to **100** pending product team approval.

**What we need:**
- Confirmed approval for the increase — when will we know?
- What is the exact error code and response body when a task is rejected at the cap? (We need to catch this and show users a friendly "high demand" message instead of a generic failure)
- If 100 is the hard max, we'll need to implement a server-side queue to pace submissions for 600 participants — is there any way to go higher?

---

### 2. Seedance 2.0 / CDA 2.0 — API Docs + Prompt Guidelines

We currently integrate with Seedance 1.5 using model ID `seedance-1-5`. We need to migrate to 2.0 before March 28.

**What we need:**
- The API documentation for CDA 2.0 once available — model ID string, endpoint, request body schema
- Any breaking changes from 1.5 → 2.0 that would require code changes on our side
- **Prompt guidelines** — are there best practices for writing prompts that produce better results on 2.0? Any new parameters (aspect ratio, duration options, quality settings)?
- Whitelisting timeline — we need access before March 28 to test and verify our integration works

---

### 3. Webhook Support (`callback_url`) — Why We Need This

We found a `callback_url` parameter in the [Create Video Generation Task docs](https://docs.byteplus.com/en/docs/ModelArk/1520757). Last meeting said webhook support was "unclear" — we need a definitive answer.

**Why this is critical for us:**

Our current system works like this: after a user submits a video, their browser asks our server "is it done yet?" every 15 seconds. Our server then calls BytePlus's API to check. At hackathon scale:

- **600 users** each with a video generating
- Each user's browser polls every **15 seconds**
- That's **2,400 API calls per minute** — just to check status
- Each call hits our server (Vercel) AND your API — load on both sides

With `callback_url`, BytePlus would **push** the result to us when the video is ready. Instead of 2,400 calls/min, we get **~150 callbacks total** (one per completed video). That's a **~95% reduction** in API traffic.

**What we need confirmed:**
- Does `callback_url` work with CDA 2.0?
- When status is `succeeded`, does the callback body include the video download URL?
- What is the exact JSON structure of the callback payload?
- Retry behavior — the docs say 3 retries within 5 seconds if no acknowledgment. Is that correct?
- Any rate limits on callback delivery?

**If webhooks are not available**, we'll keep polling but need to know the exact rate limits (Question 1) so we can throttle appropriately.

---

### 4. TOS (Torch Object Storage) — Setup + Guidance

We currently store generated videos on Supabase (PostgreSQL-based storage). At hackathon scale (5,000+ videos, ~75 GB), we'd prefer to use BytePlus TOS since:
- Videos are already generated on BytePlus infrastructure — same network, faster transfers
- S3-compatible means minimal code changes on our side
- CDN for delivery to users

**What we need:**
- Is TOS already active on our account? If not, how do we activate it?
- Setup guidance — bucket creation, access keys, region (we want `ap-southeast-1` for Singapore)
- Pricing for storage + egress bandwidth
- Does TOS support **lifecycle rules** (auto-delete videos after N days)? We don't want to accumulate storage costs from one-off hackathon videos
- Can we use the same IAM/access keys as ModelArk, or do we need separate credentials?

---

### 5. Joint Stress Test Session — Verify System Under Load

We want to run a **controlled load test before March 28** to verify both our platform and BytePlus's infrastructure can handle the hackathon load. We'd rather discover problems in a test than on event day.

**What we're proposing:**
- A **scheduled 30-minute window** where we fire 100-200 concurrent video generation requests at the API
- This tests: concurrency limits, queue behavior, generation time under load, callback delivery (if confirmed), and our error handling
- Ideally with the concurrency increase already applied so we're testing the actual hackathon configuration
- We'd appreciate having a **BytePlus engineer on standby** during the test to monitor their side (queue depth, GPU utilization, error rates)

**What we need from BytePlus:**
- Agree on a date/time for the stress test (ideally March 18-21, giving us a week to fix any issues)
- Temporary test credits or confirmation the test won't eat into the $20K hackathon allocation
- A shared Slack/Teams channel or point of contact during the test for real-time coordination

---

### Template Email for Ben/Dylan

> Hi Ben/Dylan,
>
> Following up from our meeting with Alex. We have 5 questions for the technical deep-dive. Our hackathon is **March 28** with **~600 participants** generating videos.
>
> 1. **Concurrency increase** — Has the 50 → 100 increase been approved? What error format do we get when we hit the cap?
>
> 2. **CDA 2.0 API docs + prompt guidelines** — We need the model ID string, any schema changes from 1.5, and prompt best practices. When will docs be available + whitelisting completed?
>
> 3. **Webhook / `callback_url`** — We found this in the video generation task docs. Does it work with CDA 2.0? This is our biggest infrastructure question — without it, 600 users polling creates 2,400 API calls/min. With it, we get ~150 callbacks total.
>
> 4. **TOS storage setup** — Is it active on our account? We want to store generated videos there (same network, CDN, lifecycle rules).
>
> 5. **Joint stress test** — Can we schedule a 30-min load test window (March 18-21) where we fire 100-200 concurrent requests with a BytePlus engineer monitoring your side?
>
> Looking forward to the session. Thanks!
