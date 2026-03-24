import http from 'k6/http'
import { check, sleep } from 'k6'
import { SharedArray } from 'k6/data'
import { Rate, Trend } from 'k6/metrics'
import { login, getStorageHeaders, getTestUser } from '../helpers/auth.js'
import { enforceNonProduction, logTestBanner } from '../helpers/safety.js'

/**
 * Video Playback / Download — Egress Stress Test
 *
 * Simulates 50 users concurrently downloading videos from Supabase storage.
 * Tests: Supabase storage egress, CDN caching, concurrent download throughput.
 *
 * Requires: pre-seeded test videos (created by seed-test-users.ts).
 *
 * Run: k6 run scenarios/video-playback.js --env BASE_URL=... --env SUPABASE_URL=... --env SUPABASE_ANON_KEY=...
 */

const SUPABASE_URL = __ENV.SUPABASE_URL
const DOWNLOAD_INTERVAL_S = parseInt(__ENV.DOWNLOAD_INTERVAL_S || '10')

// Metrics
const downloadDuration = new Trend('video_download_duration', true)
const downloadErrors = new Rate('video_download_errors')
const downloadSize = new Trend('video_download_bytes')

const testUsers = new SharedArray('test-users', function () {
  try { return JSON.parse(open('../test-users.json')) } catch { return [] }
})

export const options = {
  scenarios: {
    playback: {
      executor: 'constant-vus',
      vus: 50,
      duration: '3m',
    },
  },
  thresholds: {
    video_download_duration: ['p(95)<3000'],  // < 3s for ~1MB test file
    video_download_errors: ['rate<0.01'],      // < 1%
  },
}

let token = null
let storageHeaders = null
let userId = null

export function setup() {
  enforceNonProduction()
  logTestBanner('Video Playback — Egress / Download Stress', 'Tier 2')
  console.log(`Download interval: ${DOWNLOAD_INTERVAL_S}s`)
  console.log('Requires pre-seeded test videos (run seed-test-users.ts first)')
}

export default function () {
  // Per-VU auth (login once)
  if (!token) {
    const user = getTestUser(testUsers, __VU - 1)
    token = login(user.email, user.password)
    storageHeaders = getStorageHeaders(token)
    userId = user.userId
  }

  // Download from Supabase public storage (seeded test videos)
  // Seed script creates 5 test videos at: ai_videos/{first-user-id}/test-video-{0-4}.mp4
  const firstUser = testUsers[0]
  const videoIndex = Math.floor(Math.random() * 5)
  const videoPath = `${firstUser.userId}/test-video-${videoIndex}.mp4`

  const res = http.get(
    `${SUPABASE_URL}/storage/v1/object/public/ai_videos/${videoPath}`,
    {
      headers: storageHeaders,
      tags: { name: 'video_download' },
      responseType: 'binary',
    }
  )

  downloadDuration.add(res.timings.duration)

  const ok = check(res, {
    'download returns 200': (r) => r.status === 200,
    'download has content': (r) => r.body && r.body.length > 0,
  })

  if (!ok) {
    downloadErrors.add(1)
    console.error(`[VU${__VU}] Download failed: ${res.status} path=${videoPath}`)
  } else {
    downloadErrors.add(0)
    downloadSize.add(res.body.length)
  }

  sleep(DOWNLOAD_INTERVAL_S)
}
