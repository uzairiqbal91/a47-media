import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { publicBaseUrl, callbackUrl } from '../public-base-url'

/**
 * The bug this pins: a callback URL that is a STRING, not an error.
 *
 * The Trigger worker used to build `` `${process.env.PUBLIC_BASE_URL}/api/webhook/apify` ``. With
 * that variable unset — which it is, on a worker, because `VERCEL_URL` does not exist there — the
 * template literal does not throw. It produces `undefined/api/webhook/apify`. Apify accepts it,
 * the actor runs, the webhook is posted into the void, and the ingest row sits in `running`.
 *
 * **An ingest whose webhook never arrives is indistinguishable from one that is still working.**
 * The reconciler eventually gives up on it hours later, with nothing in the logs to say why.
 *
 * So the assertion that matters is the LAST one: with nothing set, this THROWS. It does not
 * return a plausible-looking string.
 */

const ENV_KEYS = ['PUBLIC_BASE_URL', 'NEXT_PUBLIC_APP_URL', 'VERCEL_URL'] as const
const saved: Record<string, string | undefined> = {}

beforeEach(() => {
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k]
    delete process.env[k]
  }
})

afterEach(() => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
})

describe('publicBaseUrl', () => {
  it('prefers the explicit variable', () => {
    process.env.PUBLIC_BASE_URL = 'https://a47media.com'
    process.env.VERCEL_URL = 'some-preview.vercel.app'
    expect(publicBaseUrl()).toBe('https://a47media.com')
  })

  it('strips a trailing slash, so callbackUrl never doubles it', () => {
    process.env.PUBLIC_BASE_URL = 'https://a47media.com/'
    expect(callbackUrl('/api/webhook/apify')).toBe('https://a47media.com/api/webhook/apify')
  })

  it('falls back to VERCEL_URL — correct ON Vercel, and only there', () => {
    process.env.VERCEL_URL = 'a47.vercel.app'
    expect(publicBaseUrl()).toBe('https://a47.vercel.app')
  })

  it('THROWS when nothing is set — it does NOT return "undefined/..."', () => {
    // The whole point. On the Trigger worker there is no VERCEL_URL, so an unset PUBLIC_BASE_URL
    // must be a loud failure at the boundary, not a callback URL pointing at a host named
    // "undefined" that a third party will cheerfully fail to reach.
    expect(() => publicBaseUrl()).toThrow(/PUBLIC_BASE_URL is not set/)
    expect(() => callbackUrl('/api/webhook/apify')).toThrow(/PUBLIC_BASE_URL is not set/)

    // And prove the old shape really did produce a usable-looking string, so the regression is
    // unambiguous if anyone reinstates it.
    expect(`${process.env.PUBLIC_BASE_URL}/api/webhook/apify`).toBe('undefined/api/webhook/apify')
  })
})

/**
 * The preview case, pinned separately because it is a CONFIGURATION decision this test can protect.
 *
 * Preview's `PUBLIC_BASE_URL` on Vercel was set to `https://a47media.com` — the production domain.
 * Every callback a preview deployment handed a media provider therefore pointed at production, so a
 * video started on a preview would have completed into production. It stayed latent only because
 * nothing queue-backed was reachable from a preview in the first place.
 *
 * The fix is to REMOVE the Preview-scoped value so the `VERCEL_URL` fallback resolves to the
 * deployment's own host. These two tests are what makes re-adding it visible: the first is the
 * behaviour preview must have, the second is the behaviour production must keep.
 */
describe('preview deployments must reference themselves', () => {
  it('with no PUBLIC_BASE_URL, a preview resolves to its own deployment host', () => {
    process.env.VERCEL_URL = 'a47-newsroom-platform-andre-abc123-a47-media.vercel.app'
    expect(publicBaseUrl()).toBe('https://a47-newsroom-platform-andre-abc123-a47-media.vercel.app')
    expect(callbackUrl('/api/webhook/kling')).not.toContain('a47media.com')
  })

  it('production still wins with its own PUBLIC_BASE_URL set', () => {
    process.env.PUBLIC_BASE_URL = 'https://a47media.com'
    process.env.VERCEL_URL = 'a47-newsroom-platform-andre-abc123-a47-media.vercel.app'
    expect(publicBaseUrl()).toBe('https://a47media.com')
  })
})
