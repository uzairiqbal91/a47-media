import http from 'k6/http'
import { check, sleep } from 'k6'
import { SharedArray } from 'k6/data'
import { Rate, Trend } from 'k6/metrics'
import { login, getAuthHeaders, getTestUser } from '../helpers/auth.js'
import { enforceNonProduction, logTestBanner } from '../helpers/safety.js'

/**
 * Image Generation Pipeline — Seedream 5.0 Lite stress test
 *
 * Scenarios (select via --env SCENARIO=smoke|batch|mock300|real10|real300):
 *   smoke   — 1 VU, 5 iterations (basic flow validation)
 *   batch   — 10 VUs, 4 iterations each (batch generation + parallel)
 *   mock300 — 30 VUs, 10 iterations each (full mock stress test)
 *   real10  — 5 VUs, 2 iterations each (real Seedream warm-up)
 *   real300 — 30 VUs, 10 iterations each (real Seedream full stress)
 */

const BASE_URL = __ENV.BASE_URL
const SCENARIO = __ENV.SCENARIO || 'smoke'

// Metrics
const submitDuration = new Trend('image_submit_duration', true)
const errorRate = new Rate('image_errors')

// Load test users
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
    iterations: 5,
    maxDuration: '3m',
  },
  batch: {
    executor: 'per-vu-iterations',
    vus: 10,
    iterations: 4,
    maxDuration: '5m',
  },
  mock100: {
    executor: 'per-vu-iterations',
    vus: 20,
    iterations: 5,
    maxDuration: '10m',
  },
  mock300: {
    executor: 'per-vu-iterations',
    vus: 30,
    iterations: 10,
    maxDuration: '15m',
  },
  real10: {
    executor: 'per-vu-iterations',
    vus: 5,
    iterations: 2,
    maxDuration: '5m',
  },
  real300: {
    executor: 'per-vu-iterations',
    vus: 30,
    iterations: 10,
    maxDuration: '20m',
  },
}

export const options = {
  scenarios: {
    default: scenarios[SCENARIO] || scenarios.smoke,
  },
  thresholds: {
    image_submit_duration: ['p(95)<15000'], // p95 < 15s (Seedream ~5-10s + download/upload)
    image_errors: ['rate<0.05'],            // < 5% error rate
  },
}

// Per-VU auth
let token = null
let authHeaders = null

export function setup() {
  enforceNonProduction()

  const isReal = SCENARIO === 'real10' || SCENARIO === 'real300'
  if (isReal) {
    logTestBanner(`Image Generation — REAL Seedream (${SCENARIO})`, 'Tier 2')
    console.log(`  Using REAL Seedream 5.0 Lite API`)
    const sc = scenarios[SCENARIO]
    console.log(`  Max images: ${sc.vus * sc.iterations}`)
  } else {
    logTestBanner(`Image Generation — ${SCENARIO}`, 'Tier 1')
    console.log('  Using mock provider (USE_MOCK_PROVIDER=true required)')
  }

  // For smoke, login with first test user in setup
  if (SCENARIO === 'smoke') {
    const user = getTestUser(testUsers, 0)
    const t = login(user.email, user.password)
    return { token: t, userId: user.userId }
  }

  return {}
}

export default function (data) {
  // Per-VU auth — stagger logins (5/sec) to avoid Supabase rate limits
  if (!token) {
    if (SCENARIO === 'smoke') {
      token = data.token
    } else {
      sleep(Math.floor((__VU - 1) / 5))
      const user = getTestUser(testUsers, __VU - 1)
      token = login(user.email, user.password)
    }
    authHeaders = getAuthHeaders(token)
  }

  // POST /api/ai-images — synchronous: returns completed images in response
  const submitRes = http.post(
    `${BASE_URL}/api/ai-images`,
    JSON.stringify({
      prompt: `Stress test image ${__VU}-${__ITER}: a beautiful mountain landscape at sunset`,
      size: '1024x1024',
      count: 1,
    }),
    {
      headers: authHeaders,
      tags: { name: 'image_submit' },
      timeout: '60s',
    }
  )

  submitDuration.add(submitRes.timings.duration)

  const ok = check(submitRes, {
    'returns 200': (r) => r.status === 200,
    'has images array': (r) => {
      try { return JSON.parse(r.body).images.length > 0 } catch { return false }
    },
    'first image completed': (r) => {
      try { return JSON.parse(r.body).images[0].status === 'completed' } catch { return false }
    },
  })

  if (!ok) {
    errorRate.add(1)
    console.error(`[VU${__VU}] Submit failed: ${submitRes.status} ${submitRes.body?.substring(0, 200)}`)
  } else {
    errorRate.add(0)
    const elapsed = (submitRes.timings.duration / 1000).toFixed(1)
    console.log(`[VU${__VU}] Image ${__ITER + 1} completed in ${elapsed}s`)
  }

  // Brief pause between iterations
  sleep(1 + Math.random() * 2)
}
