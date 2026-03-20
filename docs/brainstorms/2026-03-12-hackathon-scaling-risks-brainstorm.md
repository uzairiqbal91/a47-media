# Brainstorm: Hackathon Scaling Risks, Backend Analysis & Abuse Prevention

**Date:** 2026-03-12
**Status:** Decided
**Context:** Hackathon March 28, 2026 — 600 participants, AI video generation at scale

---

## What We're Analysing

A full risk assessment of our AI video generation backend at hackathon scale (600 users, 4-hour window, peak at 2-3pm). Covers: infrastructure bottlenecks, abuse vectors, storage concerns, and what to fix before March 28.

---

## Current Architecture Summary

```
Client (AiVideoStudio.tsx)
  → POST /api/ai-videos (submit 1-4 videos)
    → submitSeedanceJob() × N (sequential, shared API key)
    → Insert DB rows (ai_video_generations)
  → Poll GET /api/ai-videos/[id] every 15s
    → pollSeedanceJob() (check BytePlus status)
    → On success: download video → upload to Supabase storage → update DB
```

**Key facts:**
- Single BytePlus API key shared by all 600 users
- Sequential submission loop (not parallel)
- 15s client polling interval
- Videos buffered in serverless function memory before upload
- Rate limit: 10/hr per user (DB-backed), no global cap
- Storage: Supabase `ai_videos` bucket, public read, user-scoped write/delete

---

## What's Well-Built (Preserve These)

| Measure | Location |
|---|---|
| Idempotency guard on completion | `[id]/route.ts` — check-and-set via `.maybeSingle()` prevents duplicate uploads |
| SSRF allowlist with subdomain matching | `ai-video-providers.ts` — validates video URL hostname before download |
| Content-type validation | `[id]/route.ts` — rejects non-video responses |
| Multi-layer ownership checks | RLS + application `.eq('publisher_id', user.id)` on every query |
| Stale job cleanup | `route.ts` — auto-fails jobs stuck >30 min, prevents rate limit deadlock |
| Poll debounce (10s per job) | `[id]/route.ts` — prevents amplified API calls per job |
| AbortController cleanup on unmount | `AiVideoStudio.tsx` — cancels polling on navigation |
| Page refresh resilience | `AiVideoStudio.tsx` — resumes polling for in-progress jobs |
| Quantity-aware rate limiting | Checks sum before inserting, not after |
| DB CHECK constraints mirror app validation | Migration SQL — defense in depth |

---

## Critical Risks at 600 Users

### 1. BytePlus Concurrent Task Limit (10)

**Current:** 10 concurrent tasks on the account.
**At hackathon:** 600 users submitting simultaneously = 590 rejections.

See `docs/hackathon.md` for full simulation. Even at 100 concurrent tasks, peak wait is ~4 min. Need 100+ minimum, ideally 150-200.

### 2. Single Shared API Key — No Retry on 429

All 600 users share one `ARK_API_KEY`. `submitSeedanceJob()` has **no retry logic** — it throws immediately on any error, returning 502 to the client. At scale, BytePlus will return 429s, and every one becomes a user-facing failure.

**Impact:** Cascading 502s across all users during peak.

### 3. Sequential Submission Loop + Insufficient maxDuration

`route.ts` submits jobs in a `for` loop (sequential). Each `submitSeedanceJob` has a 30s timeout. For `quantity=4`, worst case = 120s. But the POST route has `maxDuration = 60`.

**Impact:** Vercel kills the function mid-loop. Task IDs are created at BytePlus but never recorded in our DB — orphaned external jobs consuming quota.

### 4. Video Buffered in Memory (OOM Risk)

`[id]/route.ts` does `const videoBuffer = await videoResponse.arrayBuffer()` — loads entire video into serverless memory. A 1080p 12s video can be 50-100MB. Vercel functions have 1024MB memory.

**Impact:** Multiple concurrent completions → OOM crash → videos marked failed despite BytePlus success.

### 5. No Global Concurrency Cap

Rate limiting is per-user (10/hr) but no system-wide limit exists. 600 users × 10/hr = **6,000 jobs/hour** against BytePlus, plus 6,000 polling loops generating constant traffic.

**Impact:** BytePlus rate limits hit, Vercel function concurrency exhausted, Supabase connection pool saturated.

### 6. Supabase Connection Pool Exhaustion

Each serverless invocation creates a new Supabase client. Rate limit check + stale cleanup + insert + update = 4-6 DB round-trips per submission. Hundreds of concurrent functions → PostgREST connection pool saturated.

**Impact:** 500 errors across ALL routes, not just ai-videos.

### 7. Polling Load at Scale

600 users × 1-4 active jobs × poll every 15s = **up to 2,400 requests every 15 seconds** hitting:
- Vercel (serverless function invocations)
- Supabase (DB reads)
- BytePlus API (status checks)

**Impact:** Server costs spike, response times degrade, rate limits hit.

---

## Abuse & Misuse Vectors

### Prompt Abuse — No Content Moderation

**Risk:** No filtering on prompts. Users can submit NSFW, violent, or copyrighted content prompts (e.g., "Disney princess doing X"). At hackathon scale with unknown users, this is both a reputational risk and a BytePlus TOS violation.

**Current protection:** None.
**Needed:** Basic blocklist + optional moderation API call before submission.

### Storage Abuse — No TTL, No Quota

**Risk:** Public bucket with no cleanup. At moderate usage:
- 600 users × 10 videos × 20MB avg = **120 GB/hour**
- Over 4 hours = **480 GB** of stored videos
- No auto-deletion, costs accumulate indefinitely

**Current protection:** None.
**Needed:** Lifecycle rules (auto-delete after 30 days) + per-user storage quota.

### Rate Limit Gaming

**Risk:** The 10/hr per-user limit counts DB rows, not API calls. A user could:
- Submit quantity=4 (counts as 4), cancel all 4, submit 4 more — cancelled jobs still count (good)
- But there's **no per-user concurrency limit** — a user can have 10 jobs all in `processing` state simultaneously, consuming 10 of the system's BytePlus concurrent slots

**Current protection:** 10/hr count (includes cancelled).
**Needed:** Per-user concurrency limit (max 4 active `processing` jobs).

### Bot/Automated Abuse

**Risk:** No CAPTCHA, no proof-of-work. An authenticated user could script rapid submissions via the API. The auth check is cookie-based (easy to extract and replay).

**Current protection:** Auth + rate limit only.
**Needed:** For hackathon, probably sufficient if we add global cap. Post-hackathon: CAPTCHA or IP throttling.

### Frame Upload Abuse

**Risk:** Upload endpoint checks MIME type from HTTP header but not magic bytes. An attacker could upload a malicious file with a spoofed content-type header.

**Current protection:** MIME type check + 4MB limit.
**Needed:** Magic-byte validation (check file header bytes, not just HTTP header).

### Shared API Key Exposure

**Risk:** The BytePlus API key is in server env vars (safe), but it's a single key for everything. If compromised, attacker has full access to the $20K credit pool.

**Current protection:** Server-side only, env var.
**Needed:** Monitor BytePlus usage dashboard for anomalies. Consider key rotation plan.

---

## Video Storage Analysis (TOS Migration)

### Current Setup (Supabase)

- **Bucket:** `ai_videos` (public read)
- **Path:** `{publisher_id}/{video_id}.mp4`
- **Upload:** Server-side via `serviceClient` (downloads from BytePlus CDN → uploads to Supabase)
- **RLS:** Public read, user-scoped insert/delete, no update policy
- **CDN:** Supabase CDN (included)

### Problems at Scale

| Problem | Impact |
|---|---|
| Video buffered in function memory | OOM at 50-100MB videos |
| Upload to Supabase from Vercel (not same network) | Slow — cross-region transfer |
| No storage quota per user | Unlimited accumulation |
| No lifecycle rules | Costs grow indefinitely |
| Public bucket | Any URL is accessible (by design, but no expiry) |

### TOS Migration Option

BytePlus TOS (Torch Object Storage) is S3-compatible and on the same network as their video generation:

| Advantage | Detail |
|---|---|
| Same network | BytePlus video → TOS = fast, no cross-region |
| S3-compatible | Minimal code changes (swap Supabase upload for S3 PutObject) |
| CDN included | Built-in CDN for delivery |
| Lifecycle rules | Auto-delete after N days |
| Cost | Likely cheaper than Supabase for bulk video storage |

**Decision:** Ask Ben/Dylan about TOS setup (Question 4 in byteplus-questions-reference.md). For hackathon, Supabase works but TOS is better long-term.

---

## Key Decisions

### 1. Global Concurrency Cap — Must Add

Add a DB-backed counter limiting total active BytePlus submissions system-wide. Set to match BytePlus account limit (50 or 100 after increase).

### 2. Retry Logic on 429 — Must Add

Add exponential backoff in `submitSeedanceJob()` for 429 and 5xx responses (3 retries: 1s, 2s, 4s).

### 3. Webhook Over Polling — Already Decided

See `docs/brainstorms/2026-03-11-webhook-polling-migration-brainstorm.md`. Callback_url reduces polling from 2,400 req/15s to ~150 total callbacks. Pending BytePlus confirmation for CDA 2.0.

### 4. Content Moderation — Basic Blocklist for Hackathon

A prompt blocklist is sufficient for the event. Full moderation API integration is post-hackathon.

### 5. Storage Lifecycle — 30-Day TTL

Auto-delete hackathon videos after 30 days. Users can download before then.

### 6. Fix maxDuration on POST Route

Raise from 60 to 120. Or parallelize the submission loop so it completes faster.

---

## Implementation Priority

| Priority | Item | Effort |
|---|---|---|
| Must fix | Get concurrent tasks raised to 100+ (BytePlus) | External |
| Must fix | Global concurrency cap (DB counter) | ~2 hours |
| Must fix | Retry + backoff on 429 in submitSeedanceJob() | ~1 hour |
| Must fix | Raise POST maxDuration to 120 | 1 line |
| Must fix | Implement webhook (callback_url) | ~1 day |
| Should fix | Basic prompt blocklist | ~2 hours |
| Should fix | Reduce poll interval 15s → 60s | 1 line |
| Should fix | Per-user concurrency limit (max 4 active) | ~1 hour |
| Should fix | Storage lifecycle rules (30-day TTL) | Config only |
| Should fix | Parallelize submission loop | ~1 hour |
| Nice to have | TOS migration | ~4 hours |
| Nice to have | Magic-byte validation on uploads | ~1 hour |
| Nice to have | Cursor-based pagination | ~2 hours |

---

## Resolved Questions

- **Do we need Celery/BullMQ?** → No. BytePlus is the task queue with callback_url.
- **Webhook or polling?** → Both. Webhook for happy path, 60s polling as fallback. See webhook brainstorm doc.
- **Endpoint rate limit in console?** → Leave unset. It's a per-endpoint cap YOU set (can only go lower, not higher than model limit). Not useful for us.

---

## Related Docs

- **Load simulation:** `docs/hackathon.md`
- **Webhook brainstorm:** `docs/brainstorms/2026-03-11-webhook-polling-migration-brainstorm.md`
- **BytePlus questions:** `docs/brainstorms/byteplus-questions-reference.md`
- **Seedance integration fix:** `docs/solutions/integration-issues/byteplus-seedance-polling-broken-response-path-and-ssrf-allowlist.md`
- **Security review:** `docs/solutions/security-issues/video-generator-code-review-p1-p2-fixes.md`
