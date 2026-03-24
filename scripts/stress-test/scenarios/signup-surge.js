import http from 'k6/http'
import { check, sleep } from 'k6'
import { Rate, Trend, Counter } from 'k6/metrics'
import { enforceNonProduction, logTestBanner } from '../helpers/safety.js'

/**
 * Signup Surge — Hackathon Onboarding Stress Test
 *
 * Simulates 100 users signing up within 60 seconds (hackathon start scenario).
 * Tests Supabase Auth throughput, GoTrue rate limits, and credit row initialization.
 *
 * Run: k6 run scenarios/signup-surge.js \
 *   --env BASE_URL=... --env SUPABASE_URL=... --env SUPABASE_ANON_KEY=...
 *
 * Optional:
 *   --env TARGET_VUS=100     (default 100)
 *   --env RAMP_DURATION=60s  (default 60s — how fast to reach TARGET_VUS)
 *   --env SUSTAIN_DURATION=2m (default 2m)
 */

const SUPABASE_URL = __ENV.SUPABASE_URL
const SUPABASE_ANON_KEY = __ENV.SUPABASE_ANON_KEY
const TARGET_VUS = parseInt(__ENV.TARGET_VUS || '100')
const RAMP_DURATION = __ENV.RAMP_DURATION || '60s'
const SUSTAIN_DURATION = __ENV.SUSTAIN_DURATION || '2m'

// Metrics
const signupDuration = new Trend('surge_signup_duration', true)
const signupErrors = new Rate('surge_signup_errors')
const loginErrors = new Rate('surge_login_errors')
const creditCheckErrors = new Rate('surge_credit_check_errors')
const accountsCreated = new Counter('surge_accounts_created')
const rateLimited = new Counter('surge_rate_limited')

export const options = {
  scenarios: {
    surge: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: RAMP_DURATION, target: TARGET_VUS },
        { duration: SUSTAIN_DURATION, target: TARGET_VUS },
        { duration: '30s', target: 0 },
      ],
      gracefulRampDown: '30s',
    },
  },
  thresholds: {
    surge_signup_duration: ['p(95)<5000'],  // < 5s
    surge_signup_errors: ['rate<0.30'],     // < 30% (expect some rate limiting)
  },
}

export function setup() {
  enforceNonProduction()
  logTestBanner(`Signup Surge — ${TARGET_VUS} users in ${RAMP_DURATION}`, 'Tier 2')
  console.log(`Ramp: 0 → ${TARGET_VUS} VUs in ${RAMP_DURATION}, sustain ${SUSTAIN_DURATION}`)
}

export default function () {
  const ts = Date.now()
  const email = `stress-surge-${ts}-${__VU}-${__ITER}@a47-test.local`
  const password = 'StressTest2026!'

  // 1. Sign up via Supabase Auth
  const signupRes = http.post(
    `${SUPABASE_URL}/auth/v1/signup`,
    JSON.stringify({ email, password }),
    {
      headers: {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_ANON_KEY,
      },
      tags: { name: 'surge_signup' },
    }
  )

  signupDuration.add(signupRes.timings.duration)

  if (signupRes.status === 429) {
    rateLimited.add(1)
    signupErrors.add(1)
    console.warn(`[VU${__VU}] Rate limited on signup (429)`)
    sleep(2 + Math.random() * 3) // back off
    return
  }

  const signupOk = check(signupRes, {
    'signup returns 200': (r) => r.status === 200,
    'signup returns user id': (r) => {
      try { return !!JSON.parse(r.body).id } catch { return false }
    },
  })

  if (!signupOk) {
    signupErrors.add(1)
    console.error(`[VU${__VU}] Signup failed: ${signupRes.status} ${signupRes.body.substring(0, 200)}`)
    sleep(1)
    return
  }

  signupErrors.add(0)
  accountsCreated.add(1)

  // 2. Login immediately
  const loginRes = http.post(
    `${SUPABASE_URL}/auth/v1/token?grant_type=password`,
    JSON.stringify({ email, password }),
    {
      headers: {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_ANON_KEY,
      },
      tags: { name: 'surge_login' },
    }
  )

  const loginOk = check(loginRes, {
    'post-signup login succeeds': (r) => r.status === 200,
  })

  if (!loginOk) {
    loginErrors.add(1)
    if (loginRes.status === 429) {
      rateLimited.add(1)
      console.warn(`[VU${__VU}] Rate limited on login (429)`)
    } else {
      console.warn(`[VU${__VU}] Login failed: ${loginRes.status}`)
    }
    sleep(1)
    return
  }

  loginErrors.add(0)

  // 3. Hit the dashboard API to trigger credit initialization (lazy-init pattern)
  const token = JSON.parse(loginRes.body).access_token
  const dashRes = http.get(
    `${__ENV.BASE_URL}/api/ai-videos`,
    {
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
        'apikey': SUPABASE_ANON_KEY,
      },
      tags: { name: 'surge_credit_check' },
    }
  )

  const creditOk = check(dashRes, {
    'dashboard responds 200': (r) => r.status === 200,
  })

  if (!creditOk) {
    creditCheckErrors.add(1)
    console.warn(`[VU${__VU}] Credit check failed: ${dashRes.status}`)
  } else {
    creditCheckErrors.add(0)
  }

  sleep(0.5 + Math.random())
}
