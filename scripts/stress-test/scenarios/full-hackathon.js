import http from 'k6/http'
import { check, sleep, fail } from 'k6'
import { SharedArray } from 'k6/data'
import { Rate, Trend, Counter } from 'k6/metrics'
import { login, getAuthHeaders, getTestUser } from '../helpers/auth.js'
import { enforceNonProduction, logTestBanner } from '../helpers/safety.js'

/**
 * Full Hackathon — Combined Realistic Load
 *
 * Simulates realistic hackathon peak: signups + video generation + dashboard browsing.
 * Uses mock provider only. This is the final integration test before March 28.
 *
 * VU distribution:
 *   - VU 1-10:  Sign up new accounts (simulates late arrivals)
 *   - VU 11-40: Generate videos (core workflow)
 *   - VU 41-50: Browse dashboard / poll for results
 *
 * Run: k6 run scenarios/full-hackathon.js --env BASE_URL=... --env SUPABASE_URL=... --env SUPABASE_ANON_KEY=...
 */

const BASE_URL = __ENV.BASE_URL
const SUPABASE_URL = __ENV.SUPABASE_URL
const SUPABASE_ANON_KEY = __ENV.SUPABASE_ANON_KEY

// Metrics
const overallErrors = new Rate('hackathon_errors')
const signupDuration = new Trend('hackathon_signup_duration', true)
const submitDuration = new Trend('hackathon_submit_duration', true)
const dashboardDuration = new Trend('hackathon_dashboard_duration', true)

const testUsers = new SharedArray('test-users', function () {
  try { return JSON.parse(open('../test-users.json')) } catch { return [] }
})

export const options = {
  scenarios: {
    combined: {
      executor: 'constant-vus',
      vus: 50,
      duration: '5m',
    },
  },
  thresholds: {
    hackathon_errors: ['rate<0.05'],             // < 5% overall
    hackathon_submit_duration: ['p(95)<3000'],   // POST < 3s
    hackathon_dashboard_duration: ['p(95)<1000'], // GET < 1s
    hackathon_signup_duration: ['p(95)<5000'],    // signup < 5s
  },
}

let token = null
let authHeaders = null

export function setup() {
  enforceNonProduction()
  logTestBanner('Full Hackathon — Combined Realistic Load', 'Tier 2 (Integration)')
  console.log('VU 1-10: signups, VU 11-40: video gen, VU 41-50: dashboard')
}

export default function () {
  if (__VU <= 10) {
    doSignup()
  } else if (__VU <= 40) {
    doVideoGeneration()
  } else {
    doDashboardBrowse()
  }
}

function doSignup() {
  const email = `stress-hackathon-${Date.now()}-${__VU}-${__ITER}@a47-test.local`
  const password = 'StressTest2026!'

  sleep(0.5) // throttle

  const res = http.post(
    `${SUPABASE_URL}/auth/v1/signup`,
    JSON.stringify({ email, password }),
    {
      headers: {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_ANON_KEY,
      },
      tags: { name: 'hackathon_signup' },
    }
  )

  signupDuration.add(res.timings.duration)
  const ok = check(res, { 'signup 200': (r) => r.status === 200 })
  overallErrors.add(ok ? 0 : 1)

  sleep(2 + Math.random() * 3) // simulate user filling out profile
}

function doVideoGeneration() {
  // Login with pre-seeded test user
  if (!token) {
    const user = getTestUser(testUsers, __VU - 11)
    token = login(user.email, user.password)
    authHeaders = getAuthHeaders(token)
  }

  const res = http.post(
    `${BASE_URL}/api/ai-videos`,
    JSON.stringify({
      prompt: `Hackathon stress test ${__VU}-${__ITER}: news anchor presenting`,
      model: 'seedance-1-5',
      options: {
        ratio: '16:9',
        duration: 5,
        resolution: '720p',
        generateAudio: false,
        quantity: 1,
      },
    }),
    { headers: authHeaders, tags: { name: 'hackathon_video_submit' } }
  )

  submitDuration.add(res.timings.duration)
  const ok = check(res, {
    'video submit 202 or 429': (r) => r.status === 202 || r.status === 429,
  })
  overallErrors.add(ok ? 0 : 1)

  if (res.status === 429) {
    console.log(`[VU${__VU}] Rate limited — waiting`)
    sleep(10)
    return
  }

  // Poll for completion (brief)
  sleep(5)
  const pollRes = http.get(`${BASE_URL}/api/ai-videos`, {
    headers: authHeaders,
    tags: { name: 'hackathon_video_poll' },
  })
  check(pollRes, { 'poll 200': (r) => r.status === 200 })

  sleep(3 + Math.random() * 5)
}

function doDashboardBrowse() {
  if (!token) {
    const user = getTestUser(testUsers, __VU - 41)
    token = login(user.email, user.password)
    authHeaders = getAuthHeaders(token)
  }

  const res = http.get(`${BASE_URL}/api/ai-videos`, {
    headers: authHeaders,
    tags: { name: 'hackathon_dashboard' },
  })

  dashboardDuration.add(res.timings.duration)
  const ok = check(res, { 'dashboard 200': (r) => r.status === 200 })
  overallErrors.add(ok ? 0 : 1)

  sleep(5) // simulate reading results
}
