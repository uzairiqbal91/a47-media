---
title: "BytePlus GPU Scheduling Bottleneck vs Local Queue: Stress Test Analysis"
category: performance-issues
tags: [byteplus, concurrent-limit, gpu-scheduling, queue-system, stress-test, mock-provider, serverless-state, verification]
module: AI Video Generation
symptom: "60-video BytePlus stress test showed completions spread over 11 minutes (1-2 at a time) instead of expected 50 concurrent completions"
root_cause: "BytePlus 50-concurrent limit is an acceptance queue, not 50 parallel GPUs. Jobs complete 1-2 at a time as GPU slots free up. Our system responds within 3-5s per callback."
date_solved: 2026-03-18
severity: medium
---

# BytePlus GPU Scheduling Bottleneck vs Local Queue

## Problem

Ran a 60-video BytePlus stress test (all from 1 API account, 720p 10s videos). BytePlus has a 50-concurrent task limit per account. Expected 50 videos to complete roughly simultaneously, but observed completions spread over 11 minutes, arriving 1-2 at a time. User suspected our queue system was the bottleneck.

## Investigation

### 1. Database Timing Analysis

All 60 videos submitted to our API within 18 seconds. Completions spread across 670 seconds. Max 4 completions per 15-second window.

### 2. BytePlus Task ID Forensics

Task IDs follow format `cgt-YYYYMMDDHHMMSS-xxxxx` (contains submission timestamp). Analysis showed:
- First 50 tasks submitted to BytePlus in 8 seconds (fast path)
- Last 10 tasks delayed 1-2 minutes by our queue (race between concurrent Vercel functions pushed active count over limit)

### 3. Download Parallelism Check

Reviewed `upload-video.ts` — no concurrency limit on downloads. Each download runs as an independent Vercel serverless function with 120s timeout. Found two downloads starting at identical timestamp (17:54:14), both completed by 17:54:16 — parallel downloads confirmed working.

### 4. Webhook Log Analysis

BytePlus sends `succeeded` callbacks 1-2 at a time, `running` callbacks staggered ~10 seconds apart. Our webhook handler processes each within 3-5 seconds (CAS claim `processing -> downloading` -> download -> upload -> complete -> drain).

### 5. CAS Idempotency Verification

Both webhook and poll routes use the same CAS guard: `UPDATE ... SET status='downloading' WHERE status='processing'` with `.maybeSingle()`. Only one wins — no duplicate processing.

## Root Cause

**BytePlus's 50-concurrent limit is an acceptance queue, not 50 parallel GPUs.** They accept up to 50 jobs simultaneously but process them through limited GPU workers, completing 1-2 at a time as slots free up. Our system correctly responds within 3-5s per callback — the entire completion spread is BytePlus GPU scheduling.

Our queue's impact was minor: delayed last 10 jobs by 1-2 minutes due to a race condition where concurrent Vercel functions counting active jobs briefly saw counts > 50.

## Solution

Built mock provider and verification test infrastructure to definitively prove our system handles parallelism correctly.

### Mock Provider (`ai-video-providers.ts`)

```typescript
const USE_MOCK = process.env.USE_MOCK_PROVIDER === 'true'
const MOCK_DELAY_SEC = parseInt(process.env.MOCK_DELAY_SEC || '5', 10)
const MOCK_VIDEO_URL = 'https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/720/Big_Buck_Bunny_720_10s_1MB.mp4'

// Production guard
if (USE_MOCK && process.env.VERCEL_ENV === 'production') {
  throw new Error('[MOCK MODE] Cannot use mock provider in production!')
}

// submitSeedanceJob — encode timestamp in ID (serverless = no shared memory)
if (USE_MOCK) {
  const mockId = `mock-${Date.now()}-${crypto.randomUUID()}`
  return mockId
}

// pollSeedanceJob — extract timestamp, return succeeded after delay
if (USE_MOCK && taskId.startsWith('mock-')) {
  const submitTime = parseInt(taskId.split('-')[1], 10)
  const elapsed = (Date.now() - submitTime) / 1000
  if (elapsed < MOCK_DELAY_SEC) return { status: 'processing' }
  return { status: 'succeeded', videoUrl: MOCK_VIDEO_URL }
}
```

Key design: **stateless mock**. Originally used `Map` for tracking submit times — fails in serverless (no shared memory across function invocations). Fixed by encoding timestamp directly in the mock task ID.

### k6 Verification Scenarios (`video-generation.js`)

- **`mockparallel`**: 10 VUs, 1 iteration each — verifies parallel download throughput
- **`mockqueue`**: 30 VUs with `MAX_GLOBAL_CONCURRENT_JOBS=10` — verifies queue drain speed

### Credit Verification (`verify-credits.js`)

Post-test script comparing video completions/failures against credit deductions/refunds for all test users.

## Prevention & Best Practices

### 1. Mock Provider Pattern

Always test system parallelism independently of external providers. Mock providers should:
- Accept same request format as real provider
- Complete independently (not provider-limited)
- Return real URLs for end-to-end download testing
- Have production safety guards

### 2. Serverless State Rule

**Never use in-memory state (Map, Set, global variables) for cross-request data in serverless.** Options:
- Encode state in identifiers (timestamp-in-ID pattern)
- Use database as source of truth
- Use Redis for caching (never as sole source)

### 3. Proving Internal vs External Bottleneck

Systematic approach:
1. **DB timing** — When were jobs submitted vs completed?
2. **Task ID forensics** — When did provider actually receive the job?
3. **Webhook logs** — How fast does provider send callbacks?
4. **Download timing** — Do parallel downloads at same timestamp both complete quickly?

If completions are serial but submissions are parallel, bottleneck is external.

### 4. Stress Test Checklist

| Step | Action |
|------|--------|
| Pre-test | Set `USE_MOCK_PROVIDER`, `MOCK_DELAY_SEC`, `MAX_GLOBAL_CONCURRENT_JOBS` |
| Seed | Run `seed-test-users.ts` (50 users, 240 credits each) |
| Clean | Run `cleanup-test-videos.js` between test runs |
| Test | Run k6 scenario (`mockparallel`, `mockqueue`, etc.) |
| Verify | Run `verify-credits.js` for credit accuracy |
| Cleanup | Run `cleanup-safe.ts`, remove mock env vars, redeploy |

## Related Documentation

- [BytePlus Queue Buffer & Concurrent Limit Management](../integration-issues/byteplus-queue-buffer-concurrent-limit-management.md) — Queue system design
- [BytePlus Key Rotation & Multi-Account Scaling](../integration-issues/byteplus-key-rotation-multi-account-scaling.md) — Scaling to 120 concurrent slots
- [BytePlus OmniHuman 429 Client Timeout Mismatch](../integration-issues/byteplus-omnihuman-429-client-timeout-mismatch.md) — Timeout orphaning
- [AI Video API Concurrency & Rate Limiting](../security-issues/ai-video-api-concurrency-rate-limiting.md) — Per-user limits
- [BytePlus Webhook/Polling CAS Idempotency](../integration-issues/byteplus-webhook-polling-race-condition-cas-idempotency.md) — Race condition handling
- [Hackathon Documentation](../../hackathon.md) — Scale targets and joint test results
- [Stress Test README](../../../scripts/stress-test/README.md) — Test commands and scenarios
