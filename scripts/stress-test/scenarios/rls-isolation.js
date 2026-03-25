import http from 'k6/http'
import { check, sleep, fail } from 'k6'
import { SharedArray } from 'k6/data'
import { Rate, Counter } from 'k6/metrics'
import { login, getAuthHeaders, getTestUser } from '../helpers/auth.js'
import { enforceNonProduction, logTestBanner } from '../helpers/safety.js'

/**
 * RLS Isolation — Cross-User Data Access Test
 *
 * Verifies that Supabase Row Level Security prevents users from seeing
 * each other's videos. Each user should ONLY see their own data.
 *
 * Strategy:
 *   - User A submits a video (creates a row they own)
 *   - User B queries the video list — should NOT see User A's video
 *   - User B tries to fetch User A's specific video by ID — should get 404/403
 *   - Repeat for multiple user pairs
 *
 * Run: k6 run scenarios/rls-isolation.js \
 *   --env BASE_URL=... --env SUPABASE_URL=... --env SUPABASE_ANON_KEY=...
 */

const BASE_URL = __ENV.BASE_URL

// Metrics
const isolationViolations = new Counter('rls_isolation_violations')
const isolationChecks = new Counter('rls_isolation_checks')
const checkErrors = new Rate('rls_check_errors')

const testUsers = new SharedArray('test-users', function () {
  try { return JSON.parse(open('../test-users.json')) } catch { return [] }
})

export const options = {
  scenarios: {
    isolation: {
      executor: 'per-vu-iterations',
      vus: 1,  // Sequential — we need ordered steps
      iterations: 1,
      maxDuration: '5m',
    },
  },
  thresholds: {
    rls_isolation_violations: ['count==0'],  // Zero violations allowed
    rls_check_errors: ['rate<0.05'],
  },
}

export function setup() {
  enforceNonProduction()
  logTestBanner('RLS Isolation — Cross-User Data Access', 'Tier 2')

  if (testUsers.length < 3) {
    fail('Need at least 3 test users — run seed-test-users.ts first')
  }

  // Login as 3 different users
  const userA = testUsers[0]
  const userB = testUsers[1]
  const userC = testUsers[2]

  console.log(`User A: ${userA.email}`)
  console.log(`User B: ${userB.email}`)
  console.log(`User C: ${userC.email}`)

  const authA = login(userA.email, userA.password)
  const authB = login(userB.email, userB.password)
  const authC = login(userC.email, userC.password)

  return {
    userA: { ...userA, auth: authA },
    userB: { ...userB, auth: authB },
    userC: { ...userC, auth: authC },
  }
}

export default function (data) {
  const headersA = getAuthHeaders(data.userA.auth)
  const headersB = getAuthHeaders(data.userB.auth)
  const headersC = getAuthHeaders(data.userC.auth)

  console.log('\n--- Test 1: User A submits a video ---')

  // Step 1: User A submits a video
  const submitRes = http.post(
    `${BASE_URL}/api/ai-videos`,
    JSON.stringify({
      prompt: 'RLS test: a sunset over mountains',
      model: 'seedance-1-5',
      options: {
        ratio: '16:9',
        duration: 5,
        resolution: '720p',
        generateAudio: false,
        quantity: 1,
      },
    }),
    { headers: headersA, tags: { name: 'rls_submit' } }
  )

  const submitOk = check(submitRes, {
    'User A submit succeeds': (r) => r.status === 202,
  })

  if (!submitOk) {
    checkErrors.add(1)
    console.error(`User A submit failed: ${submitRes.status} ${submitRes.body}`)
    // Continue anyway — test with existing videos
  } else {
    checkErrors.add(0)
  }

  let userAVideoId = null
  try {
    userAVideoId = JSON.parse(submitRes.body).ids[0]
    console.log(`User A video created: ${userAVideoId}`)
  } catch { /* use list instead */ }

  sleep(1)

  // Step 2: User A lists their videos — should see their video
  console.log('\n--- Test 2: User A sees their own videos ---')
  const listA = http.get(
    `${BASE_URL}/api/ai-videos`,
    { headers: headersA, tags: { name: 'rls_list_own' } }
  )

  const listAOk = check(listA, {
    'User A list returns 200': (r) => r.status === 200,
    'User A sees videos': (r) => {
      try {
        const body = JSON.parse(r.body)
        return Array.isArray(body.videos) && body.videos.length > 0
      } catch { return false }
    },
  })

  isolationChecks.add(1)
  if (!listAOk) {
    checkErrors.add(1)
    console.error('User A cannot see own videos — test inconclusive')
  } else {
    checkErrors.add(0)
  }

  // Get User A's video IDs for cross-check
  let userAVideoIds = []
  try {
    userAVideoIds = JSON.parse(listA.body).videos.map(v => v.id)
    console.log(`User A has ${userAVideoIds.length} videos`)
  } catch { /* */ }

  // Step 3: User B lists their videos — should NOT contain User A's videos
  console.log('\n--- Test 3: User B cannot see User A videos in list ---')
  const listB = http.get(
    `${BASE_URL}/api/ai-videos`,
    { headers: headersB, tags: { name: 'rls_list_cross' } }
  )

  check(listB, {
    'User B list returns 200': (r) => r.status === 200,
  })

  isolationChecks.add(1)

  try {
    const bVideos = JSON.parse(listB.body).videos || []
    const bVideoIds = bVideos.map(v => v.id)

    // Check: none of User A's video IDs appear in User B's list
    for (const aId of userAVideoIds) {
      if (bVideoIds.includes(aId)) {
        isolationViolations.add(1)
        console.error(`VIOLATION: User B can see User A's video ${aId} in list!`)
      }
    }

    if (!userAVideoIds.some(id => bVideoIds.includes(id))) {
      console.log(`PASS: User B has ${bVideos.length} videos, none are User A's`)
    }
  } catch (e) {
    checkErrors.add(1)
    console.error(`Failed to parse User B list: ${e}`)
  }

  // Step 4: User B tries to directly fetch User A's video by ID
  if (userAVideoId) {
    console.log('\n--- Test 4: User B cannot fetch User A video by ID ---')

    const directRes = http.get(
      `${BASE_URL}/api/ai-videos/${userAVideoId}`,
      { headers: headersB, tags: { name: 'rls_direct_cross' } }
    )

    isolationChecks.add(1)

    const directBlocked = check(directRes, {
      'User B cannot access User A video (404 or 403)': (r) =>
        r.status === 404 || r.status === 403,
    })

    if (!directBlocked) {
      // If we got 200, check if it actually returned the video data
      if (directRes.status === 200) {
        try {
          const video = JSON.parse(directRes.body)
          if (video.id === userAVideoId) {
            isolationViolations.add(1)
            console.error(`VIOLATION: User B accessed User A's video ${userAVideoId} directly!`)
          }
        } catch { /* */ }
      }
      console.error(`User B got status ${directRes.status} for User A's video (expected 404/403)`)
    } else {
      console.log(`PASS: User B got ${directRes.status} for User A's video`)
    }
  }

  // Step 5: User C also tries — extra coverage
  if (userAVideoId) {
    console.log('\n--- Test 5: User C cannot fetch User A video by ID ---')

    const directC = http.get(
      `${BASE_URL}/api/ai-videos/${userAVideoId}`,
      { headers: headersC, tags: { name: 'rls_direct_cross_c' } }
    )

    isolationChecks.add(1)

    const cBlocked = check(directC, {
      'User C cannot access User A video (404 or 403)': (r) =>
        r.status === 404 || r.status === 403,
    })

    if (!cBlocked && directC.status === 200) {
      try {
        const video = JSON.parse(directC.body)
        if (video.id === userAVideoId) {
          isolationViolations.add(1)
          console.error(`VIOLATION: User C accessed User A's video ${userAVideoId}!`)
        }
      } catch { /* */ }
    } else {
      console.log(`PASS: User C got ${directC.status} for User A's video`)
    }
  }

  // Step 6: Unauthenticated access — should be blocked
  console.log('\n--- Test 6: Unauthenticated access blocked ---')
  const noAuthRes = http.get(
    `${BASE_URL}/api/ai-videos`,
    { tags: { name: 'rls_no_auth' } }
  )

  isolationChecks.add(1)

  const noAuthBlocked = check(noAuthRes, {
    'Unauthenticated request blocked (401/403)': (r) =>
      r.status === 401 || r.status === 403,
  })

  if (!noAuthBlocked) {
    if (noAuthRes.status === 200) {
      isolationViolations.add(1)
      console.error('VIOLATION: Unauthenticated request returned 200!')
    }
  } else {
    console.log(`PASS: Unauthenticated got ${noAuthRes.status}`)
  }
}

export function teardown() {
  console.log('\n' + '='.repeat(60))
  console.log('  RLS ISOLATION — RESULTS')
  console.log('='.repeat(60))
  console.log('  Check k6 output for:')
  console.log('    rls_isolation_violations .... should be 0')
  console.log('    rls_isolation_checks ....... total checks performed')
  console.log('='.repeat(60))
}
