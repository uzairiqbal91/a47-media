/**
 * The probe exists to catch a wiring mistake that is otherwise silent: a preview deployment still
 * reading production. The assertions that matter are the mismatch arm (a URL and a key can point at
 * different projects, and PostgREST turns that into an unrelated-looking error much later) and the
 * rule that nothing here leaks a secret.
 */
import { describe, expect, it } from 'vitest'

import { buildEnvHealth, projectRefFromServiceKey, projectRefFromUrl } from '../env-health'

const STAGING = 'tizwxetsanhgrwuzldim'
const PRODUCTION = 'cfsktcwxalknmohpuocg'

/** A JWT-shaped key with the given `ref` claim. Signature is irrelevant — nothing verifies it. */
function serviceKeyFor(ref: string): string {
  const payload = Buffer.from(JSON.stringify({ ref, role: 'service_role' })).toString('base64url')
  return `header.${payload}.signature`
}

describe('projectRefFromUrl', () => {
  it('reads the ref out of a Supabase hostname', () => {
    expect(projectRefFromUrl(`https://${STAGING}.supabase.co`)).toBe(STAGING)
  })

  it('returns null when unset or unparseable, rather than guessing', () => {
    expect(projectRefFromUrl(undefined)).toBeNull()
    expect(projectRefFromUrl('not a url')).toBeNull()
  })
})

describe('projectRefFromServiceKey', () => {
  it('reads the ref claim out of a JWT service key', () => {
    expect(projectRefFromServiceKey(serviceKeyFor(PRODUCTION))).toBe(PRODUCTION)
  })

  it('reports opaque for a non-JWT key, which is not the same as absent', () => {
    expect(projectRefFromServiceKey('sb_secret_abc123')).toBe('opaque')
    expect(projectRefFromServiceKey(undefined)).toBeNull()
  })

  it('reports opaque rather than throwing on a malformed payload', () => {
    expect(projectRefFromServiceKey('a.!!!not-base64!!!.c')).toBe('opaque')
  })
})

describe('buildEnvHealth', () => {
  const reachable = async () => true

  it('agrees when the URL and the key name the same project', async () => {
    const report = await buildEnvHealth({
      env: {
        VERCEL_ENV: 'preview',
        NEXT_PUBLIC_SUPABASE_URL: `https://${STAGING}.supabase.co`,
        SUPABASE_SERVICE_ROLE_KEY: serviceKeyFor(STAGING),
      },
      probeDatabase: reachable,
    })

    expect(report).toMatchObject({
      vercelEnv: 'preview',
      supabaseRefFromUrl: STAGING,
      supabaseRefFromKey: STAGING,
      refsAgree: true,
      databaseReachable: true,
    })
  })

  it('catches half-finished surgery: staging URL, production key', async () => {
    const report = await buildEnvHealth({
      env: {
        VERCEL_ENV: 'preview',
        NEXT_PUBLIC_SUPABASE_URL: `https://${STAGING}.supabase.co`,
        SUPABASE_SERVICE_ROLE_KEY: serviceKeyFor(PRODUCTION),
      },
      probeDatabase: reachable,
    })

    expect(report.refsAgree).toBe(false)
  })

  it('does not call an unreadable key a mismatch', async () => {
    // 'opaque' means "cannot tell", and reporting cannot-tell as a mismatch would train whoever
    // reads this to ignore the field.
    const report = await buildEnvHealth({
      env: {
        NEXT_PUBLIC_SUPABASE_URL: `https://${STAGING}.supabase.co`,
        SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_abc123',
      },
      probeDatabase: reachable,
    })

    expect(report.supabaseRefFromKey).toBe('opaque')
    expect(report.refsAgree).toBe(true)
  })

  it('reports an unreachable database instead of throwing', async () => {
    const report = await buildEnvHealth({
      env: { NEXT_PUBLIC_SUPABASE_URL: `https://${STAGING}.supabase.co` },
      probeDatabase: async () => false,
    })

    expect(report.databaseReachable).toBe(false)
  })

  it('never returns the key, the DSN, or anything else secret', async () => {
    const key = serviceKeyFor(PRODUCTION)
    const report = await buildEnvHealth({
      env: {
        NEXT_PUBLIC_SUPABASE_URL: `https://${PRODUCTION}.supabase.co`,
        SUPABASE_SERVICE_ROLE_KEY: key,
        SUPABASE_DB_URL: 'postgresql://postgres:hunter2@db.example.com:5432/postgres',
      },
      probeDatabase: reachable,
    })

    const serialised = JSON.stringify(report)
    expect(serialised).not.toContain(key)
    expect(serialised).not.toContain('hunter2')
    expect(serialised).not.toContain('postgresql://')
  })

  it('surfaces PUBLIC_BASE_URL, because a preview pointing at production sends callbacks there', async () => {
    const report = await buildEnvHealth({
      env: {
        VERCEL_ENV: 'preview',
        PUBLIC_BASE_URL: 'https://a47media.com',
        NEXT_PUBLIC_SUPABASE_URL: `https://${STAGING}.supabase.co`,
      },
      probeDatabase: reachable,
    })

    expect(report.publicBaseUrl).toBe('https://a47media.com')
  })

  it('reports preview vendor mock as wallet-safe even when live key names are present', async () => {
    const report = await buildEnvHealth({
      env: {
        VERCEL_ENV: 'preview',
        NEXT_PUBLIC_SUPABASE_URL: `https://${STAGING}.supabase.co`,
        SUPABASE_SERVICE_ROLE_KEY: serviceKeyFor(STAGING),
        GEMINI_API_KEY: 'live-gemini-secret',
        STRIPE_SECRET_KEY: 'sk_live_should-not-appear',
      },
      probeDatabase: reachable,
    })

    expect(report.vendorMode).toBe('mock')
    expect(report.liveVendorKeysPresent).toEqual(['GEMINI_API_KEY'])
    expect(report.stripeMode).toBe('live')
    expect(report.previewWalletSafe).toBe(true)
    const serialised = JSON.stringify(report)
    expect(serialised).not.toContain('live-gemini-secret')
    expect(serialised).not.toContain('sk_live_should-not-appear')
  })

  it('reports the staging branch domain as live, not mocked', async () => {
    const report = await buildEnvHealth({
      env: {
        VERCEL_ENV: 'preview',
        VERCEL_GIT_COMMIT_REF: 'staging',
        NEXT_PUBLIC_SUPABASE_URL: `https://${STAGING}.supabase.co`,
        GEMINI_API_KEY: 'live-gemini-secret',
      },
      probeDatabase: reachable,
    })

    expect(report.vercelGitCommitRef).toBe('staging')
    expect(report.vendorMode).toBe('live')
    expect(report.previewWalletSafe).toBe(false)
  })
})
