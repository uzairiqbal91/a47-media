import http from 'k6/http'
import { check, sleep, fail } from 'k6'
import { SharedArray } from 'k6/data'
import { Rate, Counter } from 'k6/metrics'
import { login, getAuthHeaders, getTestUser } from '../helpers/auth.js'
import { enforceNonProduction, logTestBanner } from '../helpers/safety.js'

/**
 * Credit Atomicity — Concurrent Submission Race Test
 *
 * Tests that credit deduction is atomic under concurrent load.
 *
 * Setup: Each test user has a known credit balance (e.g. 240 credits).
 * We submit videos concurrently from the SAME user to test for:
 *   - Double-deduction (charged twice for one video)
 *   - Over-spend (more credits deducted than available)
 *   - Under-deduction (videos created without credit charge)
 *
 * Strategy:
 *   - 5 VUs all authenticate as the SAME user
 *   - Each VU submits 1 video simultaneously
 *   - User has MAX_USER_CONCURRENT_JOBS=2, so 3 should get 429
 *   - After all settle, verify: credits deducted == videos accepted × cost
 *
 * Run: k6 run scenarios/credit-atomicity.js \
 *   --env BASE_URL=... --env SUPABASE_URL=... --env SUPABASE_ANON_KEY=...
 *
 * Post-test: Run verify-credits.js to check billing accuracy
 */

const BASE_URL = __ENV.BASE_URL
const CONCURRENT_SUBMITS = parseInt(__ENV.CONCURRENT_SUBMITS || '5')

// Metrics
const acceptedVideos = new Counter('credit_accepted_videos')
const rejectedConcurrency = new Counter('credit_rejected_concurrency')
const rejectedCredits = new Counter('credit_rejected_insufficient')
const submitErrors = new Rate('credit_submit_errors')

const testUsers = new SharedArray('test-users', function () {
  try { return JSON.parse(open('../test-users.json')) } catch { return [] }
})

export const options = {
  scenarios: {
    race: {
      // All VUs start at the same time, each submits 1 video
      executor: 'per-vu-iterations',
      vus: CONCURRENT_SUBMITS,
      iterations: 1,
      maxDuration: '2m',
    },
  },
  thresholds: {
    credit_submit_errors: ['rate<0.01'],  // No unexpected errors
  },
}

export function setup() {
  enforceNonProduction()
  logTestBanner(`Credit Atomicity — ${CONCURRENT_SUBMITS} concurrent submits, same user`, 'Tier 2')

  if (testUsers.length === 0) {
    fail('No test users — run seed-test-users.ts first')
  }

  // All VUs use the SAME user (user 0) to test concurrent credit deduction
  const user = testUsers[0]
  console.log(`Target user: ${user.email}`)
  console.log(`All ${CONCURRENT_SUBMITS} VUs will submit as this user simultaneously`)
  console.log(`Expected: 2 accepted (concurrency limit), ${CONCURRENT_SUBMITS - 2} rejected with 429`)

  // Login once in setup, share token
  const authData = login(user.email, user.password)
  return { authData, userId: user.userId, email: user.email }
}

export default function (data) {
  const authHeaders = getAuthHeaders(data.authData)

  // Small random jitter (0-200ms) to make the race realistic
  sleep(Math.random() * 0.2)

  // Submit video
  const submitRes = http.post(
    `${BASE_URL}/api/ai-videos`,
    JSON.stringify({
      prompt: `Credit atomicity test VU${__VU}: a bird flying over ocean`,
      model: 'seedance-1-5',
      options: {
        ratio: '16:9',
        duration: 5,
        resolution: '720p',
        generateAudio: false,
        quantity: 1,
      },
    }),
    { headers: authHeaders, tags: { name: 'credit_submit' } }
  )

  if (submitRes.status === 202) {
    // Accepted — video created, credits deducted
    acceptedVideos.add(1)
    submitErrors.add(0)
    const { ids } = JSON.parse(submitRes.body)
    console.log(`[VU${__VU}] ACCEPTED — video ${ids[0]}`)
  } else if (submitRes.status === 429) {
    // Rejected — concurrency or rate limit
    rejectedConcurrency.add(1)
    submitErrors.add(0)
    console.log(`[VU${__VU}] REJECTED (429) — concurrency/rate limit`)
  } else if (submitRes.status === 402) {
    // Insufficient credits
    rejectedCredits.add(1)
    submitErrors.add(0)
    console.log(`[VU${__VU}] REJECTED (402) — insufficient credits`)
  } else {
    // Unexpected error
    submitErrors.add(1)
    console.error(`[VU${__VU}] UNEXPECTED: ${submitRes.status} ${submitRes.body.substring(0, 200)}`)
  }
}

export function teardown(data) {
  console.log('\n' + '='.repeat(60))
  console.log('  CREDIT ATOMICITY — POST-TEST VERIFICATION')
  console.log('='.repeat(60))
  console.log(`  User: ${data.email}`)
  console.log(`  Run verify-credits.js to check:`)
  console.log(`    - Credits deducted == accepted videos × cost`)
  console.log(`    - No double-deductions`)
  console.log(`    - No over-spend`)
  console.log('='.repeat(60))
}
