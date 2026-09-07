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
  added_by: OTHER,
  added_at: '2026-08-12T00:00:00.000Z',
}

describe('normalizeFootageHandle', () => {
  it('reduces the three ways a client types one account to one string', () => {
    expect(normalizeFootageHandle('@DubaiFoodie')).toBe('@dubaifoodie')
    expect(normalizeFootageHandle('dubaifoodie')).toBe('@dubaifoodie')
    expect(normalizeFootageHandle('https://www.instagram.com/dubaifoodie/')).toBe('@dubaifoodie')
  })

  it('answers empty for nothing, so a blank row is dropped rather than stored as "@"', () => {
    expect(normalizeFootageHandle('  ')).toBe('')
    expect(normalizeFootageHandle('@')).toBe('')
  })
})

describe('readStoredFootageAccounts', () => {
  it('returns a well-formed list unchanged', () => {
    expect(readStoredFootageAccounts([GOOD])).toEqual([GOOD])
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
