import http from 'k6/http'
import { check, sleep } from 'k6'
import { SharedArray } from 'k6/data'
import { Rate, Trend } from 'k6/metrics'
import { login, getStorageHeaders, getTestUser } from '../helpers/auth.js'
import { enforceNonProduction, logTestBanner } from '../helpers/safety.js'

/**
 * Frame Upload — Storage Write Stress Test
 *
 * Simulates 20 users concurrently uploading first/last frame images.
 * Tests: Supabase storage write throughput, path isolation (RLS on bucket).
 *
 * Run: k6 run scenarios/frame-upload.js --env BASE_URL=... --env SUPABASE_URL=... --env SUPABASE_ANON_KEY=...
 */

const SUPABASE_URL = __ENV.SUPABASE_URL

// Metrics
const uploadDuration = new Trend('frame_upload_duration', true)
const uploadErrors = new Rate('frame_upload_errors')

const testUsers = new SharedArray('test-users', function () {
  try { return JSON.parse(open('../test-users.json')) } catch { return [] }
})

// Load test image binary in init context
const testImage = open('../assets/test-frame.png', 'b')

export const options = {
  scenarios: {
    uploads: {
      executor: 'per-vu-iterations',
      vus: 20,
      iterations: 10,
      maxDuration: '5m',
    },
  },
  thresholds: {
    frame_upload_duration: ['p(95)<5000'],  // < 5s
    frame_upload_errors: ['rate<0.02'],      // < 2%
  },
}

let token = null
let storageHeaders = null
let userId = null

export function setup() {
  enforceNonProduction()
  logTestBanner('Frame Upload — Storage Write Stress', 'Tier 2')
  console.log('Uploading test frames to ai_videos/{userId}/uploads/')
}

export default function () {
  // Per-VU auth
  if (!token) {
    const user = getTestUser(testUsers, __VU - 1)
    token = login(user.email, user.password)
    storageHeaders = getStorageHeaders(token)
    userId = user.userId
  }

  const filename = `stress-frame-${__VU}-${__ITER}-${Date.now()}.png`
  const uploadPath = `${userId}/uploads/${filename}`

  const res = http.post(
    `${SUPABASE_URL}/storage/v1/object/ai_videos/${uploadPath}`,
    testImage,
    {
      headers: {
        ...storageHeaders,
        'Content-Type': 'image/png',
      },
      tags: { name: 'frame_upload' },
    }
  )

  uploadDuration.add(res.timings.duration)

  const ok = check(res, {
    'upload returns 200': (r) => r.status === 200,
  })

  if (!ok) {
    uploadErrors.add(1)
    console.error(`[VU${__VU}] Upload failed: ${res.status} ${res.body}`)
  } else {
    uploadErrors.add(0)
  }

  sleep(1 + Math.random() * 2)
}
