import http from 'k6/http'
import { fail, sleep } from 'k6'
import encoding from 'k6/encoding'

/**
 * k6 helper — Supabase Auth token acquisition
 *
 * The Next.js API routes use @supabase/ssr cookie-based auth.
 * We must send the token as a cookie (sb-{ref}-auth-token) for
 * API route requests, and as Authorization header for direct
 * Supabase storage API calls.
 */

const SUPABASE_URL = __ENV.SUPABASE_URL
const SUPABASE_ANON_KEY = __ENV.SUPABASE_ANON_KEY

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  fail('Missing SUPABASE_URL or SUPABASE_ANON_KEY env vars')
}

// Extract project ref from SUPABASE_URL (e.g. https://cfsktcwxalknmohpuocg.supabase.co)
function getProjectRef() {
  const url = SUPABASE_URL
  // Match the subdomain before .supabase.co
  const match = url.match(/https?:\/\/([^.]+)\.supabase/)
  return match ? match[0].split('//')[1].split('.')[0] : 'unknown'
}

const PROJECT_REF = getProjectRef()

/**
 * Authenticate with Supabase and return auth data.
 * Returns { accessToken, refreshToken } for building cookies/headers.
 */
export function login(email, password) {
  const maxRetries = 10
  let res

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    res = http.post(
      `${SUPABASE_URL}/auth/v1/token?grant_type=password`,
      JSON.stringify({ email, password }),
      {
        headers: {
          'Content-Type': 'application/json',
          'apikey': SUPABASE_ANON_KEY,
        },
        tags: { name: 'auth_login' },
      }
    )

    if (res.status === 200) break

    // Retry on 429 rate limit or network timeout (status 0)
    if ((res.status === 429 || res.status === 0) && attempt < maxRetries - 1) {
      const backoff = (attempt + 1) * 3 + Math.random() * 3  // 3-6s, 6-9s, 9-12s...
      console.warn(`[auth] ${email} attempt ${attempt + 1} failed (status ${res.status}), retrying in ${backoff.toFixed(1)}s`)
      sleep(backoff)
      continue
    }

    fail(`Login failed for ${email}: ${res.status} ${res.body}`)
  }

  const body = JSON.parse(res.body)
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    // Full session JSON for cookie auth (Supabase SSR stores the complete session)
    sessionJson: res.body,
  }
}

/**
 * Build auth headers for Next.js API route requests.
 * Sends the Supabase session as a cookie (how @supabase/ssr reads it).
 *
 * @supabase/ssr stores the session as: base64-{base64url(JSON)}
 */
export function getAuthHeaders(authData) {
  // @supabase/ssr uses "base64-" prefix + base64url encoding of the full session
  const cookieValue = 'base64-' + encoding.b64encode(authData.sessionJson, 'rawurl')
  const cookieName = `sb-${PROJECT_REF}-auth-token`

  return {
    'Content-Type': 'application/json',
    'Cookie': `${cookieName}=${cookieValue}`,
  }
}

/**
 * Build Supabase storage headers for direct storage API calls.
 * These go directly to Supabase, so use Authorization header.
 */
export function getStorageHeaders(authData) {
  return {
    'Authorization': `Bearer ${authData.accessToken}`,
    'apikey': SUPABASE_ANON_KEY,
  }
}

/**
 * Load test users from shared array data (pass from open() in init context).
 * Returns { email, password, userId } for the given VU index.
 */
export function getTestUser(testUsers, vuIndex) {
  if (!testUsers || testUsers.length === 0) {
    fail('No test users loaded — run seed-test-users.ts first')
  }
  return testUsers[vuIndex % testUsers.length]
}
