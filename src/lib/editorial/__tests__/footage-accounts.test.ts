/**
 * ENG-538 — the cleared-footage list, which is the one routine column replaced wholesale.
 *
 * Everything here is about a single failure mode: whatever the settings form ends up holding IS the
 * new list, so any read on the way to a write that answers "nothing" for a list that is not empty
 * deletes a workspace's §8 licence records with a green tick.
 *
 * The first version of this read was `clearedFootageAccountsSchema.safeParse(stored)` with `[]` on
 * failure. `readStoredFootageAccounts` exists because that is exactly the shape described above.
 */
import { describe, it, expect } from 'vitest'

import {
  normalizeFootageHandle,
  readStoredFootageAccounts,
  stampClearedFootageAccounts,
} from '../footage-accounts'
import { clearedFootageAccountSchema } from '../types'

const ACTOR = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const NOW = new Date('2026-09-06T09:00:00.000Z')

const GOOD = {
  platform: 'instagram' as const,
  handle: '@dubaifoodie',
  permission_note: 'written agreement, 12 Aug',
  read_for_ideas: true,
  clips_allowed: true,
  repost_videos: true,
  added_by: OTHER,
  added_at: '2026-08-12T00:00:00.000Z',
}

describe('normalizeFootageHandle', () => {
  it('reduces the three ways a client types one account to one string', () => {
    expect(normalizeFootageHandle('@DubaiFoodie')).toBe('@dubaifoodie')
    expect(normalizeFootageHandle('dubaifoodie')).toBe('@dubaifoodie')
    expect(normalizeFootageHandle('https://www.instagram.com/dubaifoodie/')).toBe('@dubaifoodie')
    expect(normalizeFootageHandle('https://www.tiktok.com/@variety')).toBe('@variety')
    expect(normalizeFootageHandle('https://m.tiktok.com/@variety/')).toBe('@variety')
  })

  it('answers empty for nothing, so a blank row is dropped rather than stored as "@"', () => {
    expect(normalizeFootageHandle('  ')).toBe('')
    expect(normalizeFootageHandle('@')).toBe('')
  })
})

describe('readStoredFootageAccounts', () => {
  it('returns a well-formed list unchanged', () => {
    // ENG-1034 — the switch reads as ON for an entry stored before it existed.
    expect(readStoredFootageAccounts([GOOD])).toEqual([{ ...GOOD, repost_videos: true }])
  })

  it('answers empty for a value that is not a list, rather than throwing', () => {
    expect(readStoredFootageAccounts(null)).toEqual([])
    expect(readStoredFootageAccounts('not a list')).toEqual([])
    expect(readStoredFootageAccounts(undefined)).toEqual([])
  })

  it('KEEPS an entry whose stamp the strict schema rejects — this is the data-loss guard', () => {
    // A non-RFC-4122 `added_by` (a legacy value, a seeded id, a v1 uuid) fails
    // `clearedFootageAccountSchema`. Under a whole-list parse the client's other accounts would
    // vanish from the form and be deleted by the next save.
    const legacy = { ...GOOD, added_by: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' }
    expect(clearedFootageAccountSchema.safeParse(legacy).success).toBe(false)

    const read = readStoredFootageAccounts([legacy, { ...GOOD, handle: '@second' }])
    expect(read).toHaveLength(2)
    expect(read[0].handle).toBe('@dubaifoodie')
    expect(read[0].permission_note).toBe('written agreement, 12 Aug')
    expect(read[1].handle).toBe('@second')
  })

  it('nulls the stamp it could not read rather than claiming somebody vouched for it', () => {
    const read = readStoredFootageAccounts([{ ...GOOD, added_by: 'not-a-uuid' }])
    expect(read[0].added_by).toBeNull()
    // The date is kept: it is a plain string and still says when the claim was made.
    expect(read[0].added_at).toBe('2026-08-12T00:00:00.000Z')
  })

  it('drops an entry with no handle at all, because there is nothing to keep', () => {
    expect(readStoredFootageAccounts([{ permission_note: 'orphan' }, 'garbage', 7])).toEqual([])
  })
})

describe('stampClearedFootageAccounts', () => {
  it('stamps a NEW account with the verified actor and the current time', () => {
    const out = stampClearedFootageAccounts(
      [{ handle: '@new', permission_note: 'DM on 3 Sep' }],
      [],
      ACTOR,
      NOW,
    )
    expect(out).toEqual([
      {
        platform: 'instagram',
        handle: '@new',
        permission_note: 'DM on 3 Sep',
        // ENG-557 — a form that sends neither tick gets both, which is what this list meant before
        // the ticks existed. Defaulting `clips_allowed` to false here would refuse a licence the
        // client just recorded a note for.
        read_for_ideas: true,
        clips_allowed: true,
        // ENG-1034 — a new account starts ON, with no stamp: nobody changed anything.
        repost_videos: true,
        repost_videos_changed_by: null,
        added_by: ACTOR,
        added_at: NOW.toISOString(),
      },
    ])
  })

  it('KEEPS the original stamp on an account that was already cleared', () => {
    // Re-saving the interview must not rewrite the licence record to whoever opened the settings.
    const out = stampClearedFootageAccounts(
      [{ handle: '@dubaifoodie', permission_note: 'written agreement, 12 Aug' }],
      [GOOD],
      ACTOR,
      NOW,
    )
    expect(out[0].added_by).toBe(OTHER)
    expect(out[0].added_at).toBe('2026-08-12T00:00:00.000Z')
  })

  it('matches a prior stamp through the handle’s spelling', () => {
    const out = stampClearedFootageAccounts(
      [{ handle: 'https://instagram.com/DubaiFoodie' }],
      [GOOD],
      ACTOR,
      NOW,
    )
    expect(out[0].handle).toBe('@dubaifoodie')
    expect(out[0].added_by).toBe(OTHER)
  })

  it('does NOT promote a salvaged unknown stamp to the current actor', () => {
    // `added_by: null` means "we no longer have a valid record of who". Filling that in with
    // whoever pressed save would turn a gap in the record into a false claim about a real person.
    const salvaged = readStoredFootageAccounts([{ ...GOOD, added_by: 'not-a-uuid' }])
    const out = stampClearedFootageAccounts([{ handle: '@dubaifoodie' }], salvaged, ACTOR, NOW)
    expect(out[0].added_by).toBeNull()
  })

  it('de-duplicates the same account typed three ways, keeping the first', () => {
    const out = stampClearedFootageAccounts(
      [
        { handle: '@x', permission_note: 'first' },
        { handle: 'X', permission_note: 'second' },
        { handle: 'https://instagram.com/x/', permission_note: 'third' },
      ],
      [],
      ACTOR,
      NOW,
    )
    expect(out).toHaveLength(1)
    expect(out[0].permission_note).toBe('first')
  })

  it('keeps Instagram and TikTok rows with the same handle as two accounts', () => {
    // ENG-598 / PR #866 review: `@variety` is Variety magazine on Instagram and an unrelated
    // person on TikTok. Keying stamp on handle alone dropped one of them on every save.
    const ig = {
      ...GOOD,
      handle: '@variety',
      permission_note: 'magazine',
      added_by: OTHER,
      added_at: '2026-08-12T00:00:00.000Z',
    }
    const tt = {
      ...GOOD,
      platform: 'tiktok' as const,
      handle: '@variety',
      permission_note: 'tiktok creator',
      added_by: ACTOR,
      added_at: '2026-09-10T00:00:00.000Z',
    }

    const stamped = stampClearedFootageAccounts(
      [
        { handle: '@variety', platform: 'instagram', permission_note: 'magazine' },
        { handle: '@variety', platform: 'tiktok', permission_note: 'tiktok creator' },
      ],
      [ig, tt],
      ACTOR,
      NOW,
    )
    expect(stamped).toHaveLength(2)
    expect(stamped[0]).toMatchObject({
      platform: 'instagram',
      handle: '@variety',
      added_by: OTHER,
      added_at: '2026-08-12T00:00:00.000Z',
    })
    expect(stamped[1]).toMatchObject({
      platform: 'tiktok',
      handle: '@variety',
      added_by: ACTOR,
      added_at: '2026-09-10T00:00:00.000Z',
    })

    const read = readStoredFootageAccounts(stamped)
    expect(read).toEqual(stamped)

    const restamped = stampClearedFootageAccounts(
      read,
      read,
      ACTOR,
      new Date('2026-09-11T00:00:00.000Z'),
    )
    expect(restamped).toEqual(stamped)
  })

  it('does not let a TikTok prior stamp an Instagram row with the same handle', () => {
    const tiktokPrior = { ...GOOD, platform: 'tiktok' as const, handle: '@variety' }
    const out = stampClearedFootageAccounts(
      [{ handle: '@variety', platform: 'instagram' }],
      [tiktokPrior],
      ACTOR,
      NOW,
    )
    expect(out).toHaveLength(1)
    expect(out[0].platform).toBe('instagram')
    expect(out[0].added_by).toBe(ACTOR)
    expect(out[0].added_at).toBe(NOW.toISOString())
  })

  it('still de-duplicates the same platform and handle typed twice', () => {
    const out = stampClearedFootageAccounts(
      [
        { handle: '@x', platform: 'tiktok', permission_note: 'first' },
        { handle: 'https://www.tiktok.com/@x', platform: 'tiktok', permission_note: 'second' },
      ],
      [],
      ACTOR,
      NOW,
    )
    expect(out).toHaveLength(1)
    expect(out[0].platform).toBe('tiktok')
    expect(out[0].permission_note).toBe('first')
  })

  it('drops a blank handle rather than storing an account nobody can match footage to', () => {
    expect(stampClearedFootageAccounts([{ handle: '   ' }], [], ACTOR, NOW)).toEqual([])
  })

  it('produces a list the routine patch schema accepts', () => {
    // The store re-validates on the way in, so a stamp this function can produce and the schema
    // refuses would be a 500 on a completed interview.
    const out = stampClearedFootageAccounts(
      [{ handle: '@new', permission_note: 'DM' }],
      readStoredFootageAccounts([{ ...GOOD, added_by: 'not-a-uuid' }]),
      ACTOR,
      NOW,
    )
    for (const account of out) {
      expect(clearedFootageAccountSchema.safeParse(account).success).toBe(true)
    }
  })
})

describe('ENG-1034 — the "repost videos" switch', () => {
  it('starts ON for every account, including one whose old "clips" mark was off (start fresh)', () => {
    // A row stored before the switch existed: no `repost_videos` key at all.
    const { repost_videos: _absent, ...legacy } = GOOD
    void _absent
    const stored = readStoredFootageAccounts([{ ...legacy, clips_allowed: false }])
    expect(stored[0].repost_videos).toBe(true)
    expect(clearedFootageAccountSchema.parse({ handle: '@x' }).repost_videos).toBe(true)
  })

  it('a flip OFF is stamped with who and when, from the verified actor', () => {
    const stored = readStoredFootageAccounts([GOOD])
    const [account] = stampClearedFootageAccounts([{ handle: '@dubaifoodie', platform: 'instagram', repost_videos: false }], stored, ACTOR, NOW)
    expect(account).toMatchObject({ repost_videos: false, repost_videos_changed_by: ACTOR, repost_videos_changed_at: NOW.toISOString() })
  })

  it('an unrelated save keeps the switch and its stamp; a save that does not mention it keeps it too', () => {
    const off = { ...GOOD, repost_videos: false, repost_videos_changed_by: OTHER, repost_videos_changed_at: '2026-10-01T00:00:00.000Z' }
    const stored = readStoredFootageAccounts([off])
    const [same] = stampClearedFootageAccounts([{ handle: '@dubaifoodie', platform: 'instagram', repost_videos: false }], stored, ACTOR, NOW)
    expect(same).toMatchObject({ repost_videos: false, repost_videos_changed_by: OTHER, repost_videos_changed_at: '2026-10-01T00:00:00.000Z' })
    const [silent] = stampClearedFootageAccounts([{ handle: '@dubaifoodie', platform: 'instagram' }], stored, ACTOR, NOW)
    expect(silent.repost_videos).toBe(false)
  })

  it('a new account starts ON with no stamp — nobody changed anything', () => {
    const [account] = stampClearedFootageAccounts([{ handle: '@new', platform: 'tiktok' }], [], ACTOR, NOW)
    expect(account).toMatchObject({ repost_videos: true, repost_videos_changed_by: null })
  })

  it('the old clips mark and its note are left exactly as stored', () => {
    const stored = readStoredFootageAccounts([GOOD])
    const [account] = stampClearedFootageAccounts([{ handle: '@dubaifoodie', platform: 'instagram', permission_note: GOOD.permission_note, clips_allowed: true, repost_videos: false }], stored, ACTOR, NOW)
    expect(account).toMatchObject({ clips_allowed: true, permission_note: GOOD.permission_note })
  })
})
