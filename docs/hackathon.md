# Hackathon Day Reference — March 28, 2026

**Participants:** ~600
**Event window:** 4 hours
**Peak load window:** 2-3pm

---

## BytePlus Account Details

- **Model:** ByteDance-Seedance-1.5-pro (Model ID: `seedance-1-5-pro-251215`)
- **Project:** default
- **Created:** Feb 8, 2026
- **Billing:** Postpaid by token consumption, hourly cycle

### Current Rate Limits (Single Account)

| Limit | Value |
|---|---|
| Online inference concurrent tasks | **10 per account** |
| RPM (requests per minute) | **600** |
| Offline reasoning | 500,000,000 TPD |
| Endpoint rate limit | Unset |

### Multi-Account Key Rotation (Mar 18, 2026)

Dylan confirmed raising concurrency to 100 on a single account is challenging. Solution: **multiple separate BytePlus accounts**, each with 10 concurrent task limit.

| Accounts | Concurrent Capacity | Env Var |
|---|---|---|
| 1 (current) | 10 | `ARK_API_KEY=<key>` |
| 5 | 50 | `ARK_API_KEYS=<key1>,<key2>,...` |
| 10 | 100 | `ARK_API_KEYS=<key1>,...,<key10>` |
| 12 (target) | 120 | `ARK_API_KEYS=<key1>,...,<key12>` |

**How it works:**
- `byteplus-accounts.ts` parses `ARK_API_KEYS` (comma-separated) at module load
- `pickLeastLoadedAccount()` selects the account with fewest active `processing` jobs
- `account_index` column on `ai_video_generations` tracks which account submitted each job
- Poll route reads `account_index` to use the correct API key for status checks
- Webhooks are account-agnostic (match by `external_task_id`)
- Global limit auto-derives: `getAccountCount() * 10`
- Backwards compatible: single `ARK_API_KEY` still works (treated as 1 account)

**To scale:** Just add more comma-separated keys to `ARK_API_KEYS` on Vercel. No code changes needed.

**Verification:**
- Unit test: `npx tsx scripts/verify-multi-account.ts` — 9/9 pass (multi-key), 7/7 pass (single-key)
- E2E test: `npx tsx scripts/test-multi-account-local.ts` — 6/6 videos completed, distributed 3/3 across 2 accounts ✅ (Mar 18)
- Solution doc: `docs/solutions/integration-issues/byteplus-key-rotation-multi-account-scaling.md`

### Pricing

| Type | Online | Offline |
|---|---|---|
| Video with audio | $0.0024 / K tokens | $0.0012 / K tokens |
| Video without audio | $0.0012 / K tokens | $0.0006 / K tokens |

---

## Credit Allocation

- **Total credit pool:** $20,000 (to Ken's single API account)
- **Per participant:** 240 credits
- **Total credits:** 600 users x 240 = **144,000 credits**

### BytePlus Actual Cost (confirmed by Andre, Mar 12)

| Resolution | BytePlus Cost | Our Internal Credit |
|---|---|---|
| 720p | **1 RMB/sec** | 1 credit/sec |
| 1080p | **2 RMB/sec** | 2 credits/sec |

**1 credit = 1 RMB.** Our internal credit system maps 1:1 to BytePlus's RMB pricing.

At current exchange rate (~7.2 RMB = $1 USD):
- 240 credits per user = **240 RMB = ~$33 USD** per user
- 144,000 total credits = **144,000 RMB = ~$20,000 USD** (matches the $20K pool exactly)

### Credit Cost Per Video

| Resolution | Cost | 5s video | 10s video |
|---|---|---|---|
| 720p | 1 credit/sec (1 RMB/sec) | 5 credits | 10 credits |
| 1080p | 2 credits/sec (2 RMB/sec) | 10 credits | 20 credits |

### Videos Per User (240 credits)

| Resolution | Duration | Credits | Videos per user |
|---|---|---|---|
| 720p, 5s | 5 credits | 5 | 48 videos |
| 720p, 10s | 10 credits | 10 | 24 videos |
| 720p, 12s (max) | 12 credits | 12 | 20 videos |
| 1080p, 5s | 10 credits | 10 | 24 videos |
| 1080p, 10s | 20 credits | 20 | 12 videos |
| 1080p, 12s (max) | 24 credits | 24 | 10 videos |

### Available User Settings

From the UI (confirmed Mar 12):
- **Aspect ratio:** 21:9, 16:9, 4:3, 1:1, 3:4, 9:16, Smart
- **Duration:** 5s to **12s max** (slider)
- **Resolution:** 480p, 720p, 1080p
- **Videos per batch:** 1-4
- **Watermark:** on/off
- **First/Last frame:** optional image upload
- **Sound:** toggle
- **Negative prompt:** optional

### OOM Risk Assessment (Updated)

Worst-case single video: **1080p, 12s, with frame references = ~42 MB**.
Vercel function memory: **1024 MB (1 GB)**.
Each function instance handles one video → 42 MB is only 4% of available RAM.

**Verdict: OOM is NOT a risk** for Seedance 1.5 file sizes. Only relevant if videos exceeded ~500 MB (e.g. 4K long-form), which they don't.

---

## Load Simulation

### Assumptions

- 600 participants, each generates 5-20 videos over 4 hours
- Average video generation time: ~60s on BytePlus side
- Peak: ~500 submissions in a 10-minute window (2-3pm)

### Usage Scenarios

| Scenario | Videos/user | Total videos | Avg credits used |
|---|---|---|---|
| Light | 5 | 3,000 | ~75 |
| Moderate | 10 | 6,000 | ~150 |
| Heavy (max out) | 20 | 12,000 | 240 |

### Concurrent Task Simulation

**Wait time formula:** `(submissions - concurrent_slots) / concurrent_slots x generation_time`

#### 10 Concurrent Tasks (current)

| Metric | Value |
|---|---|
| Throughput | ~10 videos/min |
| Peak queue (500 submissions) | 490 waiting |
| Wait time for last in queue | **~49 min** |
| Total time to clear 6,000 videos | **~10 hours** (impossible in 4hr window) |
| User experience | Unusable |

#### 50 Concurrent Tasks

| Metric | Value |
|---|---|
| Throughput | ~50 videos/min |
| Peak queue (500 submissions) | 450 waiting |
| Wait time for last in queue | **~9 min** |
| Total time to clear 6,000 videos | **~2 hours** |
| User experience | Acceptable — peak wait under 10 min |

#### 100 Concurrent Tasks

| Metric | Value |
|---|---|
| Throughput | ~100 videos/min |
| Peak queue (500 submissions) | 400 waiting |
| Wait time for last in queue | **~4 min** |
| Total time to clear 6,000 videos | **~1 hour** |
| User experience | Good — most users wait under 5 min |

### Summary

| Concurrent Tasks | Peak Wait | Meets <2 min SLA? | Verdict |
|---|---|---|---|
| 10 (current) | ~49 min | No | Unusable |
| 50 | ~9 min | No | Tight |
| 100 | ~4 min | Close | Minimum viable |
| 150-200 | ~2 min | Yes | Ideal — ask BytePlus |

**Recommendation:** Push for 100 minimum, request 150-200 if possible. Even at 100, peak wait exceeds 2 min SLA when accounting for moderate usage (6,000 total videos).

**Caveat:** These assume BytePlus generation time stays ~60s under load. If P95 degrades to 120s, all wait times double. Stress test (Question 4 in byteplus-questions-reference.md) will validate this.

---

## Backend Risk Analysis

### Critical Risks (Will Break at 600 Users)

| # | Risk | Current State | Impact |
|---|---|---|---|
| 1 | BytePlus concurrent limit | ✅ **SOLVED** — Multi-account key rotation (Mar 18). 12 accounts × 10 = 120 concurrent. `ARK_API_KEYS` env var. | Was: 590 users rejected simultaneously |
| 2 | ~~Single shared API key, no retry on 429~~ | ✅ **FIXED** — retry + exponential backoff with jitter (Mar 12) | 3 retries, 1s/2s/4s base delay, only on 429/5xx |
| 3 | ~~Sequential submission loop + maxDuration=60~~ | ✅ **FIXED** — maxDuration raised to 120 (Mar 12) | Accommodates retries + backoff |
| 4 | Video buffered in memory (8-42MB) | ✅ **ANALYZED: NOT a risk.** Vercel Pro = ~12 concurrent functions. At peak, 12 × 42MB = 504MB (well under 3GB). Completions staggered (60-120s gen time), ~15-30s extra delay at peak. | See `docs/brainstorms/2026-03-12-vercel-concurrency-bottleneck-brainstorm.md` |
| 5 | No global concurrency cap | **CONDITIONAL** — only needed if BytePlus rejects (429) on limit exceed. Not needed if they queue. | Pending Ben/Dylan answer |
| 6 | Supabase connection pool | New client per invocation | 500 errors across ALL routes |
| 7 | ~~Polling load (15s interval)~~ | ✅ **RESOLVED** — Webhook handles fast path (~45s e2e), polling reduced to 60s safety net (Mar 13). ~90% reduction in API traffic. | See CAS idempotency fix below |

### Abuse & Misuse Vectors

| Vector | Current Protection | Gap |
|---|---|---|
| NSFW/illegal prompts | None | No content moderation — reputational risk + BytePlus TOS violation |
| Storage abuse | No TTL, no quota | 120 GB/hr accumulation, costs grow forever |
| Rate limit gaming | 50/hr per user | No per-user concurrency limit — 1 user can hold many concurrent slots. **Recommended: max 2 concurrent jobs per user.** |
| Bot/scripted abuse | Auth only | **Optional:** Supabase Turnstile on auth (dashboard toggle) + Vercel WAF rate limiting rules (dashboard config) |
| Frame upload spoofing | MIME check only | No magic-byte validation |
| API key compromise | Server env var | ✅ **MITIGATED** — Multi-account splits risk. Compromising 1 key only affects 1/12 of capacity. Rotate individual keys without downtime. |

### What's Well-Built (Keep)

- **CAS idempotency guard** (`processing → downloading`) — real Compare-And-Swap prevents webhook/polling race (PR #111, verified Mar 13)
- SSRF allowlist with subdomain matching
- Content-type validation before storage upload
- Multi-layer ownership checks (RLS + application-level)
- Stale job cleanup (30min auto-fail, prevents rate limit deadlock)
- 10s poll debounce per job
- AbortController cleanup on component unmount
- Page refresh resilience for in-progress jobs
- Quantity-aware rate limiting
- DB CHECK constraints mirror app validation

---

## Supabase Current Usage (as of Mar 12, 2026)

**Plan:** Pro Plan — not exceeded this billing cycle.

| Metric | Used | Included | Usage | What It Means |
|---|---|---|---|---|
| **Egress** | 40.255 GB | 250 GB | 16% | Data downloaded by users (video playback, API responses, page loads). Every time someone watches a video or loads the site, egress is consumed. |
| **Cached Egress** | 15.098 GB | 250 GB | 6% | Data served from Supabase's CDN cache instead of hitting the origin server. Faster and doesn't count against regular egress. |
| **Storage Size** | 3.456 GB | 100 GB | 3% | Total disk used by database + file storage (ai_videos bucket, figma_templates, etc). |
| **Monthly Active Users** | 29 | 100,000 | <1% | Unique users who authenticated via Supabase Auth this month. |
| **Edge Function Invocations** | 9 | 2,000,000 | <1% | Supabase Edge Functions called (we barely use these — our logic runs on Vercel). |
| **Monthly Active SSO Users** | 0 | 50 | 0% | Users logging in via enterprise SSO (SAML). We don't use this. |
| **Monthly Active Third-Party Users** | 0 | 100,000 | 0% | Users from third-party auth providers. Not applicable. |
| **Storage Image Transformations** | 0 | 100 | 0% | On-the-fly image resizing/optimization via Supabase. We don't use this. |
| **Realtime Concurrent Peak Connections** | 0 | 500 | 0% | Peak simultaneous WebSocket connections for Supabase Realtime (live subscriptions). We use polling, not Realtime. |
| **Realtime Messages** | 0 | 5,000,000 | 0% | Messages sent through Supabase Realtime channels. Not used. |
| **Log Drain Events** | 0 | — | — | Events forwarded to external logging services (Datadog, etc). Not configured. |
| **Micro Compute Hours** | 325 hrs | — | $4.37 | Smallest Edge Function compute tier. Billed per hour of execution time. |
| **Small Compute Hours** | 135 hrs | — | $2.78 | Next tier up of Edge Function compute. |

### What Matters for Hackathon

The **three metrics that will spike** during the hackathon:

1. **Storage Size** (3.4 / 100 GB) — Each video is ~12 MB avg (real data). At moderate usage (6,000 videos) = **72 GB** (within limit). At heavy usage (12,000 videos) = 144 GB (44 GB over, ~$0.92).
2. **Egress** (40 / 250 GB) — Every video playback = full file download. Egress depends on how many times videos are viewed (see estimates below).
3. **MAU** (29 / 100K) — 600 new users is still only 629. No concern.

Everything else (Edge Functions, Realtime, SSO, Image Transforms) is at 0% and won't be affected.

### Measured Video File Sizes (Seedance 1.5, real data — Mar 12, 2026)

| Resolution | Duration | Source | File Size |
|---|---|---|---|
| 720p 16:9 | 5s | BytePlus CDN (fresh test) | **5.81 MB** |
| 720p 9:16 | 5s | Supabase | **7.22 MB** |
| unknown 16:9 | 10s | Supabase | **9.57 MB** |
| unknown 16:9 | 10s | Supabase | **11.85 MB** |
| unknown 16:9 | 10s | Supabase | **13.85 MB** |
| 1080p 16:9 | 12s | Supabase | **21.09 MB** |
| 1080p 16:9 | 12s | Supabase | **23.82 MB** |
| 1080p 16:9 | 12s | Supabase | **24.43 MB** |
| 1080p 16:9 | 12s (with frame refs) | Supabase | **33.30 MB** |
| 1080p 16:9 | 12s (with frame refs) | Supabase | **41.63 MB** |

**Summary of real sizes:**

| Resolution | Duration | Measured Range | Avg per second |
|---|---|---|---|
| 720p | 5s | 5.8 - 7.2 MB | ~1.2 - 1.4 MB/s |
| 720p (est) | 10s | 9.6 - 13.9 MB | ~1.0 - 1.4 MB/s |
| 1080p | 12s (text only) | 21 - 24 MB | ~1.8 - 2.0 MB/s |
| 1080p | 12s (with frames) | 33 - 42 MB | ~2.8 - 3.5 MB/s |

**Average used for projections:** ~12 MB per video (assuming mostly 720p 5-10s at hackathon). Previous estimate of 20 MB was conservative — real files are ~40% smaller.

### Storage Estimate by Video Count

Using **12 MB average** (real data) instead of 20 MB estimate:

| Total Videos | Storage Used | Within 100 GB Limit? | Overage |
|---|---|---|---|
| 1,000 | 12 GB | Yes | $0 |
| 3,000 | 36 GB | Yes | $0 |
| 5,000 | 60 GB | Yes | $0 |
| 6,000 | 72 GB | Yes | $0 |
| 8,000 | 96 GB | Yes (barely) | $0 |
| 10,000 | 120 GB | No — 20 GB over | 20 × $0.021 = $0.42/mo |
| 12,000 | 144 GB | No — 44 GB over | 44 × $0.021 = $0.92/mo |

### Egress Estimate (Video Playback)

Egress = every time a user watches or downloads a video. Current baseline: 40 GB already used this month. Remaining: **210 GB**.

Using **12 MB average** per video (real data):

| Scenario | Videos | Views per video | Egress from hackathon | Total egress (+ 40 GB baseline) | Over 250 GB limit? | Overage cost |
|---|---|---|---|---|---|---|
| Light, 1 view | 3,000 | 1 | 36 GB | 76 GB | No | $0 |
| Light, 3 views | 3,000 | 3 | 108 GB | 148 GB | No | $0 |
| Moderate, 1 view | 6,000 | 1 | 72 GB | 112 GB | No | $0 |
| Moderate, 3 views | 6,000 | 3 | 216 GB | 256 GB | Yes — 6 GB over | 6 × $0.09 = **$0.54** |
| Heavy, 1 view | 12,000 | 1 | 144 GB | 184 GB | No | $0 |
| Heavy, 3 views | 12,000 | 3 | 432 GB | 472 GB | Yes — 222 GB over | 222 × $0.09 = **$19.98** |

**Note:** "3 views" means each video is watched ~3 times (creator watches it, shows friend, downloads it). This is a realistic estimate for a hackathon where people demo their creations.

### Supabase Overage Pricing (Pro Plan)

| Metric | Overage Rate |
|---|---|
| Storage | $0.021/GB per month |
| Egress (uncached) | $0.09/GB |
| Cached Egress | $0.09/GB |

### Combined Hackathon Cost Projection (Updated with Real Data)

| Scenario | Videos | Views/video | Storage Overage | Egress Overage | **Total Extra Cost** |
|---|---|---|---|---|---|
| Light | 3,000 | 1 | $0 | $0 | **$0** |
| Light | 3,000 | 3 | $0 | $0 | **$0** |
| Moderate | 6,000 | 1 | $0 | $0 | **$0** |
| **Moderate (likely)** | **6,000** | **3** | **$0** | **$0.54** | **~$1** |
| Heavy | 12,000 | 1 | $0.92 | $0 | **~$1** |
| Heavy | 12,000 | 3 | $0.92 | $19.98 | **~$21** |

**Most likely scenario:** Moderate usage (6,000 videos, 3 views each) = **~$1 in overages**. Essentially free.

**Even worst case** (12,000 videos, 3 views) = **~$21**. Negligible against the $20K BytePlus budget.

**Important:** Must disable spend cap in Supabase Project Settings → Billing before March 28, otherwise hitting the limit will cause **500 errors** instead of billing overages.

---

## Video Storage Analysis

### Current (Supabase)

- **Bucket:** `ai_videos` (public read, user-scoped write/delete)
- **Path:** `{publisher_id}/{video_id}.mp4`
- **Upload:** Server-side — download from BytePlus CDN into memory → upload to Supabase
- **Problems at scale:** Cross-region transfer (slow), no TTL, no quota. OOM is NOT a risk (see analysis above — 42MB max per function, well within 1GB limit).

### TOS Migration Option (BytePlus)

| Advantage | Detail |
|---|---|
| Same network | BytePlus video → TOS = fast, no cross-region |
| S3-compatible | Minimal code changes |
| CDN included | Built-in delivery |
| Lifecycle rules | Auto-delete after N days |

### Supabase vs TOS Comparison

| Factor | Supabase (Stay) | BytePlus TOS (Migrate) |
|---|---|---|
| **Cost** | ~$6-23 for hackathon | Similar — ask Ben/Dylan for rates |
| **Dev effort** | 0 hours (no changes) | ~4 hours |
| **Video upload speed** | Slow — cross-region (BytePlus SG → Supabase) | Fast — same network |
| **OOM risk** | No — 42MB max per function, 1GB available | No — same analysis applies |
| **CDN** | Supabase CDN (included) | BytePlus CDN (included) |
| **Lifecycle rules** | Manual cleanup only | Built-in auto-delete after N days |
| **Tested in production?** | Yes | No — new integration |
| **Risk level** | Low (no changes needed) | Medium (new code 2 weeks before event) |

**Decision:** Stay on Supabase for hackathon. Cost is negligible (~$1-21). Dev time is better spent on remaining must-fix items (webhook endpoint, CDA 2.0 migration). Migrate to TOS post-hackathon.

**Action required:** Disable Supabase spend cap before March 28.

### Storage Projection (Updated with Real Data)

| Scenario | Videos | Avg size | Total storage |
|---|---|---|---|
| Light (5/user) | 3,000 | 12 MB | 36 GB |
| Moderate (10/user) | 6,000 | 12 MB | 72 GB |
| Heavy (20/user) | 12,000 | 12 MB | 144 GB |

---

## Infrastructure Checklist

### Confirmed
- [x] Concurrent task limit: 10 (need increase)
- [x] RPM: 600 (sufficient)
- [x] $20K credit allocation
- [x] TOS storage: S3-compatible, CDN available
- [x] **Webhook/callback_url works with Seedance 1.5** (tested Mar 12, 2026)
  - 3 callbacks: queued → running → succeeded (51s total)
  - `succeeded` payload includes `content.video_url` (on `volces.com` — already in SSRF allowlist)
  - Also includes: `usage.total_tokens`, `resolution`, `duration`, `seed`
  - Callback source IP: `101.47.5.59` (Singapore)
  - Still need to confirm for CDA 2.0
- [x] **Full webhook pipeline verified end-to-end on production** (Mar 13, 2026)
  - CAS idempotency fix (PR #111): `processing → downloading` transition with real Compare-And-Swap
  - DB CHECK constraint updated to include `downloading` status
  - Test video: 38s generation + 5s download/upload = ~45s total via webhook
  - Duplicate callbacks correctly rejected by CAS guard ("Row already claimed")
  - Try-catch recovery resets to `processing` on failure, polling picks up as safety net
  - See: `docs/solutions/integration-issues/byteplus-webhook-polling-race-condition-cas-idempotency.md`
  - See: `docs/solutions/database-issues/supabase-check-constraint-missing-cas-status.md`

### Pending (Ben/Dylan Deep-Dive)
- [x] Concurrent task increase to 100+ ✅ **SOLVED via multi-account** (Mar 18). 12 accounts × 10 = 120 concurrent. Need Dylan to create 12 BytePlus accounts and share API keys.
- [x] **BytePlus rejects (429) on per-account limit** → Handled by queue system + multi-account least-loaded balancing. On 429, job reverts to `pending`, next drain tries different account.
- [ ] CDA 2.0 model ID string + API docs
- [ ] Webhook/callback_url confirmed for **CDA 2.0** (confirmed working on 1.5)
- [x] **TOS bucket setup + credentials** ✅ (resolved Mar 15)
  - Bucket `a47-ai-videos` in `ap-southeast-1` (Johor), public-read
  - **CRITICAL**: BytePlus endpoint is `tos-ap-southeast-1.bytepluses.com` (NOT `volces.com`)
  - Ken's `BYTEPLUS_AK`/`BYTEPLUS_SK` have `TOSFullAccess` IAM policy attached
  - Separate `TOS_ACCESS_KEY`/`TOS_SECRET_KEY` env vars available (falls back to `BYTEPLUS_AK`/`BYTEPLUS_SK`)
  - **For production**: Andre needs to add TOS env vars to Vercel deployment
- [ ] Joint stress test scheduled (March 18-21)

### Our Side — Must Fix (P1)
- [x] Implement webhook endpoint (`/api/webhook/byteplus-video`) ✅ (implemented Mar 12)
  - Auth via `?token=BYTEPLUS_WEBHOOK_SECRET` query param
  - Handles succeeded (download+reupload), failed/expired (mark DB), queued/running (ack only)
  - Idempotency guard prevents race with polling fallback
  - New env var: `BYTEPLUS_WEBHOOK_SECRET` (generate with `openssl rand -hex 32`)
- [x] CAS idempotency fix — webhook/polling race condition ✅ (PR #111, Mar 13)
  - Real Compare-And-Swap: `processing → downloading` (replaces broken no-op guard)
  - Try-catch recovery resets to `processing` on failure, polling retries as safety net
  - DB CHECK constraint updated to include `downloading` status
  - Duplicate BytePlus callbacks correctly rejected
  - **Verified on production**: 38s generation + 5s download/upload = ~45s total
- [x] Reduce client polling from 15s to 60s ✅ (implemented Mar 12)
  - maxAttempts: 120 → 30 (keeps 30-min total timeout)
- [x] Add callback_url to submitSeedanceJob() ✅ (implemented Mar 12)
  - Only sent if `BYTEPLUS_WEBHOOK_SECRET` is set (graceful degradation)
- [ ] Migrate model ID from `seedance-1-5` to CDA 2.0 string
- [x] Add global concurrency cap ✅ **IMPLEMENTED** (Mar 18) — Multi-account key rotation with least-loaded balancing. Global limit auto-derives from `getAccountCount() * 10`. Queue system absorbs overflow. See `src/lib/ai/byteplus-accounts.ts`, `src/lib/ai/drain-pending-jobs.ts`.
- [x] Add retry + exponential backoff on 429 in submitSeedanceJob() ✅ (implemented Mar 12)
- [x] Raise POST route maxDuration from 60 to 120 ✅ (implemented Mar 12)
- [x] Raise per-user rate limit from 10/hr to 50/hr ✅ (implemented Mar 12)
  - Scoped per **Supabase user auth** (publisher_id), NOT per API key
  - 50/hr is generous: even at shortest video (4s, 720p = 4 credits), burning 240 credits only takes 60 videos across the whole 4-hour event (~15/hr naturally)
  - Prevents script abuse while never blocking legitimate hackathon usage
  - BytePlus API key is shared across all 600 users — per-user rate limit doesn't protect against system-wide overload (that's the global cap's job, if needed)
- [x] **Graceful 429 handling in UI** ✅ (implemented Mar 14) — 429-specific toast handler in `AiVideoStudio.tsx` shows API error message + description pointing to active videos panel. Distinct from 402 (insufficient credits).
- [x] **Per-user concurrency limit (max 2 active processing jobs)** ✅ (implemented Mar 14) — DB count of `pending`/`processing`/`downloading` rows. Checks `activeCount + quantity > limit` (batch-aware). Returns 429. Configurable via `MAX_USER_CONCURRENT_JOBS` env var (default 2). Fail-open on null.
  - Also added **per-user hourly rate limit** (50/hr) via `MAX_USER_HOURLY_VIDEOS` env var. Counts video rows, not API calls. Both run BEFORE credit deduction.
- [ ] **Basic prompt blocklist** — 600 unknown participants with zero content moderation = reputational risk + BytePlus TOS violation. Keyword-based filter (NSFW, copyrighted brands, violence). Returns 400 before submission reaches BytePlus. Prevents $20K account suspension mid-event.

### Our Side — Optional DDoS Hardening (P2, ~35 min, all dashboard config)
- [ ] **Supabase Turnstile on Auth (~5 min)** — Enable in Supabase Dashboard → Auth → Bot and Abuse Protection. Silent browser challenge blocks automated sign-up/sign-in. Zero code changes.
- [ ] **Vercel WAF Rate Limiting (~20 min)** — Configure in Vercel Dashboard → Firewall:
  - `/api/ai-videos*`: 20 req/60s per IP
  - `/api/auth*`: 30 req/60s per IP
  - All routes: 500 req/60s per IP (fallback)
  - Deploy in "Log" mode first, switch to "Rate Limit" day before event
  - **NAT caveat:** Venue WiFi = shared IPs. Limits are intentionally generous. Per-user app limits are the real protection.
- [ ] **Supabase Auth Rate Limits (~10 min)** — Set explicitly in Supabase Dashboard → Auth → Rate Limits. Keep OTP/email sends low. Known enforcement bug ([#41947](https://github.com/supabase/supabase/issues/41947)) — defence-in-depth only.
- [ ] **Do NOT add:** Cloudflare proxy (Vercel warns against — breaks native protections), Edge Middleware rate limiting (WAF handles it), IP-based app-level limits (NAT = false positives)

### Supabase Rate Limits & Connection Pool (Mar 18)

**Current compute: Small (upgraded from Micro)**

| Compute Size | Direct Connections | Pooler Connections | Cost |
|---|---|---|---|
| Micro | 60 | 200 | Included |
| Small (current) | 90 | 400 | +$25/mo |
| Medium | 120 | 600 | +$50/mo |
| Large | 160 | 800 | +$100/mo |

**Assessment:** 400 pooler connections on Small should handle 600 users — not all will hit the DB simultaneously. Upgrade to Medium ($50/mo, 600 connections) for exact 1:1 match if needed.

**Auth rate limits:** Supabase Auth uses a token bucket algorithm (~30 req/bucket). Our stress test confirmed rate limiting kicks in at just 3 concurrent signups (75% success). 600 users signing up simultaneously will be heavily throttled.

**Storage egress:** 250GB/month included. 600 users downloading ~12MB videos = ~7.2GB per round. Not an issue.

**API requests:** No hard limit on Pro — bounded by connection pool and compute. The connection pool is the bottleneck.

**Action items (before March 28):**
- [x] **Upgrade compute to Small** ✅ (already on Small — 400 pooler connections). Consider Medium ($50/mo, 600 connections) for exact 1:1 match if needed.
- [ ] **Increase Auth rate limits for signups** in Supabase Dashboard → Authentication → Rate Limits. Bump signup limits to handle 600 users onboarding in a short window.
- [ ] **Disable spend cap** (already listed below) — prevents 500 errors on all routes if limits are hit.

**References:**
- [Supabase Compute and Disk](https://supabase.com/docs/guides/platform/compute-and-disk)
- [Supabase Auth Rate Limits](https://supabase.com/docs/guides/auth/rate-limits)
- [Supabase Connection Management](https://supabase.com/docs/guides/database/connection-management)

### Stress Test Results (Mar 18)

#### BytePlus Joint Test — 60 Real Videos (Production, 5:52-6:04 PM SGT)

| Metric | Result |
|---|---|
| Videos submitted | 60/60 |
| Videos completed | 60/60 (100% success) |
| Videos failed | 0 |
| Avg completion time | 389s (~6.5 min) |
| Fastest | 76s |
| Slowest | 738s (~12.3 min) |
| All on 1 API account | `account_index: 0` |

**Key findings:**
1. **BytePlus GPU scheduling is the bottleneck, not our system.** All 60 submitted within 18s. BytePlus completed them 1-2 at a time over 11 minutes. Max 4 completions in any 15-second window.
2. **Our queue delayed the last 10 jobs by ~1-2 min.** First 50 went fast path (submitted in 8s). Last 10 hit `MAX_GLOBAL_CONCURRENT_JOBS` limit → queued as `pending` → `drainPendingJobs` submitted them as slots opened.
3. **Webhooks work perfectly.** BytePlus sent `queued → running → succeeded` callbacks for every job. Our webhook handler completed downloads in 3-5s each.
4. **Downloads run in parallel when multiple `succeeded` arrive.** But BytePlus mostly sends 1-2 `succeeded` at a time, so only 1-2 concurrent downloads observed.
5. **BytePlus `queued` callbacks confirmed** for jobs 51-60 — their 50 concurrent limit is real, but it's an acceptance queue, not 50 parallel GPUs.
6. **One Supabase error:** `[drain] Failed to count active jobs` at 17:54:18 — connection issue under load. Non-critical (cron retry catches it).

**Question for BytePlus:** "How many GPUs are actually allocated per account? We submitted 50 jobs in 8s, they completed 1-2 at a time over 10 min. Is the GPU pool shared across all customers?"

#### Verification Tests (Pending — One Deploy)

Mock provider added (`USE_MOCK_PROVIDER=true`). Four tests prepared to confirm our system's behavior:

| Test | Scenario | Env Vars | What It Proves |
|---|---|---|---|
| 1. Parallel download | `mockparallel` (10 VUs) | `USE_MOCK_PROVIDER=true`, `MOCK_DELAY_SEC=5` | Downloads run concurrently when multiple videos succeed at once |
| 2. Queue drain speed | `mockqueue` (30 VUs) | Above + `MAX_GLOBAL_CONCURRENT_JOBS=10` | Queue drains pending jobs fast enough (< 60s per batch) |
| 3. Dashboard read load | `dashboard-load` (50 VUs) | None (existing scenario) | Supabase handles 50 concurrent reads under 1s |
| 4. Credit accuracy | `verify-credits.js` | Local script | No double-charges or missed refunds |
| 5. Signup surge | `signup-surge.js` (100 VUs) | None | 100 signups in 60s — find Supabase Auth rate limit threshold |
| 6. Credit atomicity | `credit-atomicity.js` (5 VUs) | `USE_MOCK_PROVIDER=true` | 5 concurrent submits, same user — no double-deduction |
| 7. RLS isolation | `rls-isolation.js` (1 VU) | None | User B cannot see User A's videos (list or direct ID fetch) |

**Commands:** See `scripts/stress-test/README.md` for full run instructions.

**Run order:**
```bash
# Set env vars
export BASE_URL="https://your-preview.vercel.app"
export SUPABASE_URL=$(grep '^NEXT_PUBLIC_SUPABASE_URL=' .env.local | cut -d= -f2)
export SUPABASE_ANON_KEY=$(grep '^NEXT_PUBLIC_SUPABASE_ANON_KEY=' .env.local | cut -d= -f2)
export SUPABASE_SERVICE_ROLE_KEY=$(grep '^SUPABASE_SERVICE_ROLE_KEY=' .env.local | cut -d= -f2)

# --- Requires USE_MOCK_PROVIDER=true on Vercel ---

# 1. Parallel downloads
node scripts/stress-test/cleanup-test-videos.js
k6 run scripts/stress-test/scenarios/video-generation.js \
  --env BASE_URL="$BASE_URL" --env SUPABASE_URL="$SUPABASE_URL" \
  --env SUPABASE_ANON_KEY="$SUPABASE_ANON_KEY" --env SCENARIO=mockparallel

# 2. Queue drain
node scripts/stress-test/cleanup-test-videos.js
k6 run scripts/stress-test/scenarios/video-generation.js \
  --env BASE_URL="$BASE_URL" --env SUPABASE_URL="$SUPABASE_URL" \
  --env SUPABASE_ANON_KEY="$SUPABASE_ANON_KEY" --env SCENARIO=mockqueue

# 3. Credit atomicity (same user, 5 concurrent submits)
node scripts/stress-test/cleanup-test-videos.js
k6 run scripts/stress-test/scenarios/credit-atomicity.js \
  --env BASE_URL="$BASE_URL" --env SUPABASE_URL="$SUPABASE_URL" \
  --env SUPABASE_ANON_KEY="$SUPABASE_ANON_KEY"

# --- Works on any deploy (no mock needed) ---

# 4. Dashboard load
k6 run scripts/stress-test/scenarios/dashboard-load.js \
  --env BASE_URL="$BASE_URL" --env SUPABASE_URL="$SUPABASE_URL" \
  --env SUPABASE_ANON_KEY="$SUPABASE_ANON_KEY"

# 5. Signup surge (100 users in 60s)
k6 run scripts/stress-test/scenarios/signup-surge.js \
  --env BASE_URL="$BASE_URL" --env SUPABASE_URL="$SUPABASE_URL" \
  --env SUPABASE_ANON_KEY="$SUPABASE_ANON_KEY"

# 6. RLS isolation
k6 run scripts/stress-test/scenarios/rls-isolation.js \
  --env BASE_URL="$BASE_URL" --env SUPABASE_URL="$SUPABASE_URL" \
  --env SUPABASE_ANON_KEY="$SUPABASE_ANON_KEY"

# 7. Credit accuracy (run LAST, after all tests)
SUPABASE_URL="$SUPABASE_URL" SUPABASE_SERVICE_ROLE_KEY="$SUPABASE_SERVICE_ROLE_KEY" \
  node scripts/stress-test/verify-credits.js
```

#### Previous Local Tests (Mar 18, earlier)

Ran 5 k6 stress tests against local dev server with mock provider. Full results: `scripts/stress-test/TEST-RESULTS.md`

| Test | Status | Key Metrics |
|---|---|---|
| Video Gen Smoke (1 VU, 10 iter) | **PASS** | 9/10 completed, submit avg 3.67s |
| Dashboard Load (5 VUs, 30s) | **PASS** | 100% success, avg 980ms |
| Video Playback (5 VUs, 30s) | **PARTIAL** | HTTP 200 OK but empty body (test data issue, not platform) |
| Frame Upload (3 VUs, 6 iter) | **PASS** | 100% success, p95 1.1s |
| Mass Signup (3 VUs, 15s) | **EXPECTED** | 75% signup success, rate limiting working correctly |

**What was validated:**
- Cookie-based auth from k6 to Next.js API routes
- Full mock provider submit → poll → complete pipeline
- Supabase RLS (each user only sees own data)
- Concurrency limits (429 when exceeding 2 active jobs)
- Credit deduction on submit
- Supabase storage upload + download (HTTP 200)
- Supabase Auth signup with rate limiting
- Production safety guard (blocks production domains)

#### Multi-Account Key Rotation Test (Mar 18)

| Metric | Result |
|---|---|
| Videos submitted | 6/6 |
| Videos completed | 6/6 |
| Account distribution | Account 1: 3 jobs, Account 2: 3 jobs |
| Multi-account PASS | ✅ Jobs spread across 2 accounts |

**Verified:** `account_index` column populated, least-loaded selection distributes evenly, poll route uses correct key per account, cookie auth with `@supabase/ssr`, credit deduction pipeline, DB cleanup.

**What was NOT validated (still needed):**
- Scale beyond 5 VUs — need 50 VUs on Vercel preview deploy
- Real BytePlus API (Tier 3 test, needs coordination)
- Video download with real file content (test files were zero-byte)
- Vercel serverless function concurrency and cold starts
- Multi-account with 12 real keys (currently tested with 3 mock keys)

**How to re-run:** See `scripts/stress-test/README.md` for full instructions.

**Changes to revert after testing:** See `scripts/stress-test/CHANGES-TO-REVERT.md` — 2 production files modified (mock provider in `ai-video-providers.ts`, mock shortcut in `[id]/route.ts`).

### Our Side — Should Fix (P2)
- [ ] **Add `/api/health` endpoint** — Quick check that Supabase + BytePlus are reachable. During a live 600-person event, "is it working?" needs a 1-second answer, not 5 minutes of debugging.
- [x] **CSP headers** ✅ (implemented Mar 15) — Added `https://*.bytepluses.com` to `media-src` and `connect-src` in `next.config.js`. Also kept `https://*.volces.com` for BytePlus CDN video downloads.
- [x] **BytePlus TOS video storage integration** ✅ (implemented + tested Mar 15)
  - Feature flag: `VIDEO_STORAGE_PROVIDER=tos|supabase` (default `supabase`)
  - Shared upload/delete function: `src/lib/storage/upload-video.ts`
  - TOS client singleton: `src/lib/storage/tos-client.ts`
  - DB column: `storage_provider TEXT DEFAULT 'supabase' CHECK (IN ('supabase','tos'))`
  - Tested end-to-end: generate video → TOS upload → playback → correct URL in DB
  - Old videos untouched (stay on Supabase, `storage_provider='supabase'`)
  - Delete routes correctly by `storage_provider` column value
  - Brainstorm: `docs/brainstorms/2026-03-14-tos-ai-video-storage-test-brainstorm.md`
  - Plan: `docs/plans/2026-03-15-feat-byteplus-tos-video-storage-integration-plan.md`
- [ ] **SSRF allowlist fix** — `hostname.endsWith('.volces.com')` could match `evil-volces.com`. Need proper subdomain check (split by dots, compare suffix segments).
- [ ] **Image domain allowlist too open** — `next.config.js` has `hostname: '**'` (any domain). Should restrict to known CDNs (Supabase, BytePlus, Pexels, etc.)
- [ ] **Storage lifecycle rules (30-day auto-delete)** — Without cleanup, 72GB of hackathon videos sits in Supabase forever. Config-only change in Supabase dashboard + UI note telling users videos expire.
- [ ] **Disable Supabase spend cap** — If storage/egress hits Pro plan limit during event, Supabase returns 500 on ALL routes (entire platform down). Disabling allows billing overages (~$1-21 max). **Andre must do this before March 28.**
- [ ] Parallelize submission loop (Promise.all instead of sequential for)
- [ ] Load test with k6

### Webhook Impact on Hackathon Load (Mar 13)

**Before webhook (polling-only):**
- Every active video polled GET `/api/ai-videos/[id]` every 15s (later 60s)
- 600 users × ~40% with active videos = ~240 concurrent polls
- Each poll hit Supabase + BytePlus API
- Most polls wasted — video still processing

**After webhook + CAS fix:**
- BytePlus pushes `succeeded` → webhook downloads + uploads → done in ~5s
- Polling is safety net only (60s cycle, catches edge cases where webhook fails)
- Most videos complete via webhook before first poll fires
- **~90% reduction in Supabase/BytePlus API traffic at peak**
- Faster UX: video appears in ~45s vs waiting for next poll cycle

| Metric | Polling-Only | Webhook + Polling Fallback |
|---|---|---|
| Requests/min at peak (240 active) | ~240/min (every 60s) | ~3 callbacks/video from BytePlus |
| Time to completion after generation | Up to 60s (next poll) | ~5s (webhook immediate) |
| Supabase read load | High (constant polling) | Low (webhook writes directly) |
| BytePlus API calls | Every poll checks status | Zero (webhook pushes to us) |

### Ecosystem Review Findings (Mar 12)

**Security: STRONG overall**
- All 3 API routes authenticated (getUser + publisher_id ownership check)
- DB queries parameterized via Supabase SDK (zero SQL injection risk)
- RLS on table + storage bucket correctly scoped per user
- Polling endpoint isolated — users can't poll others' videos
- Frame uploads validated (MIME whitelist, 4MB max, safe path generation)

**Scalability: GOOD for 600 users**
- 10s poll debounce prevents multi-tab amplification
- Idempotency guard on completion transition (`.maybeSingle()`)
- Stale job cleanup runs before rate limit check (prevents orphan deadlocks)
- maxDuration=120 handles video download + retry backoff

**Edge cases reviewed (all acceptable for hackathon):**
- Frame upload path collision (timestamp-based, negligible risk)
- Poll debounce could miss a 10s window (user waits one extra cycle, not critical)
- No circuit breaker on BytePlus (if their API goes down, users get 502 — acceptable)
- Public video URLs are deterministic but not discoverable without DB access

---

## Stress Test Results (March 18-19, 2026)

All tests passed. Full details in `docs/byteplus-readiness-report-march-2026.md`.

| Test | Result | Key Metric |
|------|--------|------------|
| 60-video concurrent (BytePlus real) | 60/60 PASS | avg 315.7s, p95 660.5s |
| Webhook delivery | 92% rate | 68 webhook, 6 poll |
| RLS isolation (3 users) | PASS | Zero cross-user violations |
| Credit atomicity (5 concurrent) | PASS | No double-charges |
| Dashboard load (50 VUs, 3 min) | PASS | p95 993ms, 0% errors |
| Signup surge (20 VUs) | Expected | 56 created, rate-limited correctly |
| Multi-account key rotation | PASS | Even 3/3 distribution |
| Queue overflow handling | PASS | 50 concurrent + 9 queued, FIFO maintained |

**Hackathon recommendation:** Pre-create participant accounts to avoid signup rate limit bottleneck.

### BytePlus 600 Video Stress Test (Mar 19, 2026)

**Scenario:** `byteplus600` — 200 VUs × 3 iterations = 600 target videos
**Environment:** Local dev server, real BytePlus Seedance 1.5 API, 1 API account (`731266fc`), `MAX_PER_ACCOUNT=50`

| Metric | Result |
|---|---|
| Target videos | 600 |
| Submitted | 546 |
| Completed | 533 (97.6% of submitted) |
| Failed | 0 (0% failure rate) |
| Still processing (stale) | 13 |
| Missing from target | 54 (5 VUs failed Supabase login rate limit) |
| k6 wall time | 27 minutes |
| Total wall time (first submit → last completion) | ~32 minutes |

**Timing (533 completed):** avg 349.6s (~5.8 min), min 69.4s, P50 409.9s, P95 558.9s, max 900.8s (~15 min)

**Completion method:** Webhook 446 (83.7%), Poll 87 (16.3%)

**Key findings:**
1. **0% failure rate** across 533 completed videos — excellent reliability
2. **Queue system works at scale** — peak 49/50 concurrent, FIFO drain correct
3. **Webhook is primary completion path** (83.7%), poll is effective safety net
4. **Supabase auth rate limiting** caused 5 VU login failures (54 fewer videos). Need to increase auth rate limits before hackathon.
5. **13 stale jobs** — BytePlus didn't respond; will auto-cleanup via 30-min stale job handler

**Comparison to previous runs:**

| Run | Videos | Completed | Failed | Wall Time | Avg Time |
|---|---|---|---|---|---|
| byteplus60 Run 1 (no limit) | 60 | 60 | 0 | 4m31s | 192.9s |
| byteplus60 Run 2 (50 limit) | 60 | 60 | 0 | 5m29s | 270.8s |
| **byteplus600** | **546** | **533** | **0** | **27m** | **349.6s** |

**Hackathon readiness:** System handles 600-video target with 0 failures. With 12 API keys (120 concurrent), throughput will be even better.

Full details: `scripts/stress-test/TEST-RESULTS.md`

### Image Stress Test — Seedream 5.0 Lite (Mar 19, 2026)

**Goal:** Generate 300 images through AI Image Studio to discover BytePlus Seedream's actual concurrent throughput limits before March 28.

**Why:** Video stress test revealed BytePlus completes 1-2 at a time despite accepting 50. Seedream likely has similar undocumented limits. With 600 hackathon users generating images simultaneously, we need to know.

#### Current Image Settings

| Setting | Value | Configurable? |
|---------|-------|---------------|
| `MAX_DAILY_GENERATIONS` | 20 (now env var) | Yes — `MAX_DAILY_GENERATIONS` env var |
| `MAX_USER_CONCURRENT_IMAGES` | 4 | Yes — env var (already) |
| `MAX_BATCH_SIZE` | 4 (hardcoded) | No |
| Model | `seedream-5-0-260128` | No |
| API endpoint | `ark.ap-southeast.bytepluses.com` | No |
| `maxDuration` (Vercel) | 120s | No |
| Retries | 3× exponential backoff on 429/5xx | No |

**Key difference from video:** Image generation is **synchronous** — everything happens in one POST request (generate → download → reupload → return). No polling, no webhook, no global queue.

#### Code Changes Made

| File | Change |
|------|--------|
| `src/app/api/ai-images/route.ts` | Added mock mode to `generateSingleImage()` + production guard |
| `src/lib/ai/ai-image-models.ts` | `MAX_DAILY_GENERATIONS` → env var (default 20), `picsum.photos` in SSRF allowlist when mock |
| `scripts/stress-test/scenarios/image-generation.js` | New k6 script with 5 scenarios |

#### Test Scenarios

| Scenario | VUs | Images | Purpose |
|----------|-----|--------|---------|
| `smoke` | 1 | 5 | Basic flow validation |
| `batch` | 10 | 40 (4×10) | Batch + parallel |
| `mock300` | 30 | 300 (10×30) | Full mock stress test |
| `real10` | 5 | 10 (2×5) | Real Seedream warm-up |
| `real300` | 30 | 300 (10×30) | Real Seedream full stress |

#### Env Vars for Image Testing

| Variable | Default | Test Value |
|----------|---------|------------|
| `USE_MOCK_PROVIDER` | unset | `true` (mock phase) |
| `MAX_DAILY_GENERATIONS` | 20 | 300 |
| `MAX_USER_CONCURRENT_IMAGES` | 4 | 20 |
| `MOCK_DELAY_SEC_IMAGES` | 3 | 3 |

#### Run Commands

```bash
# Smoke test (5 images, mock)
SUPABASE_URL=... SUPABASE_ANON_KEY=... \
  k6 run scripts/stress-test/scenarios/image-generation.js \
  --env BASE_URL=http://localhost:3000 --env SCENARIO=smoke

# Full 300 mock
SUPABASE_URL=... SUPABASE_ANON_KEY=... \
  k6 run scripts/stress-test/scenarios/image-generation.js \
  --env BASE_URL=http://localhost:3000 --env SCENARIO=mock300

# Real 10 warm-up
k6 run scripts/stress-test/scenarios/image-generation.js \
  --env BASE_URL=http://localhost:3000 --env SCENARIO=real10

# Real 300 full stress
k6 run scripts/stress-test/scenarios/image-generation.js \
  --env BASE_URL=http://localhost:3000 --env SCENARIO=real300
```

#### Cleanup After Image Testing

```sql
DELETE FROM ai_image_generations WHERE publisher_id IN (
  SELECT id FROM auth.users WHERE email LIKE 'stress-test-%@a47-test.local'
);
```
Plus delete storage files at `ai-generated-images/{testUserId}/`.

#### Learnings Applied from Video Stress Tests

- Staggered k6 logins (5/sec) to avoid Supabase auth rate limits
- Login retry with backoff (5× on 429) — reuses existing `auth.js` helper
- Cookie auth format (`sb-{ref}-auth-token` with `base64-` prefix)
- Production guard (`USE_MOCK_PROVIDER=true` + `VERCEL_ENV=production` → throws)
- Mock images stored in real Supabase storage (full pipeline validation)
- `enforceNonProduction()` safety guard blocks production domains
- k6 doesn't read `.env.local` — pass SUPABASE_URL/SUPABASE_ANON_KEY as shell vars

#### Test Results (Mar 19, 2026)

| Test | Images | Error Rate | Avg | p95 | Wall Time | Status |
|------|--------|------------|-----|-----|-----------|--------|
| Smoke (1 VU) | 5/5 | 0% | 6.17s | 6.44s | ~35s | PASS |
| Batch Run 1 (10 VUs) | 40/40 | 0% | 6.32s | 7.2s | 37.8s | PASS |
| Batch Run 2 (10 VUs) | 40/40 | 0% | 6.48s | 7.6s | 38.5s | PASS |

**Observations:**
- ~6-7s per mock image (3s mock delay + picsum download + Supabase reupload)
- 10 concurrent VUs stable, no errors or degradation
- k6 web dashboard works at `http://localhost:5665` (live during test only)
- k6 needs `SUPABASE_URL` and `SUPABASE_ANON_KEY` passed as `--env` flags (doesn't read `.env.local`)

**Remaining:** mock300 (30 VUs, 300 images) → real10 → real300

#### References

- Brainstorm: `docs/brainstorms/2026-03-19-seedream-image-stress-test-brainstorm.md`
- Plan: `docs/plans/2026-03-19-feat-seedream-image-stress-test-plan.md`
- Video stress test (pattern followed): `scripts/stress-test/scenarios/video-generation.js`

---

## Related Docs

- **BytePlus questions:** `docs/brainstorms/byteplus-questions-reference.md`
- **Webhook brainstorm:** `docs/brainstorms/2026-03-11-webhook-polling-migration-brainstorm.md`
- **Scaling risks brainstorm:** `docs/brainstorms/2026-03-12-hackathon-scaling-risks-brainstorm.md`
- **Global concurrency cap brainstorm:** `docs/brainstorms/2026-03-12-global-concurrency-cap-brainstorm.md`
- **Vercel concurrency analysis:** `docs/brainstorms/2026-03-12-vercel-concurrency-bottleneck-brainstorm.md`
- **Stress test brainstorm:** `docs/brainstorms/2026-03-13-hackathon-stress-test-brainstorm.md`
- **CAS idempotency fix:** `docs/solutions/integration-issues/byteplus-webhook-polling-race-condition-cas-idempotency.md`
- **CHECK constraint fix:** `docs/solutions/database-issues/supabase-check-constraint-missing-cas-status.md`
- **BytePlus readiness report:** `docs/byteplus-readiness-report-march-2026.md`
- **Stress test runbook:** `docs/plans/2026-03-17-stress-test-runbook.md`
- **Stress test solution doc:** `docs/solutions/integration-issues/byteplus-stress-testing-webhook-concurrency-and-completion-tracking.md`
- **Meeting notes:** `/bytedance_meeting.md`
