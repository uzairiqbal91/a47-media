# Hackathon Readiness Audit — March 28, 2026

**Date**: 2026-03-22
**Days remaining**: 6
**Participants**: ~600
**Event window**: 4 hours

---

## Current State: What's Production-Ready

### On upstream/main (deployed to Vercel)

| Feature | Status | PR | Notes |
|---------|--------|-----|-------|
| AI Video Generator (Seedance 1.5) | Deployed | Multiple | Full pipeline working |
| Webhook + CAS idempotency | Deployed | #111+ | 83.7% webhook, 16.3% poll fallback |
| Global queue system | Deployed | #119 | Postgres-backed FIFO, drain on completion/cron |
| Multi-account key rotation | Deployed | #129 | 2 keys = 20 concurrent capacity |
| Per-user limits (2 concurrent, 50/hr) | Deployed | #114 | Batch-aware, fail-open |
| Credit system (deduct/refund) | Deployed | Multiple | Atomic Postgres RPC, idempotent refunds |
| Retry + exponential backoff (429/5xx) | Deployed | #122 | 3x, 1s/2s/4s + jitter |
| Enhance-prompt (vision + Perplexity search) | Deployed | #138 | Haiku classifier gate + Sonar context |
| TOS storage integration | Deployed | #118 | Feature-flagged, ON HOLD for hackathon |
| CSP headers for BytePlus | Deployed | #134 | `bytepluses.com` + `volces.com` |
| Stale job cleanup (30min) | Deployed | #122 | Auto-fail + credit refund |
| 429 toast UX | Deployed | #114 | Distinct from 402 insufficient credits |
| Feature gating + tiered credits | Deployed | #137 | Hackathon launch strategy |
| Left-panel layout redesign | Deployed | #135 | Horizontal AI Studio layout |
| Reference image support | Deployed | #120 | Optional style/subject influence |

### Stress Test Results (Mar 19) — Validated at Scale

- **546 submitted, 533 completed, 0 failed** (200 VUs × 3 iter)
- Webhook 83.7%, poll fallback 16.3%
- Avg 349.6s, P95 558.9s (with 10 concurrent / 1 account)
- Queue peaked at 49/50
- **Conclusion**: System works, but 10 concurrent = long waits. Need more capacity.

---

## CRITICAL: Outstanding Items (Must Fix Before Mar 28)

### P0 — Will Break the Event

| # | Item | Owner | Status | Risk if Skipped |
|---|------|-------|--------|-----------------|
| 1 | **BytePlus concurrent limit increase** | BytePlus (Ben/Dylan) + Ken | PENDING — Currently 2 accounts × 10 = 20 concurrent. Need 100+ for 600 users. | 580 users queue for hours. Event fails. |
| 2 | **~~Set `ARK_API_KEYS` on Vercel~~** | ~~Andre~~ | NOT NEEDED — BytePlus raising single key to 100 concurrent on event day | Single `BYTEPLUS_MODELARK_API_KEY` sufficient |
| 3 | **Set `MAX_GLOBAL_CONCURRENT_JOBS` on Vercel** | Andre | PENDING — Default is 10, should match actual BytePlus capacity | Queue underutilizes available slots |
| 4 | **Set `BYTEPLUS_WEBHOOK_SECRET` on Vercel** | Andre | CHECK — Webhook won't work without this | Falls back to 60s polling = slower UX |
| 5 | **Set `CRON_SECRET` on Vercel** | Andre | CHECK — Queue drain cron needs this | Queue stops draining on missed webhooks |
| 6 | **Disable Supabase spend cap** | Andre | PENDING — If storage/egress hits limit, ALL routes return 500 | Entire platform goes down mid-event |
| 7 | **Auto-credit on signup** | Ken/Andre | ✅ RESOLVED — Default 30 credits on signup. Hackathon users claim 240 credits via redemption code on event day. | Users sign up but have 0 credits |

### P1 — Should Fix (Significant Impact)

| # | Item | Owner | Effort | Risk if Skipped |
|---|------|-------|--------|-----------------|
| 8 | **~~Basic prompt blocklist~~** | ~~Ken~~ | ~~2-3 hrs~~ | SKIPPED — Accepted risk for 4hr event |
| 9 | **~~`/api/health` endpoint~~** | ~~Ken~~ | ~~30 min~~ | SKIPPED — Monitoring via Vercel + Supabase dashboards directly |
| 10 | **Clean up stress test data** | Ken | 1 hr | ✅ DONE (Mar 24) — All test data removed, verified clean |

### P2 — Nice to Have

| # | Item | Effort | Risk if Skipped |
|---|------|--------|-----------------|
| 11 | SSRF allowlist fix (`.endsWith` → proper subdomain) | 30 min | Theoretical attack vector, low risk |
| 12 | Image domain allowlist (`hostname: '**'`) | 30 min | Open image proxy, low risk for 4hr event |
| 13 | Storage lifecycle rules (30-day auto-delete) | Config only | 72 GB sits in Supabase forever (cleanup later) |
| 14 | Parallelize submission loop | 1 hr | Sequential batch is slower but works |

---

## Env Vars Checklist for Vercel Production

Andre needs to verify/set these:

### AI Videos (Critical)

| Env Var | Value | Status |
|---------|-------|--------|
| `BYTEPLUS_MODELARK_API_KEY` | Primary Seedance API key | Should exist |
| `ARK_API_KEYS` | Single key (BytePlus raising to 100 concurrent) | **NOT NEEDED** — single key sufficient |
| `BYTEPLUS_WEBHOOK_SECRET` | `openssl rand -hex 32` | **CHECK** |
| `MAX_GLOBAL_CONCURRENT_JOBS` | Match BytePlus capacity (20 now, update when increased) | **MUST SET** |
| `MAX_USER_CONCURRENT_JOBS` | `2` (default) | OK as default |
| `MAX_USER_HOURLY_VIDEOS` | `50` (default) | OK as default |
| `CRON_SECRET` | Vercel cron auth token | **CHECK** |
| `VIDEO_STORAGE_PROVIDER` | `supabase` (default, TOS on hold) | OK as default |

### AI Images (if enabled)

| Env Var | Value | Status |
|---------|-------|--------|
| `BYTEPLUS_SEEDREAM_API_KEY` | Seedream 5.0 API key | CHECK |
| `MAX_USER_CONCURRENT_IMAGES` | `4` (default) | OK |

### Core (should already exist)

| Env Var | Status |
|---------|--------|
| `NEXT_PUBLIC_SUPABASE_URL` | Should exist |
| `SUPABASE_SERVICE_ROLE_KEY` | Should exist |
| `OPENROUTER_API_KEY` | Should exist |

---

## Capacity Math (Current vs Needed)

### Current: 1 account × 10 concurrent = 10 (default)

BytePlus will increase to **100 concurrent on event day** for Ken's single API key.

### Hackathon Day: 1 account × 100 concurrent = 100

| Metric | Value |
|--------|-------|
| Throughput | ~100 videos/min |
| Peak queue (500 burst) | 400 waiting |
| Wait for last in queue | ~4 min |
| Time to clear 6,000 videos | ~1 hour |
| **Verdict** | **Acceptable** |

**Important**: `MAX_GLOBAL_CONCURRENT_JOBS` must be set to `100` on Vercel on event day (or just before). Multi-account key rotation (`ARK_API_KEYS`) is NOT needed — single key with 100 concurrent is sufficient.

---

## Backup Plans

### If BytePlus Doesn't Flip to 100 Concurrent in Time

**Backup A**: Use multi-account key rotation. Get additional API keys from BytePlus. Each key = 10 concurrent. Set `ARK_API_KEYS=key1,key2,...` on Vercel. Code already supports N keys.

**Backup B**: Lower per-user limits. Set `MAX_USER_CONCURRENT_JOBS=1` so each user can only have 1 active job. Reduces queue pressure but worse UX.

**Backup C**: Disable batch mode. Only allow 1 video at a time (no quantity selector). Fewer submissions = less queue pressure.

### If BytePlus API Goes Down

**Backup**: No fallback. DashScope Wan 2.6 is too slow and different API. If BytePlus is down, video generation is unavailable. Show a clear error message and provide a "retry later" UX.

### If Supabase Goes Down

**Backup**: Nothing works (auth, DB, storage all on Supabase). Pray it doesn't happen. The Pro plan has 99.9% uptime SLA.

### If Vercel Functions Hit Limits

**Backup**: Vercel Pro plan allows ~12 concurrent functions. At peak, video downloads queue for 15-30s extra (analyzed in brainstorm). This is acceptable — not a real risk.

### If Storage Fills Up

**Backup**: Supabase Pro plan includes 100 GB. At moderate usage (6,000 videos × 12 MB) = 72 GB — within limits. If heavy (12,000 videos) = 144 GB → $0.92 overage. **Must disable spend cap.**

---

## Recommended Demo Flow

1. **Sign up / login** → Show credit balance (240 credits)
2. **Type a simple prompt** → "A cat walking on a beach at sunset"
3. **Click Enhance** → Show how AI improves the prompt (Perplexity search + Seedance guide)
4. **Generate (720p, 5s)** → 5 credits, ~60s wait
5. **Show video result** → Play in the history panel
6. **Try with reference image** → Upload a photo, generate video with that style
7. **Show queue position** → If busy, show "Position N in queue" UX
8. **Try different aspect ratios** → 16:9 (landscape), 9:16 (portrait/TikTok)

---

## Action Items — Priority Order

### This Week (Before Mar 28)

1. **Ken → Confirm BytePlus timing**: When exactly will they flip to 100 concurrent? Before or day-of?
2. **Ken → Send Andre env var checklist**: `MAX_GLOBAL_CONCURRENT_JOBS=100`, `BYTEPLUS_WEBHOOK_SECRET`, `CRON_SECRET`
3. **Andre → Set Vercel env vars**: See checklist above
4. **Andre → Disable Supabase spend cap**: Project Settings → Billing
5. **Ken → Build credit allocation mechanism**: Promo code or bulk injection script for 240 credits
6. **Ken → Run stress test cleanup**: Execute `docs/plans/2026-03-22-chore-cleanup-stress-test-data-plan.md`
7. **Ken → Implement prompt blocklist**: Basic NSFW/violence keyword filter (P1)
8. **Ken → Add `/api/health` endpoint**: Supabase + BytePlus reachability check

### Day Before (Mar 27)

9. **Smoke test**: Generate 5-10 videos on production to verify full pipeline
10. **Monitor dashboard**: Check Supabase usage, BytePlus credit balance
11. **Prepare emergency contacts**: BytePlus support, Supabase support

### Day Of (Mar 28)

12. **Monitor queue depth**: Watch `MAX_GLOBAL_CONCURRENT_JOBS` utilization
13. **Watch credit burn rate**: 144,000 total credits, track consumption
14. **Have laptop ready**: For env var changes if limits need adjusting

---

## Resolved Questions

1. **BytePlus concurrent limit**: ~~Need more keys~~ → BytePlus will increase single key to **100 concurrent on event day**. No multi-account needed.
2. **User provisioning**: Users sign up themselves at the event (self-service). No bulk creation needed.

## Resolved Questions (cont.)

3. **Credits on signup**: Users get 5 credits by default on signup. For hackathon, two options:
   - **Option A**: Promo code redemption → adds 235 credits (5 + 235 = 240)
   - **Option B**: Manual injection → bulk update credits table for whitelisted users

   Either way needs to be built/prepared before Mar 28.

## Open Questions

1. **Promo code vs manual injection**: Which credit approach? Promo code needs a UI + API. Manual injection is simpler but requires knowing user IDs after signup.
2. **Signup rate limits**: Supabase was bumped to 300 signups/5min (per MEMORY.md). Is that enough for 600 users in the first 10 minutes? May need to stagger.
3. **When does BytePlus flip to 100 concurrent?** Need to confirm timing — must be active before event starts.
