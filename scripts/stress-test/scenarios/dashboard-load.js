import http from 'k6/http'
import { check, sleep } from 'k6'
import { SharedArray } from 'k6/data'
import { Rate, Trend } from 'k6/metrics'
import { login, getAuthHeaders, getTestUser } from '../helpers/auth.js'
import { enforceNonProduction, logTestBanner } from '../helpers/safety.js'

/**
 * Dashboard & Video List — Read Load Test
 *
 * Simulates 50 users repeatedly refreshing their dashboard (video list).
 * Tests: Supabase read throughput, RLS query performance, Vercel function concurrency.
 *
 * Run: k6 run scenarios/dashboard-load.js --env BASE_URL=... --env SUPABASE_URL=... --env SUPABASE_ANON_KEY=...
 */

const BASE_URL = __ENV.BASE_URL
const POLL_INTERVAL_S = parseInt(__ENV.POLL_INTERVAL_S || '5')

// Metrics
const listDuration = new Trend('dashboard_list_duration', true)
const listErrors = new Rate('dashboard_list_errors')

const testUsers = new SharedArray('test-users', function () {
  try { return JSON.parse(open('../test-users.json')) } catch { return [] }
})

export const options = {
  scenarios: {
    dashboard: {
      executor: 'constant-vus',
      vus: 50,
      duration: '3m',
    },
  },
  thresholds: {
    dashboard_list_duration: ['p(95)<1000'],  // < 1s
    dashboard_list_errors: ['rate<0.01'],      // < 1%
  },
}

let token = null
let authHeaders = null

export function setup() {
  enforceNonProduction()
  logTestBanner('Dashboard & Video List — Read Load', 'Tier 2')
  console.log(`Poll interval: ${POLL_INTERVAL_S}s`)
}

export default function () {
  // Per-VU auth (login once)
  if (!token) {
    const user = getTestUser(testUsers, __VU - 1)
    token = login(user.email, user.password)
    authHeaders = getAuthHeaders(token)
  }

  // GET /api/ai-videos — video list
  const res = http.get(
    `${BASE_URL}/api/ai-videos`,
    { headers: authHeaders, tags: { name: 'dashboard_list' } }
  )

  listDuration.add(res.timings.duration)

  const ok = check(res, {
    'list returns 200': (r) => r.status === 200,
    'list has videos array': (r) => {
      try { return Array.isArray(JSON.parse(r.body).videos) } catch { return false }
    },
    'list has availableSlots': (r) => {
      try { return typeof JSON.parse(r.body).availableSlots === 'number' } catch { return false }
    },
  })

  if (!ok) {
    listErrors.add(1)
    console.error(`[VU${__VU}] Dashboard list failed: ${res.status}`)
  } else {
    listErrors.add(0)
  }

  sleep(POLL_INTERVAL_S)
}
