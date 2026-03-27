import { fail } from 'k6'

/**
 * k6 helper — Safety guards for stress tests
 *
 * Prevents accidental execution against production.
 */

// Production domains that MUST NOT be targeted by stress tests
// Note: a47-newsroom-platform-andre.vercel.app and www.a47media.com
// are allowed for intentional stress tests (hackathon prep)
const BLOCKED_DOMAINS = [
  'a47.com',
  'www.a47.com',
  'a47.io',
  'www.a47.io',
  'a47-newsroom.vercel.app',
]

/**
 * Call this at the top of every scenario's default function or setup.
 * Aborts the test if BASE_URL points to a known production domain.
 */
export function enforceNonProduction() {
  const baseUrl = __ENV.BASE_URL || ''
  if (!baseUrl) {
    fail('BASE_URL env var is required. Set it to your Vercel preview deploy URL.')
  }

  // Allow localhost / 127.0.0.1 for local dev testing
  if (baseUrl.includes('localhost') || baseUrl.includes('127.0.0.1')) {
    console.log('BASE_URL is localhost — allowed for local testing')
    return
  }

  // Extract hostname via regex (k6's URL() constructor is unreliable)
  const match = baseUrl.match(/^https?:\/\/([^/:]+)/)
  if (!match) {
    fail(`BASE_URL "${baseUrl}" is not a valid URL.`)
  }
  const hostname = match[1]

  for (const blocked of BLOCKED_DOMAINS) {
    if (hostname === blocked || hostname.endsWith('.' + blocked)) {
      fail(`SAFETY BLOCK: BASE_URL "${baseUrl}" matches production domain "${blocked}". Tier 1-2 tests MUST target a preview deploy.`)
    }
  }
}

/**
 * Log a clear banner so the operator knows what's running.
 */
export function logTestBanner(scenarioName, tier) {
  console.log('='.repeat(60))
  console.log(`  STRESS TEST: ${scenarioName}`)
  console.log(`  Tier: ${tier}`)
  console.log(`  Target: ${__ENV.BASE_URL}`)
  console.log(`  Time: ${new Date().toISOString()}`)
  console.log('='.repeat(60))
}
