/**
 * ENG-598 (ENG-594 U4) — `parseTikTokCheckRows`.
 *
 * Row shapes are the real ones from the 2026-09-10 spike. The load-bearing case is the one the
 * actor is honest about being unable to answer: its "no videos" note says *"or is behind a login
 * wall"*, so the note alone can never be reported as `private`.
 */
import { describe, expect, it } from 'vitest'

import { parseTikTokCheckRows } from '../tiktok-account-check'

describe('parseTikTokCheckRows', () => {
  it('reads a profile with posts as readable', () => {
    const outcome = parseTikTokCheckRows([{
      id: '7548000000000000000',
      webVideoUrl: 'https://www.tiktok.com/@washingtonpost/video/7548000000000000000',
      text: 'The Supreme Court struck down…',
      authorMeta: { name: 'washingtonpost', privateAccount: false, verified: true, video: 4210, fans: 1_800_000 },
    }], 'washingtonpost')
    expect(outcome.status).toBe('readable')
    expect(outcome.detail.followersCount).toBe(1_800_000)
  })

  it('reads a missing handle as not_found', () => {
    // MEASURED: `{ error: 'This profile/hashtag does not exist.' }`
    const outcome = parseTikTokCheckRows(
      [{ input: 'zqx9notarealtiktok7731a', error: 'This profile/hashtag does not exist.' }],
      'zqx9notarealtiktok7731a',
    )
    expect(outcome.status).toBe('not_found')
  })

  it('will NOT call an account private on the strength of the note alone', () => {
    /**
     * The actor's own wording is *"Profile has no videos (or is behind a login wall)"* — it cannot
     * separate the two. MEASURED on `@variety`, which came back with that note and
     * `privateAccount: false`: a public account with nothing posted.
     *
     * Reporting that as "private" would be a claim about somebody's account we cannot support —
     * the same standard ENG-597 held for Instagram, where `postsCount: 0` on a private profile
     * forced `private` to be tested first.
     */
    const publicAndEmpty = parseTikTokCheckRows([{
      input: 'variety',
      note: 'Profile has no videos (or is behind a login wall)',
      authorMeta: { name: 'variety', privateAccount: false, video: 0, fans: 7 },
    }], 'variety')
    expect(publicAndEmpty.status).toBe('no_posts')

    const genuinelyPrivate = parseTikTokCheckRows([{
      input: 'someone',
      note: 'Profile has no videos (or is behind a login wall)',
      authorMeta: { name: 'someone', privateAccount: true, video: 0, fans: 4210 },
    }], 'someone')
    expect(genuinelyPrivate.status).toBe('private')
  })

  it('claims neither when the profile flag is missing', () => {
    // No `privateAccount` key: we genuinely cannot tell empty from private, so we say so instead of
    // picking whichever sentence reads better.
    const outcome = parseTikTokCheckRows([{
      input: 'someone',
      note: 'Profile has no videos (or is behind a login wall)',
      authorMeta: { name: 'someone' },
    }], 'someone')
    expect(outcome.status).toBe('unreadable')
    if (outcome.status === 'unreadable') {
      expect(outcome.reason).toMatch(/private or empty/i)
    }
  })

  it('refuses to classify an error slug it has never seen', () => {
    const outcome = parseTikTokCheckRows([{ error: 'Rate limited, try later' }], 'x')
    expect(outcome.status).toBe('unreadable')
  })

  it('does not let an empty dataset pass as readable', () => {
    expect(parseTikTokCheckRows([], 'x').status).toBe('unreadable')
    expect(parseTikTokCheckRows([null, 'nope'], 'x').status).toBe('unreadable')
  })

  it('needs a real post row, not merely a profile, to say readable', () => {
    // An `authorMeta`-only row proves the account exists; it does not prove we can read what it
    // posted, which is the question being asked.
    const outcome = parseTikTokCheckRows(
      [{ authorMeta: { name: 'someone', privateAccount: false, video: 12, fans: 900 } }],
      'someone',
    )
    expect(outcome.status).not.toBe('readable')
  })
})
