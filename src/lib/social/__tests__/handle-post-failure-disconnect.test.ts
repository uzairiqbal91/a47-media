/**
 * `handlePostFailure`'s auto-disconnect, and the opt-out `social/post` relies on.
 *
 * WHY THIS FILE EXISTS. `skipDisconnect` was added to let `/api/social/post` run its own
 * correctly-scoped disconnect instead of the helper's. The route side was pinned by a structural
 * assertion on its source text — and nothing at all pinned the CALLEE. Review proved the gap by
 * mutation: deleting the `if (!opts.skipDisconnect)` wrapper, making the option a complete no-op,
 * left all 120 tests in the social suites green. A guard that reads a string in one file while the
 * semantics live in another is the shape this PR has now hit three times.
 *
 * So these tests call the helper directly and assert on the WRITE it does or does not perform.
 */
import { describe, it, expect } from 'vitest'

// No module mock, deliberately. An earlier version carried a `vi.mock` whose factory returned
// `await importOriginal()` — the module replaced with itself, a no-op that could not have
// intercepted anything anyway, because `handlePostFailure` calls `disconnectOnAuthError` through a
// direct lexical reference rather than the module namespace. It would have told a future reader
// the helper was stubbed, and every conclusion drawn from that would have been wrong.
import { handlePostFailure, matchesAuthPattern } from '../post-helpers'

/**
 * Records every table an update was issued against, and the filters applied.
 * `markPostFailed` and `notifyPublisher` also write, so the assertions below name the table rather
 * than counting calls.
 */
function recordingClient() {
  const updated: Array<{ table: string; filters: Array<[string, unknown]> }> = []
  const inserted: string[] = []
  const client = {
    from: (table: string) => {
      const builder: Record<string, unknown> = {}
      const entry = { table, filters: [] as Array<[string, unknown]> }
      builder.update = () => {
        updated.push(entry)
        return builder
      }
      builder.insert = () => {
        inserted.push(table)
        return Promise.resolve({ data: null, error: null })
      }
      builder.select = () => builder
      builder.eq = (col: string, val: unknown) => {
        entry.filters.push([col, val])
        return builder
      }
      builder.is = (col: string, val: unknown) => {
        entry.filters.push([col, val])
        return builder
      }
      builder.single = async () => ({ data: null, error: null })
      builder.maybeSingle = async () => ({ data: null, error: null })
      builder.then = undefined
      return builder
    },
  }
  return { client, updated, inserted }
}

// A real Facebook auth signature. It matches the platform pattern table but NOT
// `isTokenExpiredError`'s contiguous "token expired" — which is precisely why the route needed
// both predicates rather than the strict one alone.
const FB_AUTH_ERROR = new Error('Post for Me API error: OAuthException: Session has expired')

const baseOpts = {
  userId: 'user-1',
  contentOutputId: 'co-1',
  platform: 'facebook' as const,
  error: FB_AUTH_ERROR,
  notificationTitle: 'Facebook post failed',
  notificationMessage: 'Failed to post to Facebook.',
}

describe('handlePostFailure — the disconnect opt-out is real', () => {
  it('disconnects on a platform auth signature by default', async () => {
    const { client, updated } = recordingClient()

    await handlePostFailure(client as never, baseOpts)

    const connectionWrites = updated.filter((u) => u.table === 'social_connections')
    expect(connectionWrites.length, 'the helper should disconnect by default').toBeGreaterThan(0)
  })

  it('writes NOTHING to social_connections when skipDisconnect is set', async () => {
    // The assertion the route's `skipDisconnect: true` depends on. Removing the guard in
    // `handlePostFailure` turns this red; the route-side structural pin cannot.
    const { client, updated } = recordingClient()

    await handlePostFailure(client as never, { ...baseOpts, skipDisconnect: true })

    expect(updated.filter((u) => u.table === 'social_connections')).toEqual([])
  })

  it('still marks the post failed and notifies when the disconnect is skipped', async () => {
    // Opting out of the disconnect must not opt out of the rest of the failure handling.
    const { client, updated, inserted } = recordingClient()

    await handlePostFailure(client as never, { ...baseOpts, skipDisconnect: true })

    expect(updated.some((u) => u.table === 'content_output_posts')).toBe(true)
    // `notifyPublisher` writes via `.insert()`. The double did not record inserts, so the "and
    // notifies" half of this test's own name was unasserted — removing the notify call entirely
    // would have left it green under a title claiming to cover it.
    expect(inserted).toContain('notifications')
  })
})

describe('the two auth classifiers OVERLAP rather than nest', () => {
  // The load-bearing fact behind the route's two-predicate check. If these ever become nested,
  // the route can drop one — and this test says so out loud rather than leaving it to be
  // rediscovered by a third review round.
  it('platform wording matches the pattern table but NOT the strict contiguous test', () => {
    const strictSubstrings = ['token expired', 'token revoked', 'reconnect']
    const loose: Array<[Parameters<typeof matchesAuthPattern>[0], string]> = [
      ['facebook', 'OAuthException: Session has expired'],
      ['youtube', 'invalid_grant'],
      ['youtube', 'The token has been revoked'],
      ['instagram', 'Error validating access token: the token has expired'],
      ['tiktok', 'access_token is expired'],
      ['x', 'unauthorized'],
    ]

    for (const [platform, message] of loose) {
      expect(matchesAuthPattern(platform, message), `${platform}: ${message}`).toBe(true)
      expect(
        strictSubstrings.some((s) => message.toLowerCase().includes(s)),
        `${platform} message would ALSO satisfy the strict test — the overlap claim is stale`,
      ).toBe(false)
    }
  })

  it('does not fire on an unrelated failure', () => {
    expect(matchesAuthPattern('facebook', 'Failed to download media from storage')).toBe(false)
  })
})
