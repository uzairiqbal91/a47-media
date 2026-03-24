---
title: Hackathon Stress Test — Layered Load Simulation
topic: stress-testing
date: 2026-03-13
status: active
approach: layered-test-pyramid
---

# Hackathon Stress Test — Layered Load Simulation

## What We're Building

A 3-tier stress testing strategy to validate the AI video generation pipeline can handle 600 concurrent hackathon users on March 28, 2026. Uses mock providers for cheap infrastructure testing, then a small real BytePlus validation.

**Goal**: End-to-end validation — Vercel functions, Supabase throughput, webhook/polling pipeline, credit system, CAS idempotency, and BytePlus integration — while minimizing credit spend.

## Why This Approach

- **Cost**: Tier 1-2 cost $0 (mock provider). Tier 3 costs ~$7-14 (10-20 real videos).
- **Speed**: Runnable ASAP without BytePlus coordination.
- **Coverage**: Tests 90% of failure modes before any real API calls.
- **Risk isolation**: Each tier targets different failure modes, so issues are easy to diagnose.

Alternative considered: Full BytePlus rehearsal (100-200 real concurrent jobs, $70-140+). Rejected for now — too expensive for initial validation and requires BytePlus coordination. Can be added later during March 18-21 window if needed.

## Key Decisions

1. **Layered pyramid over full rehearsal** — Mock provider tests infrastructure cheaply; real BytePlus only for final validation
2. **Minimize credit spend** — Use mock/stub for volume testing, real BytePlus for 10-20 validation runs only
3. **Run ASAP independently** — Don't wait for BytePlus coordination; test our stack first
4. **Need to create test users** — No test accounts exist; need a seeding script for 50-100 users with credits
5. **k6 as load testing tool** — Existing skeleton in `docs/brainstorms/2026-03-11-hackathon-load-scaling-brainstorm.md`

## The Three Tiers

### Tier 1 — Mock Provider + k6 Load ($0)

**What**: Replace BytePlus API with a mock endpoint that returns `succeeded` after 3-5s delay. k6 sends 50-200 virtual users against deployed Vercel app.

**Tests**:
- Supabase read/write throughput under concurrent load
- Vercel function concurrency limits
- Credit deduction/refund atomicity under race conditions
- CAS idempotency guard (webhook vs polling race)
- Polling debounce (10s server-side, 60s client-side)
- Stale job cleanup (30-min auto-fail)

**What it doesn't test**: BytePlus API behavior, real video download/upload, CDN latency.

**Requires**:
- Mock provider endpoint (simple Express/Vercel function that mimics BytePlus response shape)
- Feature flag or env var to swap real provider for mock (`USE_MOCK_PROVIDER=true`)
- k6 script with realistic ramp pattern (1m ramp to 50 VUs, 3m sustain at 200, 1m ramp down)
- Auth tokens for at least 1 test user (single-user is fine for infra testing)

### Tier 2 — Multi-User Auth + Real Supabase ($0)

**What**: Seed 50-100 test users in Supabase with credit balances. Run Tier 1 k6 script but with per-VU auth tokens (each VU = different user).

**Tests**:
- RLS policy correctness under concurrent multi-user access
- Per-user credit isolation (no cross-user deduction)
- Per-user rate limit enforcement (when implemented)
- Per-user concurrency limit (max 2 active jobs, when implemented)
- Storage path isolation (`{userId}/{rowId}.mp4`)

**Requires**:
- User seeding script (create accounts + credit balances via service client)
- k6 script updated to rotate through auth tokens per VU
- Cleanup script to delete test users + their data after

### Tier 3 — Real BytePlus Validation (~$7-14)

**What**: 10-20 real video submissions through the full pipeline. Validates BytePlus API, webhook delivery, video download, Supabase storage upload.

**Tests**:
- BytePlus submission → webhook callback → download → storage → completed (full pipeline)
- Webhook delivery reliability (does every `succeeded` callback arrive?)
- Video download speed from BytePlus CDN to Vercel function
- Supabase storage upload with real 5-22 MB video files
- End-to-end latency: submission to `completed` status

**Requires**:
- Real BytePlus API key with sufficient credits
- Webhook endpoint deployed and reachable
- 10-20 test prompts (simple, short: "a cat walking", etc.)
- Monitoring: Vercel logs, Supabase dashboard, BytePlus console

## Success Criteria

| Metric | Target | Measured At |
|--------|--------|-------------|
| POST /api/ai-videos p95 latency | < 3s | k6 threshold |
| GET /api/ai-videos/[id] p95 latency | < 500ms | k6 threshold |
| Error rate (non-429) | < 5% | k6 threshold |
| Credit deduction accuracy | 100% (no double-deduct, no missing refund) | DB audit query |
| CAS race: exactly 1 handler claims | 100% | Log audit |
| Webhook delivery rate | 100% of `succeeded` callbacks received | BytePlus logs vs our DB |
| End-to-end completion | 10/10 test videos reach `completed` | Tier 3 manual check |

## Resolved Questions

1. **Where to host the mock provider?** → **Feature flag in route** (`USE_MOCK_PROVIDER=true`). `submitSeedanceJob()` returns a fake task ID after 3-5s delay when flag is set. Zero new infrastructure.
2. **Should Tier 3 run against staging or production?** → **Tier 1-2 on Vercel preview deploy** (isolated from prod URL, same Vercel infra, cleanup script for test data). **Tier 3 on production** (needs real webhook URL that BytePlus knows about, only 10-20 videos so low risk).
3. **How to generate auth tokens for k6?** → **Service role key** for Tier 1 (simplest, bypasses RLS). For Tier 2 multi-user testing, switch to pre-generated JWTs to test RLS isolation.

## Infrastructure Gaps Found

- **Per-user rate limit (50/hr)**: DB index exists but enforcement code is missing from `route.ts`
- **Per-user concurrency limit (max 2 active)**: Planned in hackathon plan but not implemented
- **Global concurrency cap**: Designed in brainstorm doc, conditional on BytePlus queue/reject behavior
- **No test infrastructure**: No k6 scripts, no test users, no mock providers exist yet

## Questions for BytePlus (Ben/Dylan)

### Must-know (blocks planning):
1. **Current concurrent task limit** — Is it 10, 50, or other? Need exact number for `GLOBAL_CONCURRENT_LIMIT`.
2. **Queue or reject when limit exceeded?** — Returns 200 (queued) or 429 (rejected)? Determines if we need global cap on our side.
3. **Can you increase to 100-200 concurrent tasks before March 28?** — 50 concurrent = ~9 min wait at peak. 100+ = ~4 min.
4. **CDA 2.0 / Seedance 2.0** — Available? Model ID string? Does webhook payload format change?

### Nice-to-have:
5. **Joint stress test window March 18-21?** — 50-100 concurrent real submissions, need them monitoring their side.
6. **Rate limit headers?** — `Retry-After`, `X-RateLimit-Remaining` — helps smarter backoff.
7. **TOS bucket provisioning** — S3-compatible storage under our account? Could eliminate download+reupload hop.
8. **Which services are covered by $20K credits?** — ModelArk only, or also TOS/CDN/ECS?

### BytePlus must monitor during joint stress test:
- Concurrent task slot utilization (peak, average)
- Webhook callback delivery rate and latency (are any dropped/delayed/duplicated?)
- CDN download throughput under 20+ concurrent fetches
- Per-task generation time distribution under load (does 60s → 300s at 50 concurrent?)

### Our side vs their side:
| We test | They test |
|---|---|
| Vercel function concurrency | Task slot utilization |
| Supabase throughput | Webhook delivery rate |
| CAS idempotency under race | CDN throughput under load |
| Credit system atomicity | Generation time scaling |
| Polling/webhook pipeline | Queue/reject behavior at limit |

## References

- [Hackathon load scaling brainstorm](2026-03-11-hackathon-load-scaling-brainstorm.md) — k6 skeleton, 5 test scenarios
- [Hackathon prep doc](../hackathon.md) — Load projections, BytePlus limits, credit budget
- [Global concurrency cap brainstorm](2026-03-12-global-concurrency-cap-brainstorm.md) — `checkGlobalConcurrency()` design
- [Webhook CAS fix](../solutions/integration-issues/byteplus-webhook-polling-race-condition-cas-idempotency.md) — Race condition this test should validate
