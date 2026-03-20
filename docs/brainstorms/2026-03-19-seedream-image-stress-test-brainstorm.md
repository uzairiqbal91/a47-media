# Brainstorm: Seedream 5.0 Lite Image Stress Test (300 Images)

**Date**: March 19, 2026
**Context**: Hackathon March 28 — need to validate BytePlus Seedream image generation throughput alongside video pipeline readiness.

## What We're Building

A k6 stress test for the AI Image Studio that generates 300 images through the Seedream 5.0 Lite API (`seedream-5-0-260128`) to discover BytePlus's actual concurrent image generation limits — similar to how our video stress test revealed their GPU scheduling bottleneck (50 accepted, 1-2 completed at a time).

**Two phases:**
1. **Mock mode** — Build mock image provider (like video's `USE_MOCK_PROVIDER`), validate our platform handles 300 images without errors (storage, DB writes, concurrency)
2. **Real Seedream** — 300 real API calls to discover BytePlus throughput limits, completion times, and error behavior under load

## Why This Approach

- We discovered video's real behavior only under load (50 concurrent → 1-2 GPU completions at a time). Seedream likely has similar undocumented limits.
- Mock-first catches platform bugs for free before spending on real API calls.
- 300 images is realistic for hackathon day (600 users × ~0.5 images each in first hour).

## Key Decisions

1. **Mock first, then real** — Free platform validation → paid throughput discovery
2. **Raise daily limit for test** — Temporarily set `MAX_DAILY_GENERATIONS` higher so fewer users can generate more images, testing Seedream throughput not user distribution
3. **Primary goal: BytePlus Seedream throughput** — Discover actual concurrent limit, completion times, error patterns under load
4. **Reuse existing 50 test users** — `stress-test-0` through `stress-test-49` already in Supabase. Images don't consume credits.
5. **Use real Seedream 5.0 Lite API** — Same model (`seedream-5-0-260128`) and endpoint as production

## Test Scenarios

### Mock Phase (Tier 1)

| Scenario | VUs | Images | What It Tests |
|----------|-----|--------|---------------|
| Smoke | 1 | 5 singles | Basic POST/GET flow with mock |
| Batch burst | 10 | 40 (4×10) | Batch generation + parallel download |
| Concurrency spike | 30 | 300 (10×30) | 30 users × 10 images each, sustained |
| Storage throughput | 50 | 200 | 50 concurrent storage writes |

### Real Phase (Tier 2)

| Scenario | VUs | Images | What It Tests |
|----------|-----|--------|---------------|
| Warm-up | 5 | 10 | Baseline — completion time per image |
| Ramp | 0→30 VUs over 1m | ~150 | Discover where BytePlus starts throttling |
| Full stress | 50 VUs | 300 | Max throughput, error rate, p95 latency |

## Infrastructure Needed

1. **Mock image provider** — Add to `ai-image-models.ts` or `route.ts`, same `USE_MOCK_PROVIDER` flag. Return a small public domain image URL for download testing.
2. **k6 scenario script** — `scripts/stress-test/scenarios/image-generation.js` (mirrors `video-generation.js`)
3. **Raised daily limit** — `MAX_DAILY_GENERATIONS` as env var (currently hardcoded constant = 20)
4. **Concurrency limit bump** — `MAX_USER_CONCURRENT_IMAGES` env var from 4 → 20 for test

## Env Vars for Testing

| Variable | Default | Test Value |
|----------|---------|------------|
| `USE_MOCK_PROVIDER` | unset | `true` (mock phase) |
| `MAX_DAILY_GENERATIONS` | 20 (constant) | 300 (needs code change to read env) |
| `MAX_USER_CONCURRENT_IMAGES` | 4 | 20 |
| `MOCK_DELAY_SEC_IMAGES` | 3 | 3 (simulates Seedream ~3s latency) |

## Success Criteria

| Metric | Target |
|--------|--------|
| Image generation p95 | < 15s (Seedream typically ~5-10s) |
| Error rate | < 5% |
| Storage upload success | 100% |
| 300 images completed | Within 30 minutes |
| BytePlus concurrent limit discovered | Documented |
| RLS isolation | Zero cross-user leaks |

## Differences from Video Stress Test

| Aspect | Video | Image |
|--------|-------|-------|
| Provider | BytePlus Seedance (slow, ~5-6min) | BytePlus Seedream (fast, ~5-10s) |
| Completion model | Webhook + poll | Synchronous (returns in same request) |
| Global queue | Yes (drain pending) | No (no known Seedream limit) |
| Credits | Yes (deduct + refund) | No (daily quota only) |
| Download size | 8-100MB video | ~100KB-1MB image |
| Mock complexity | Task ID + timestamp encoding | Simple URL return |

## Open Questions

*None — all resolved during brainstorm.*

## Related Documentation

- Video stress test runbook: `docs/plans/2026-03-17-stress-test-runbook.md`
- Video stress test results: `docs/byteplus-readiness-report-march-2026.md`
- AI Image Studio CLAUDE.md section: See "AI Image Studio" in CLAUDE.md
- Image API: `src/app/api/ai-images/route.ts`
- Image models: `src/lib/ai/ai-image-models.ts`
