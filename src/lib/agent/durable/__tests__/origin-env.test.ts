/**
 * The environment predicate itself.
 *
 * Small surface, but two of these assertions are load-bearing. The `null`-when-unset behaviour is
 * what keeps local and pre-stamp rows reconcilable exactly as before; the allowlist is what stops an
 * attacker-controlled or merely corrupted `VERCEL_ENV` reaching a PostgREST filter string, which is
 * the same injection seam cursor pagination guards by validating before interpolating.
 */
import { afterEach, describe, expect, it } from 'vitest'

import { currentOriginEnv, ownEnvironmentFilter } from '../origin-env'

const ORIGINAL = process.env.VERCEL_ENV

afterEach(() => {
  if (ORIGINAL === undefined) delete process.env.VERCEL_ENV
  else process.env.VERCEL_ENV = ORIGINAL
})

describe('currentOriginEnv', () => {
  it.each(['production', 'preview', 'development'])('accepts the Vercel value %s', (value) => {
    process.env.VERCEL_ENV = value
    expect(currentOriginEnv()).toBe(value)
  })

  it('returns null off-platform, so nothing is stamped locally', () => {
    delete process.env.VERCEL_ENV
    expect(currentOriginEnv()).toBeNull()
  })

  it('returns null for an unrecognised value rather than trusting it', () => {
    process.env.VERCEL_ENV = 'staging'
    expect(currentOriginEnv()).toBeNull()
  })

  it('refuses a value carrying PostgREST filter syntax', () => {
    process.env.VERCEL_ENV = 'production,origin_env.not.is.null'
    expect(currentOriginEnv()).toBeNull()
  })
})

describe('ownEnvironmentFilter', () => {
  it('keeps unstamped rows in scope alongside this environment’s own', () => {
    process.env.VERCEL_ENV = 'production'
    expect(ownEnvironmentFilter()).toBe('origin_env.is.null,origin_env.eq.production')
  })

  it('scopes to preview when running as preview', () => {
    process.env.VERCEL_ENV = 'preview'
    expect(ownEnvironmentFilter()).toBe('origin_env.is.null,origin_env.eq.preview')
  })

  it('returns null off-platform, so the caller applies no filter at all', () => {
    delete process.env.VERCEL_ENV
    expect(ownEnvironmentFilter()).toBeNull()
  })
})
