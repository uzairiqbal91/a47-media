import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { SOCIAL_CONNECTION_CONFLICT, alreadyOnPostformeErrorFromProvider, socialConnectionErrorMessage } from '../connection-scope'

/**
 * The dead constraint name must not come back.
 *
 * The bug was not that someone wrote the wrong string once. It is that the string existed in
 * THREE places, a migration silently invalidated all three at once, and nothing in the codebase
 * connected any of them to the schema. Asserting the constant's value alone would not have caught
 * that — the constant did not exist.
 *
 * So the second test is the one that matters: it reads the actual route files and fails if any of
 * them upserts against a conflict target that production does not have.
 */

const ROUTES = [
  'src/app/api/social/callback/route.ts', // Post for Me
  'src/app/api/linkedin/access-token/route.ts',
  'src/app/api/x/access-token/route.ts',
]

describe('socialConnectionErrorMessage', () => {
  it('names an account Post for Me already has, and keeps a plain failure generic', () => {
    expect(socialConnectionErrorMessage('already_on_postforme_linkedin')).toBe(
      'LinkedIn is already connected in Post for Me. Disconnect it there, then connect it here once.',
    )
    expect(socialConnectionErrorMessage('callback_failed')).toBe('Connection failed. Please try again.')
    expect(socialConnectionErrorMessage('no_account_found')).toBe('Connection failed. Please try again.')
    expect(socialConnectionErrorMessage('External Id already exists for account spc_1|No valid accounts found')).toBe(
      'Connection failed. Please try again.',
    )
    expect(alreadyOnPostformeErrorFromProvider(
      'External Id already exists for account spc_1|No valid accounts found',
      'facebook',
    )).toBe('already_on_postforme_facebook')
  })
})

describe('SOCIAL_CONNECTION_CONFLICT', () => {
  it('names all three columns of the live unique index', () => {
    // `social_connections_publisher_workspace_platform_key`, verified against production:
    //   UNIQUE (publisher_id, client_workspace_id, platform) NULLS NOT DISTINCT
    expect(SOCIAL_CONNECTION_CONFLICT).toBe('publisher_id,client_workspace_id,platform')
  })

  it('is used by EVERY route that upserts a social connection', () => {
    for (const route of ROUTES) {
      const src = readFileSync(join(process.cwd(), route), 'utf8')
      if (!src.includes('social_connections')) continue

      expect(src, `${route} upserts social_connections but does not use the shared constant`)
        .toContain('SOCIAL_CONNECTION_CONFLICT')
    }
  })

  it('NO route still names the constraint that was dropped', () => {
    // `onConflict: 'publisher_id,platform'` is the bug. That constraint does not exist — Postgres
    // answers it with `42P10: there is no unique or exclusion constraint matching the ON CONFLICT
    // specification`, and the connection fails. Every time. This is the assertion that would have
    // caught it, and it keeps catching it.
    const DEAD = /onConflict:\s*['"]publisher_id,\s*platform['"]/

    for (const route of ROUTES) {
      const src = readFileSync(join(process.cwd(), route), 'utf8')
      expect(src, `${route} still upserts against the DROPPED constraint — this 42P10s in prod`)
        .not.toMatch(DEAD)
    }
  })
})
