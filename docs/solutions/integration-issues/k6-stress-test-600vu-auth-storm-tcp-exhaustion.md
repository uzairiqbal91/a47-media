---
title: "k6 Stress Test 600 VU Auth Storm and TCP Exhaustion"
category: integration-issues
tags: [k6, stress-testing, supabase-auth, rate-limiting, tcp-sockets, vercel, byteplus]
module: AI Video Generation
symptom: "600 VU stress test fails: Supabase 429s, setupTimeout too short, rotated API key 401s, TCP dial: i/o timeout"
root_cause: "Four compounding issues when running 600 VUs from single machine: auth rate limits, k6 setup timeout, stale API key, TCP socket exhaustion"
date: 2026-03-25
status: resolved
severity: medium
pr: null
---

# k6 Stress Test 600 VU Auth Storm and TCP Exhaustion

## Problem

Running k6 stress tests with 600 virtual users (VUs) against a Vercel-hosted Next.js API from a single MacBook hit four compounding issues across test iterations:

1. **Supabase Auth storm**: 600 VUs logging in simultaneously → 429 rate limits and `dial: i/o timeout` (status 0)
2. **k6 setupTimeout too short**: Pre-authenticating 600 users at 5-10/sec exceeds k6 default 60s timeout
3. **Supabase anon key rotated**: Old key returned `401 Invalid API key` for all auth attempts
4. **Local TCP exhaustion**: MacBook ran out of TCP sockets at ~420 VUs → `dial: i/o timeout` (status 0) on submit POST

**Observable symptoms:**
- Run #2b: 121/600 VUs failed to log in (auth storm)
- Run #2d attempt 1: setup() timed out at 60s during pre-auth
- Run #2d attempt 2: All logins returned 401 (stale key)
- Run #2d final: 179/600 VUs couldn't POST to API (TCP exhaustion)

## Investigation

1. **Auth storm** — First noticed in Run #2b when 60s ramp spawned VUs faster than Supabase could handle. Changed ramp to 4 minutes, still failed. User added pre-auth in setup() to separate auth from VU execution.
2. **setupTimeout** — Pre-auth of 600 users at 5/sec = 120s minimum, but k6 default setupTimeout is 60s. Increased to 300s (still failed at 500/600 users due to network latency), then to 600s.
3. **API key** — After multiple failed runs, noticed 401 errors instead of 429s. Checked `.env.local` and found the anon key had been rotated — old key ending `SfpM`, new key ending `02k`.
4. **TCP exhaustion** — Even with pre-auth working, VUs 420+ got `status 0` on submit POST. Each VU opens multiple connections (submit + poll), exhausting MacBook's TCP socket pool.

## Solution

### 1. Pre-authenticate All Users in setup()

Rather than having 600 VUs each log in concurrently, all tokens are fetched sequentially in `setup()` before any VU begins work:

```javascript
// scripts/stress-test/scenarios/video-generation.js
const MULTI_USER_SCENARIOS = ['multi', 'real', 'byteplus50', 'byteplus200',
  'byteplus300', 'byteplus600', 'byteplus60', 'mockparallel', 'mockqueue']

if (MULTI_USER_SCENARIOS.includes(SCENARIO)) {
  const tokens = {}
  const numVUs = scenario.vus || (scenario.stages
    ? Math.max(...scenario.stages.map(s => s.target)) : 0)

  for (let i = 0; i < numVUs; i++) {
    const user = getTestUser(testUsers, i)
    try {
      tokens[i] = login(user.email, user.password)
    } catch (e) {
      console.error(`[setup] Failed to auth user ${i}: ${e}`)
    }
    // Throttle: 10 logins/sec = 100ms between each
    if (i < numVUs - 1) sleep(0.1)
  }
  return { tokens }
}
```

VUs retrieve their pre-fetched token without any auth calls:

```javascript
// In default function
const vuToken = data.tokens[__VU - 1]
if (vuToken) {
  token = vuToken
} else {
  // Fallback: login inline (shouldn't happen with pre-auth)
  token = login(user.email, user.password)
}
```

### 2. Extended setupTimeout to 600s

```javascript
export const options = {
  setupTimeout: '600s',  // Pre-auth 600 users at 10/sec = ~60s + network latency buffer
  // ...
}
```

### 3. Updated Supabase Anon Key

Read correct key from `.env.local` and pass via environment variable to k6:

```bash
SUPABASE_ANON_KEY=eyJ...02k k6 run -e SCENARIO=byteplus600 ./scenarios/video-generation.js
```

### 4. TCP Exhaustion — Accepted as Local Limitation

Submit retry logic (3 attempts with exponential backoff) helps some VUs recover:

```javascript
const submitMaxRetries = 3
for (let attempt = 0; attempt < submitMaxRetries; attempt++) {
  submitRes = http.post(`${BASE_URL}/api/ai-videos`, payload, { headers: authHeaders })
  if (submitRes.status === 202) break
  if ((submitRes.status === 0 || submitRes.status >= 500) && attempt < submitMaxRetries - 1) {
    const backoff = (attempt + 1) * 3 + Math.random() * 3
    sleep(backoff)
    continue
  }
  break
}
```

**This is a local machine limitation, not a server issue.** On hackathon day, 600 users connect from 600 different machines — each with its own TCP pool.

## Results After Fixes

**Run #2d (final):**
- 600/600 users pre-authenticated successfully (287s, 3 rate-limit retries auto-recovered)
- 421/600 videos submitted (179 blocked by TCP exhaustion)
- 419/421 completed (99.5%), 1 failed (0.2%)
- 100% webhook completion rate
- Generation P50: 141.7s, P95: 214.0s
- Queue wait P50: 0.7s

## Prevention Strategies

### Pre-Flight Checklist for 600+ VU Stress Tests

- [ ] Verify Supabase anon key matches `.env.local` (keys rotate!)
- [ ] Set `setupTimeout` to at least `(VU_COUNT / 10 * 1.5 + 120)` seconds
- [ ] Use pre-auth in setup() — never let VUs authenticate individually during load
- [ ] Set auth throttle rate below Supabase limits (10/sec is safe for 600/5min token refresh limit)
- [ ] On macOS: `ulimit -n 32768` before running k6
- [ ] For 600+ VUs from single machine: expect ~30% TCP failures, or use cloud VM
- [ ] Run smoke test first (1 VU, 1 iteration) to verify auth + API + key

### Best Practices

1. **Separate auth from load**: Pre-auth eliminates the most common failure mode
2. **Always check API keys before large runs**: A single 401 wastes the entire setup phase
3. **Budget setup time generously**: Better to wait 10 min than restart after 5 min timeout
4. **Accept single-machine limits**: TCP exhaustion is a hardware constraint, not a bug

## Related Documentation

- [BytePlus per-account concurrency fix](../logic-errors/byteplus-per-account-concurrency-hardcoded-limit-silently-caps-jobs.md)
- [BytePlus queue system](../integration-issues/byteplus-queue-buffer-concurrent-limit-management.md)
- [Multi-account key rotation](../integration-issues/byteplus-key-rotation-multi-account-scaling.md)
- [Per-user rate limiting](../security-issues/ai-video-api-concurrency-rate-limiting.md)
- [BytePlus stress tests: acceptance queue and the attempt clock](../performance-issues/byteplus-stress-test-gpu-scheduling-bottleneck.md)
- [Supabase listUsers pagination limit](../integration-issues/supabase-listusers-pagination-and-in-query-url-length-limit.md)
- [CDN immediate serve](../performance-issues/ai-video-immediate-cdn-serve-background-reupload.md)

## Key Files

- `scripts/stress-test/scenarios/video-generation.js` — Main stress test scenario with pre-auth and retry logic
- `scripts/stress-test/helpers/auth.js` — Supabase auth helper with 10-retry exponential backoff
- `scripts/stress-test/helpers/safety.js` — Production domain safety guard
- `scripts/stress-test/STRESS-TEST-RUN-2-RESULTS.md` — Full results for Runs #2b, #2c, #2d
