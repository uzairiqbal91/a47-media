import http from 'k6/http'
import { check, sleep, fail } from 'k6'
import { SharedArray } from 'k6/data'
import { Rate, Trend } from 'k6/metrics'
import { login, getAuthHeaders, getTestUser } from '../helpers/auth.js'
import { enforceNonProduction, logTestBanner } from '../helpers/safety.js'

/**
 * Video Generation Pipeline — Core stress test
 *
 * Scenarios (select via --env SCENARIO=smoke|ramp|multi|real):
 *   smoke  — 1 VU, 10 iterations (quick validation)
 *   ramp   — 0→50 VUs, 3m sustain (load test)
 *   multi  — 50 VUs, each a different user (RLS + credit isolation)
 *   real   — 5 VUs, max 20 total iterations (Tier 3 — REAL BytePlus, costs money)
 *   byteplus60 — 60 videos, 1 account, 720p 10s (joint BytePlus stress test, concurrency limit 50)
 */

const BASE_URL = __ENV.BASE_URL
const SCENARIO = __ENV.SCENARIO || 'smoke'

// Metrics
const submitDuration = new Trend('video_submit_duration', true)
const pollDuration = new Trend('video_poll_duration', true)
const errorRate = new Rate('video_errors')

// Load test users for multi-user scenario
const testUsers = new SharedArray('test-users', function () {
  try {
    return JSON.parse(open('../test-users.json'))
  } catch {
    return []
  }
})

// Scenario configurations
const scenarios = {
  smoke: {
    executor: 'per-vu-iterations',
    vus: 1,
    iterations: 10,
    maxDuration: '5m',
  },
  ramp: {
    executor: 'ramping-vus',
    startVUs: 0,
    stages: [
      { duration: '1m', target: 50 },   // ramp up
      { duration: '3m', target: 50 },   // sustain
      { duration: '1m', target: 0 },    // ramp down
    ],
    gracefulRampDown: '30s',
  },
  multi: {
    executor: 'per-vu-iterations',
    vus: 50,
    iterations: 5,
    maxDuration: '10m',
  },
  real: {
    // Tier 3 — REAL BytePlus API. Hard cap at 20 total iterations.
    executor: 'per-vu-iterations',
    vus: 5,
    iterations: 4, // 5 VUs × 4 = 20 max videos
    maxDuration: '15m',
  },
  byteplus50: {
    // BytePlus stress test — 50 videos, 1 API account, 720p 10s
    // Exactly matches BytePlus concurrency limit: 50 per account. No queuing.
    executor: 'per-vu-iterations',
    vus: 50,
    iterations: 1,
    maxDuration: '20m',
  },
  byteplus200: {
    // BytePlus stress test — 200 videos, 200 VUs × 1 iteration each
    // Tests 200 concurrent slots (BytePlus increased limit)
    executor: 'ramping-vus',
    startVUs: 0,
    stages: [
      { duration: '90s', target: 200 },    // ramp to 200 over 90s (~2.2/sec)
      { duration: '88m', target: 200 },     // hold until all iterations complete
    ],
    gracefulRampDown: '0s',
  },
  byteplus600: {
    // BytePlus stress test — 600 videos, 600 VUs × 1 iteration each
    // Ramps up VUs gradually to avoid overwhelming Supabase Auth.
    // ~2.5 VUs/sec over 4min, matching the login stagger rate (3/sec).
    executor: 'ramping-vus',
    startVUs: 0,
    stages: [
      { duration: '4m', target: 600 },    // ramp to 600 over 4min (~2.5/sec)
      { duration: '86m', target: 600 },    // hold until all iterations complete
    ],
    gracefulRampDown: '0s',
  },
  byteplus300: {
    // BytePlus stress test — 300 videos, 1 API account, 720p 10s
    // 50 concurrent limit means ~6 waves of 50. Queue handles overflow.
    // 50 VUs × 6 iterations = 300 videos total.
    executor: 'per-vu-iterations',
    vus: 50,
    iterations: 6,
    maxDuration: '45m',
  },
  byteplus60: {
    // Joint BytePlus stress test — 60 videos, 1 API account, 720p 10s
    // BytePlus concurrency limit: 50 per account. Our queue buffers overflow.
    // Uses 60 VUs (1 video each) across 10 test users to fire all 60 simultaneously.
    // Per-user concurrent limit must be bumped: MAX_USER_CONCURRENT_JOBS=10
    executor: 'per-vu-iterations',
    vus: parseInt(__ENV.VUS || '60'),  // Override with --env VUS=6 for dry run
    iterations: 1,      // 1 video each
    maxDuration: '20m',
  },
  mockparallel: {
    // Test 1: Parallel download verification — USE_MOCK_PROVIDER=true required
    // 10 VUs × 1 video each, mock succeeds after MOCK_DELAY_SEC (default 5s)
    // All 10 should discover "succeeded" at roughly the same poll cycle → parallel downloads
    // Watch Vercel logs for 10 concurrent [MOCK] pollSeedanceJob → succeeded + downloads
    executor: 'per-vu-iterations',
    vus: parseInt(__ENV.VUS || '10'),
    iterations: 1,
    maxDuration: '5m',
  },
  mockqueue: {
    // Test 2: Queue drain speed — USE_MOCK_PROVIDER=true + MAX_GLOBAL_CONCURRENT_JOBS=10
    // 30 VUs × 1 video. First 10 go fast path, next 20 queue as pending.
    // Measures how fast drainPendingJobs submits queued jobs as mock jobs complete.
    executor: 'per-vu-iterations',
    vus: parseInt(__ENV.VUS || '30'),
    iterations: 1,
    maxDuration: '10m',
  },
}

export const options = {
  setupTimeout: '600s',  // Pre-auth 600 users at 10/sec = ~60s + network latency buffer
  scenarios: {
    default: scenarios[SCENARIO] || scenarios.smoke,
  },
  thresholds: {
    video_submit_duration: ['p(95)<3000'],  // POST < 3s
    video_poll_duration: ['p(95)<500'],     // GET < 500ms
    video_errors: ['rate<0.05'],            // < 5% error rate
  },
}

// Per-VU auth token
let token = null
let authHeaders = null
let vuDone = false  // prevent re-execution in ramping-vus

export function setup() {
  enforceNonProduction()

  if (SCENARIO === 'byteplus200') {
    logTestBanner('Video Generation — BytePlus 200 Video Test', 'Tier 3')
    console.log('⚠️  200 REAL BytePlus videos — 720p, 10 seconds, 200 concurrent slots')
    console.log('⚠️  200 VUs × 1 iteration. Tests full 200 concurrent capacity.')
  } else if (SCENARIO === 'byteplus600') {
    logTestBanner('Video Generation — BytePlus 600 Video Test', 'Tier 3')
    console.log('⚠️  600 REAL BytePlus videos — 720p, 10 seconds, 200 concurrent slots')
    console.log('⚠️  600 VUs × 1 iteration. Simulates 600 real users. Queue buffers beyond 200.')
  } else if (SCENARIO === 'byteplus300') {
    logTestBanner('Video Generation — BytePlus 300 Video Test', 'Tier 3')
    console.log('⚠️  300 REAL BytePlus videos — 720p, 10 seconds, 50 concurrent')
    console.log('⚠️  50 VUs × 6 iterations. Queue buffers overflow beyond 50 concurrent.')
  } else if (SCENARIO === 'byteplus50') {
    logTestBanner('Video Generation — BytePlus 50 Concurrent Test', 'Tier 3')
    console.log('⚠️  50 REAL BytePlus videos — 720p, 10 seconds, 1 account')
    console.log('⚠️  Exactly 50 = BytePlus concurrency limit. No queuing.')
  } else if (SCENARIO === 'byteplus60') {
    logTestBanner('Video Generation — BytePlus Joint Test (60 videos)', 'Tier 3')
    console.log('⚠️  60 REAL BytePlus videos — 720p, 10 seconds, 1 account')
    console.log('⚠️  BytePlus concurrency limit: 50. Our queue buffers the extra 10.')
  } else if (SCENARIO === 'real') {
    logTestBanner('Video Generation — REAL BytePlus (Tier 3)', 'Tier 3')
    console.log('⚠️  This scenario uses REAL BytePlus API and costs ~$0.70/video')
    console.log(`⚠️  Max ${scenarios.real.vus * scenarios.real.iterations} videos will be generated`)
  } else {
    logTestBanner(`Video Generation — ${SCENARIO}`, 'Tier 1-2')
    console.log('Using mock provider (USE_MOCK_PROVIDER=true required on target deploy)')
  }

  // For smoke/ramp, login with first test user
  if (SCENARIO === 'smoke' || SCENARIO === 'ramp') {
    const user = getTestUser(testUsers, 0)
    const t = login(user.email, user.password)
    return { tokens: {}, token: t, userId: user.userId }
  }

  // Pre-authenticate all users in setup() to avoid overwhelming Supabase Auth
  // during the VU ramp. Batch login: 5 per second with jitter.
  const MULTI_USER_SCENARIOS = ['multi', 'real', 'byteplus50', 'byteplus200', 'byteplus300', 'byteplus600', 'byteplus60', 'mockparallel', 'mockqueue']
  if (MULTI_USER_SCENARIOS.includes(SCENARIO)) {
    const tokens = {}
    const scenario = scenarios[SCENARIO]
    // Determine how many users to pre-auth
    const numVUs = scenario.vus || (scenario.stages ? Math.max(...scenario.stages.map(s => s.target)) : 0)
    console.log(`[setup] Pre-authenticating ${numVUs} users (5/sec batch)...`)

    for (let i = 0; i < numVUs; i++) {
      const user = getTestUser(testUsers, i)
      try {
        tokens[i] = login(user.email, user.password)
        // Log progress every 50
        if ((i + 1) % 50 === 0) {
          console.log(`[setup] Authenticated ${i + 1}/${numVUs} users`)
        }
      } catch (e) {
        console.error(`[setup] Failed to auth user ${i}: ${e}`)
      }
      // Throttle: 10 logins/sec = 100ms between each
      if (i < numVUs - 1) {
        sleep(0.1)
      }
    }

    console.log(`[setup] Pre-auth complete: ${Object.keys(tokens).length}/${numVUs} tokens`)
    return { tokens }
  }

  return { tokens: {} }
}

export default function (data) {
  // ramping-vus calls default repeatedly — only run once per VU
  if (vuDone) {
    sleep(30)  // idle until test ends
    return
  }

  // Use pre-authenticated tokens from setup()
  if (!token) {
    const vuToken = data.tokens[__VU - 1]
    if (vuToken) {
      token = vuToken
    } else if (data.token) {
      token = data.token
    } else {
      // Fallback: login inline (shouldn't happen with pre-auth)
      const user = getTestUser(testUsers, __VU - 1)
      console.warn(`[VU${__VU}] No pre-auth token, logging in inline`)
      token = login(user.email, user.password)
    }
    authHeaders = getAuthHeaders(token)
  }

  // 1. Submit video generation (with retry on timeout)
  let submitRes
  const submitMaxRetries = 3
  for (let attempt = 0; attempt < submitMaxRetries; attempt++) {
    submitRes = http.post(
      `${BASE_URL}/api/ai-videos`,
      JSON.stringify({
        prompt: `Stress test video ${__VU}-${__ITER}: a cat walking in a garden`,
        model: 'seedance-1-5',
        options: {
          ratio: '16:9',
          duration: SCENARIO === 'byteplus50' || SCENARIO === 'byteplus200' || SCENARIO === 'byteplus300' || SCENARIO === 'byteplus600' || SCENARIO === 'byteplus60' ? 10 : 5,
          resolution: '720p',
          generateAudio: false,
          quantity: 1,
        },
      }),
      { headers: authHeaders, tags: { name: 'video_submit' } }
    )

    if (submitRes.status === 202) break

    // Retry on timeout (status 0) or 5xx
    if ((submitRes.status === 0 || submitRes.status >= 500) && attempt < submitMaxRetries - 1) {
      const backoff = (attempt + 1) * 3 + Math.random() * 3
      console.warn(`[VU${__VU}] Submit attempt ${attempt + 1} failed (status ${submitRes.status}), retrying in ${backoff.toFixed(1)}s`)
      sleep(backoff)
      continue
    }
    break
  }

  submitDuration.add(submitRes.timings.duration)

  const submitOk = check(submitRes, {
    'submit returns 202': (r) => r.status === 202,
    'submit returns ids': (r) => {
      try { return JSON.parse(r.body).ids.length > 0 } catch { return false }
    },
  })

  if (!submitOk) {
    errorRate.add(1)
    console.error(`[VU${__VU}] Submit failed: ${submitRes.status} ${submitRes.body}`)
    vuDone = true
    sleep(2)
    return
  }

  errorRate.add(0)
  const { ids } = JSON.parse(submitRes.body)
  const videoId = ids[0]

  // 2. Poll individual video endpoint (triggers server-side pollSeedanceJob and DB update)
  const isRealApi = SCENARIO === 'real' || SCENARIO === 'byteplus50' || SCENARIO === 'byteplus200' || SCENARIO === 'byteplus300' || SCENARIO === 'byteplus600' || SCENARIO === 'byteplus60'
  const maxPollTime = isRealApi ? 600 : 60    // 10 min for real API
  const pollInterval = isRealApi ? 15 : 3     // 15s poll for real API
  const startTime = Date.now()
  let reachedTerminalState = false

  while (Date.now() - startTime < maxPollTime * 1000) {
    sleep(pollInterval)

    const pollRes = http.get(
      `${BASE_URL}/api/ai-videos/${videoId}`,
      { headers: authHeaders, tags: { name: 'video_poll' } }
    )

    pollDuration.add(pollRes.timings.duration)

    if (pollRes.status !== 200) {
      console.error(`[VU${__VU}] Poll failed: ${pollRes.status}`)
      continue
    }

    try {
      const video = JSON.parse(pollRes.body)

      if (video.status === 'completed') {
        console.log(`[VU${__VU}] Video ${videoId} completed in ${((Date.now() - startTime) / 1000).toFixed(1)}s`)
        reachedTerminalState = true
        break
      }
      if (video.status === 'failed') {
        console.warn(`[VU${__VU}] Video ${videoId} failed: ${video.error_message}`)
        errorRate.add(1)
        reachedTerminalState = true
        break
      }
    } catch { /* parse error, retry */ }
  }

  if (!reachedTerminalState) {
    errorRate.add(1)
    console.error(`[VU${__VU}] Video ${videoId} poll timeout after ${maxPollTime}s — still not in terminal state`)
  }

  // Mark VU as done (prevents re-execution in ramping-vus)
  vuDone = true

  // Brief pause between iterations
  sleep(1 + Math.random() * 2)
}
