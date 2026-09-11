/**
 * ENG-597 (ENG-594 U3) — `parseAccountCheckRow`.
 *
 * Every row shape below is a VERBATIM measurement from the live actor on 2026-09-10
 * (`apify/instagram-scraper`, `resultsType: 'details'`, six handles, $0.0115 total). They are not
 * invented fixtures, which matters: the whole reason this parser exists in this shape is that two
 * of these payloads do something no reasonable person would have guessed.
 *
 * @see the module docblock in `instagram-account-check.ts` for the full measurement table.
 */
import { describe, expect, it } from 'vitest'

import { parseAccountCheckRow } from '../instagram-account-check'

describe('parseAccountCheckRow', () => {
  it('reads a public account with posts as readable', () => {
    // MEASURED: zuck, 2026-09-10.
    const outcome = parseAccountCheckRow(
      { username: 'zuck', private: false, verified: true, postsCount: 440, followersCount: 17154401 },
      'zuck',
    )
    expect(outcome.status).toBe('readable')
    expect(outcome.detail.postsCount).toBe(440)
  })

  it('reads a missing handle as not_found rather than as silence', () => {
    // MEASURED: 'a', 2026-09-10. The row EXISTS — this is the discovery the unit rests on. The
    // posts reader drops it (no url, no caption), which is why a typo has always looked exactly
    // like an account that had nothing to say.
    const outcome = parseAccountCheckRow(
      {
        url: 'https://www.instagram.com/a/',
        username: 'a',
        error: 'not_found',
        errorDescription: 'Post does not exist',
      },
      'a',
    )
    expect(outcome.status).toBe('not_found')
    expect(outcome.detail.error).toBe('not_found')
  })

  it('reads a private account as private, NOT as having posted nothing', () => {
    // MEASURED: 'test', 2026-09-10 — 195,795 followers and `postsCount: 0`.
    //
    // This is the ordering bug the probe caught. A private account reports zero posts while plainly
    // holding thousands, so a parser that tested `postsCount` first would tell every private
    // account's owner that they had not posted anything. `private` is tested first, and this test
    // is what keeps it that way.
    const outcome = parseAccountCheckRow(
      { username: 'test', private: true, verified: true, postsCount: 0, followersCount: 195795 },
      'test',
    )
    expect(outcome.status).toBe('private')
  })

  it('reads a public account with zero posts as no_posts', () => {
    // MEASURED: 'privateaccount' (public, despite the name), 2026-09-10.
    const outcome = parseAccountCheckRow(
      { username: 'privateaccount', private: false, verified: false, postsCount: 0, followersCount: 1161 },
      'privateaccount',
    )
    expect(outcome.status).toBe('no_posts')
  })

  it('refuses to classify an error slug it has never seen', () => {
    // Only `not_found` has been observed. Mapping an unknown slug onto one of the named states
    // would put a specific, wrong claim about somebody's account in front of a client;
    // `unreadable` claims nothing.
    const outcome = parseAccountCheckRow(
      { username: 'x', error: 'rate_limited', errorDescription: 'Too many requests' },
      'x',
    )
    expect(outcome.status).toBe('unreadable')
    if (outcome.status === 'unreadable') expect(outcome.reason).toBe('Too many requests')
  })

  it('does not let an unrecognised payload pass as readable', () => {
    // The one direction this must never fail in. A row with no error and no username is not a
    // profile, and treating it as one would add an unchecked handle wearing a "Checked" badge.
    expect(parseAccountCheckRow({ somethingElse: true }, 'x').status).toBe('unreadable')
    expect(parseAccountCheckRow(null, 'x').status).toBe('unreadable')
    expect(parseAccountCheckRow('not an object', 'x').status).toBe('unreadable')
  })

  it('treats a missing `private` field as not private rather than as private', () => {
    // `private` absent is not `private: true`. An actor response that stopped carrying the field
    // must not silently reclassify every public account as unreadable — the posts count still
    // answers the question, and `readable` here is checked against `postsCount`, not against a
    // guess about the missing key.
    const outcome = parseAccountCheckRow({ username: 'someone', postsCount: 12 }, 'someone')
    expect(outcome.status).toBe('readable')
  })
})
