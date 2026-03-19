---
title: Additional Verification Tests & BytePlus Readiness Report
date: 2026-03-19
status: active
---

# Additional Verification Tests & BytePlus Readiness Report

## What We're Building

Two deliverables:

1. **Additional verification tests** to confirm platform reliability, scale limits, and error recovery before the March 28 hackathon
2. **BytePlus readiness report** (MD file) summarizing all test results — to be fed into NotebookLM for slide generation

## Context

### Already Tested (March 18, 2026)
- 60 real BytePlus videos: 100% success (60/60)
- Local mock tests: auth, concurrency limits, credits, storage, RLS all passing
- Multi-account key rotation: 6/6 videos, even distribution
- Dashboard load: 100% success at 5 VUs
- Frame upload: 100% success, p95 1.1s

### Not Yet Tested
- Mock parallel downloads (mockparallel scenario — prepared, not run)
- Queue drain speed (mockqueue scenario — prepared, not run)
- Credit accuracy verification (verify-credits.js — prepared, not run)
- End-to-end user flow (sign up -> generate -> download -> verify file is real video)
- Error recovery (network drops, provider timeouts, stuck job cleanup)
- Scale limits (breaking point discovery)
- Vercel serverless cold starts under load

## Additional Tests to Run

### Category 1: Already Prepared (Need Vercel Deploy)

| Test | What It Proves | Env Vars Needed |
|------|---------------|-----------------|
| mockparallel (10 VUs) | Downloads run in parallel, not serial | USE_MOCK_PROVIDER=true, MOCK_DELAY_SEC=5 |
| mockqueue (30 VUs) | Queue drains correctly at 10-slot limit | Same + MAX_GLOBAL_CONCURRENT_JOBS=10 |

### Category 2: Can Run Now (No Deploy)

| Test | What It Proves |
|------|---------------|
| verify-credits.js | Credit billing accuracy from the 60-video test |
| Supabase SQL audit | Zero orphaned rows, correct status distribution |

### Category 3: New Tests to Consider

#### E2E Reliability
- **Full user journey**: Sign up with invite code -> land on dashboard -> submit video -> poll until complete -> download final MP4 -> verify file is valid video (not zero-byte)
- **Why**: Proves the entire flow works, not just individual API calls

#### Error Recovery
- **Kill mid-flight**: Submit 10 videos, force-fail 5 mid-processing (set status to 'failed' in DB) -> verify credits refunded, queue drains remaining, no stuck rows
- **Provider timeout**: Set MOCK_DELAY_SEC=300 (5 min) -> verify stale job cleanup kicks in at 30 min mark
- **Network interruption**: What happens if download fails mid-stream? Does retry work?

#### Scale Discovery
- **Ramp until break**: Start at 10 VUs, increase by 10 every minute. Watch for: Supabase connection pool exhaustion, Vercel function timeout cascade, response time degradation
- **Signup surge**: 100 users signing up in 60 seconds (simulates hackathon start). Already saw 75% success at 3 VUs — what's the real limit?

#### Data Integrity
- **RLS isolation**: User A cannot see User B's videos (already tested locally, should test on Vercel)
- **Credit atomicity**: Two concurrent video submits for a user with exactly 2 credits — should both succeed, not double-deduct

## BytePlus Report

### Audience
Both technical team and business stakeholders at BytePlus.

### Format
Single MD file structured for NotebookLM slide generation. Sections should be self-contained (each maps to ~1 slide).

### Content Outline
1. Executive summary (1 paragraph)
2. Test overview (what, when, how)
3. Results table (60 videos, 100% success)
4. Performance metrics (timing, throughput)
5. Infrastructure validated (queue, webhooks, multi-account)
6. Architecture diagram (text-based)
7. Hackathon readiness status
8. Scale projections for March 28

### Tone
Professional, factual, results-focused. No asks/requests — purely reporting our readiness and test results.

## Key Decisions

1. **Report is results-only** — no requests to BytePlus (e.g., higher limits, new models)
2. **Report targets both technical and business audiences** — executive summary + technical detail
3. **Timeline is ASAP** — report needed today/tomorrow for upcoming communication
4. **Test coverage**: reliability + scale + error recovery (comprehensive)
5. **NotebookLM format** — sections should be slide-friendly (concise, self-contained)

## Open Questions

None — requirements are clear. Proceed to creating the report.
