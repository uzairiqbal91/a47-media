import { describe, expect, it } from 'vitest'

import { keyRef, PRODUCTION_REF, resolveTarget, STAGING_REF, targetLine } from '../target.mjs'

const jwt = (ref: string) =>
  ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ ref, role: 'service_role' })).toString('base64url'), 'sig'].join('.')

describe('ad-research target (ENG-2139)', () => {
  it('is staging by default, even when a production key is in the environment', () => {
    const t = resolveTarget([], {
      SUPABASE_STAGING_SERVICE_ROLE_KEY: jwt(STAGING_REF),
      SUPABASE_PRODUCTION_SERVICE_ROLE_KEY: jwt(PRODUCTION_REF),
    })
    expect(t.name).toBe('staging')
    expect(t.url).toBe(`https://${STAGING_REF}.supabase.co`)
    expect(t.key).toBe(jwt(STAGING_REF))
  })

  it('refuses --production without the production key', () => {
    expect(() => resolveTarget(['--production'], { SUPABASE_STAGING_SERVICE_ROLE_KEY: jwt(STAGING_REF) })).toThrow(
      /SUPABASE_PRODUCTION_SERVICE_ROLE_KEY/,
    )
  })

  it('goes to production only with the flag AND the key', () => {
    const t = resolveTarget(['--production'], { SUPABASE_PRODUCTION_SERVICE_ROLE_KEY: jwt(PRODUCTION_REF) })
    expect(t).toMatchObject({ name: 'production', ref: PRODUCTION_REF, url: `https://${PRODUCTION_REF}.supabase.co` })
    expect(targetLine(t)).toContain(`PRODUCTION (Supabase project ${PRODUCTION_REF})`)
  })

  it('refuses a staging key passed as the production key', () => {
    expect(() =>
      resolveTarget(['--production'], {
        SUPABASE_STAGING_SERVICE_ROLE_KEY: 'same',
        SUPABASE_PRODUCTION_SERVICE_ROLE_KEY: 'same',
      }),
    ).toThrow(/is the staging key/)
    expect(() => resolveTarget(['--production'], { SUPABASE_PRODUCTION_SERVICE_ROLE_KEY: jwt(STAGING_REF) })).toThrow(
      /belongs to Supabase project tizwxetsanhgrwuzldim/,
    )
  })

  it('refuses a production key passed as the staging key', () => {
    expect(() => resolveTarget([], { SUPABASE_STAGING_SERVICE_ROLE_KEY: jwt(PRODUCTION_REF) })).toThrow(/not staging/)
  })

  it('uses SUPABASE_SERVICE_ROLE_KEY only when the app URL is staging', () => {
    expect(
      resolveTarget([], {
        NEXT_PUBLIC_SUPABASE_URL: `https://${STAGING_REF}.supabase.co`,
        SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_x',
      }).key,
    ).toBe('sb_secret_x')
    expect(() =>
      resolveTarget([], {
        NEXT_PUBLIC_SUPABASE_URL: `https://${PRODUCTION_REF}.supabase.co`,
        SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_x',
      }),
    ).toThrow(/SUPABASE_STAGING_SERVICE_ROLE_KEY/)
  })

  it('reads the project from a JWT key and nothing from an opaque key', () => {
    expect(keyRef(jwt('abc'))).toBe('abc')
    expect(keyRef('sb_secret_123')).toBeNull()
    expect(keyRef('a.not-json.b')).toBeNull()
  })
})
