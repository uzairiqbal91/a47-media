import http from 'k6/http'
import { check, sleep } from 'k6'
import { Rate, Trend, Counter } from 'k6/metrics'
import { enforceNonProduction, logTestBanner } from '../helpers/safety.js'

/**
 * Mass Signup — Account Creation Surge
 *
 * Simulates 600 accounts created in ~30 minutes (hackathon onboarding).
 * Does NOT use mock provider — this tests real Supabase Auth.
 *
 * Each VU creates a unique account, verifies credit row initialization.
 * Accounts use pattern: stress-signup-{timestamp}-{vu}@a47-test.local
 *
 * Run: k6 run scenarios/mass-signup.js --env BASE_URL=... --env SUPABASE_URL=... --env SUPABASE_ANON_KEY=...
 */

const SUPABASE_URL = __ENV.SUPABASE_URL
const SUPABASE_ANON_KEY = __ENV.SUPABASE_ANON_KEY
const INVITE_CODE = __ENV.HACKATHON_INVITE_CODE || ''
const SIGNUP_DELAY_MS = parseInt(__ENV.SIGNUP_DELAY_MS || '500')

// Metrics
const signupDuration = new Trend('signup_duration', true)
const signupErrors = new Rate('signup_errors')
const accountsCreated = new Counter('accounts_created')

export const options = {
  scenarios: {
    signup_surge: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '2m', target: 100 },  // ramp up
        { duration: '3m', target: 100 },  // sustain
        { duration: '1m', target: 0 },    // ramp down
      ],
      gracefulRampDown: '30s',
    },
  },
  thresholds: {
    signup_duration: ['p(95)<5000'],   // < 5s
    signup_errors: ['rate<0.02'],      // < 2% error rate
  },
}

export function setup() {
  enforceNonProduction()
  logTestBanner('Mass Signup — Account Creation Surge', 'Tier 2')
  console.log(`Signup delay: ${SIGNUP_DELAY_MS}ms between attempts`)
  if (INVITE_CODE) {
    console.log('Invite code configured — will test invite flow')
  } else {
    console.log('No invite code — testing direct signup')
  }
}

export default function () {
  // Generate unique email per VU + iteration
  const ts = Date.now()
  const email = `stress-signup-${ts}-${__VU}-${__ITER}@a47-test.local`
  const password = 'StressTest2026!'

  // Throttle signups to stay under Supabase GoTrue rate limits
  sleep(SIGNUP_DELAY_MS / 1000)

  // 1. Sign up via Supabase Auth API
  const signupRes = http.post(
    `${SUPABASE_URL}/auth/v1/signup`,
    JSON.stringify({
      email,
      password,
      data: {
        invite_code: INVITE_CODE || undefined,
      },
    }),
    {
      headers: {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_ANON_KEY,
      },
      tags: { name: 'signup' },
    }
  )

  signupDuration.add(signupRes.timings.duration)

  const signupOk = check(signupRes, {
    'signup returns 200': (r) => r.status === 200,
    'signup returns user id': (r) => {
      try { return !!JSON.parse(r.body).id } catch { return false }
    },
  })

  if (!signupOk) {
    signupErrors.add(1)
    console.error(`[VU${__VU}] Signup failed: ${signupRes.status} ${signupRes.body.substring(0, 200)}`)
    return
  }

  signupErrors.add(0)
  accountsCreated.add(1)

  // 2. Login immediately to get token (tests email-confirmed-on-create flow)
  const loginRes = http.post(
    `${SUPABASE_URL}/auth/v1/token?grant_type=password`,
    JSON.stringify({ email, password }),
    {
      headers: {
        'Content-Type': 'application/json',
        'apikey': SUPABASE_ANON_KEY,
      },
      tags: { name: 'post_signup_login' },
    }
  )

  check(loginRes, {
    'post-signup login succeeds': (r) => r.status === 200,
  })

  if (loginRes.status !== 200) {
    // Might fail if email confirmation is required — that's ok, just log
    console.warn(`[VU${__VU}] Post-signup login failed (may need email confirmation): ${loginRes.status}`)
    return
  }

  // 3. Verify credit row exists (if login succeeded)
  const token = JSON.parse(loginRes.body).access_token
  const creditsRes = http.get(
    `${__ENV.BASE_URL}/api/credits`,
    {
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
        'apikey': SUPABASE_ANON_KEY,
      },
      tags: { name: 'verify_credits' },
    }
  )

  check(creditsRes, {
    'credits endpoint responds': (r) => r.status === 200,
  })

  sleep(0.5 + Math.random())
}
