import { describe, expect, it } from 'vitest'

import {
  actorLabel,
  changeSentence,
  fieldLabel,
  valueLabel,
  OFF_LIMITS_LABELS_COMPLETE,
} from '../routine-history-copy'
import type { RoutineChangeEntry } from '../routine-history'

/**
 * ENG-560 — the history's wording.
 *
 * The wording lives here rather than in the database on purpose (see the module docblock), so these
 * tests are what stop a rename from silently changing what an old row appears to say.
 */

function entry(patch: Partial<RoutineChangeEntry> = {}): RoutineChangeEntry {
  return {
    id: 'e1',
    eventType: 'setting_changed',
    field: 'deadline_time',
    before: '11:00:00',
    after: '12:00:00',
    actorKind: 'human',
    actorName: 'Andre',
    createdAt: '2026-09-07T05:00:00.000Z',
    ...patch,
  }
}

describe('every off-limits topic has a label', () => {
  it('is keyed off OFF_LIMITS_KEYS, so a fifth class fails here rather than leaking a column name', () => {
    expect(OFF_LIMITS_LABELS_COMPLETE).toBe(true)
  })
})

describe('changeSentence says what it was as well as what it is', () => {
  it('reads as a sentence, with both values', () => {
    expect(changeSentence(entry())).toBe(
      'Deadline to answer the card: was 11:00, now 12:00.',
    )
  })

  it('names the off-limits topic, not the column', () => {
    expect(
      changeSentence(entry({ field: 'off_limits.war_conflict', before: true, after: false })),
    ).toBe('Off limits — war and conflict: was on, now off.')
  })

  it('ENG-1007 — says the silence answer in the setup screen\'s words, not the stored code', () => {
    expect(
      changeSentence(entry({ field: 'deadline_silence_action', before: 'publish', after: 'hold' })),
    ).toBe('If nobody approves by the deadline: was post it, now don’t post it.')
  })

  it('describes a creation without inventing a field', () => {
    expect(changeSentence(entry({ eventType: 'routine_created', field: null }))).toBe(
      'The newsroom routine was set up.',
    )
  })
})

describe('valueLabel', () => {
  it('drops the seconds Postgres adds to a time', () => {
    expect(valueLabel('08:30:00')).toBe('08:30')
  })

  it('renders a missing value as "nothing", never the word null', () => {
    expect(valueLabel(null)).toBe('nothing')
  })

  it('joins a list of times', () => {
    expect(valueLabel(['13:00:00', '17:00:00'])).toBe('13:00, 17:00')
  })

  it('counts a list of accounts instead of printing their permission notes', () => {
    const accounts = [
      { handle: '@a47news', permission_note: 'DM from the owner, 4 Sept' },
      { handle: '@other', permission_note: 'signed release' },
    ]
    expect(valueLabel(accounts)).toBe('2 accounts')
    expect(valueLabel(accounts)).not.toContain('DM from the owner')
  })

  it('says none for an emptied list', () => {
    expect(valueLabel([])).toBe('none')
  })
})

describe('an unlabelled setting still renders', () => {
  it('falls back to its own name rather than vanishing from the history', () => {
    expect(fieldLabel('some_new_setting')).toBe('Some new setting')
    expect(fieldLabel('off_limits.a_fifth_class')).toBe('A fifth class')
  })
})

describe('actorLabel', () => {
  it('names the person', () => {
    expect(actorLabel(entry())).toBe('Andre')
  })

  it('is honest when the account is gone rather than blaming the system', () => {
    expect(actorLabel(entry({ actorName: null }))).toBe(
      'Someone who no longer has an account',
    )
  })

  it('says Automatic for a system write', () => {
    expect(actorLabel(entry({ actorKind: 'system', actorName: null }))).toBe('Automatic')
  })
})

describe('the watch-list label does not claim a footage licence (ENG-597)', () => {
  /**
   * Found on production, 2026-09-10. Adding `@variety` — `read_for_ideas: true`,
   * `clips_allowed: false` — wrote *"Instagram accounts we may use clips from: was none, now 1
   * account"* into the change history. That is a §8 licence claim about a licence nobody granted,
   * recorded in the one place a client cannot correct it.
   *
   * The label predates ENG-557's split of watching from licensing and was never revisited. The
   * same false claim was caught in the review sentences under ENG-596; this copy was the half
   * nothing tested.
   */
  it('names the column for what it now is — the watch list', () => {
    expect(fieldLabel('cleared_footage_accounts')).toBe('Accounts we watch')
  })

  it('never words a watch-list change as permission to use clips', () => {
    const label = fieldLabel('cleared_footage_accounts')
    expect(label).not.toMatch(/clip|licence|license|permission|footage/i)
  })

  it('names no single platform — the column holds both', () => {
    // ENG-598: TikTok rows live in this column now, so "Instagram accounts we watch: was 4, now 5"
    // records the wrong site. Second wrong thing this one label has written to the trail.
    expect(fieldLabel('cleared_footage_accounts')).not.toMatch(/instagram|tiktok/i)
  })

  it('ENG-641 — the audience columns have labels, and a region reads as its name, not its code', () => {
    expect(fieldLabel('audience_label')).toBe('Who the newsroom writes for')
    expect(fieldLabel('audience_region')).toBe('Where the readers are')
    expect(
      changeSentence({
        id: 'e1',
        eventType: 'setting_changed',
        field: 'audience_region',
        before: null,
        after: 'UK',
        actorKind: 'human',
        actorName: 'Andre',
        createdAt: '2026-09-14T12:00:00.000Z',
      } as never),
    ).toBe('Where the readers are: was nothing, now United Kingdom.')
  })
})

describe('ENG-1034 — a "repost videos" flip names the account', () => {
  const account = (handle: string, repost: boolean) => ({ handle, read_for_ideas: true, clips_allowed: false, repost_videos: repost, has_permission_note: false })

  it('turning one off reads as that account, not as a count', () => {
    const line = changeSentence(entry({
      field: 'cleared_footage_accounts',
      before: [account('@a', true), account('@b', true)],
      after: [account('@a', true), account('@b', false)],
    }))
    expect(line).toBe('Reposting videos from @b on Instagram: turned off.')
  })

  it('turning it back on is said too', () => {
    const line = changeSentence(entry({ field: 'cleared_footage_accounts', before: [account('@b', false)], after: [account('@b', true)] }))
    expect(line).toBe('Reposting videos from @b on Instagram: turned back on.')
  })

  it('an added account and a flip in one save keep the count and name the flip', () => {
    const line = changeSentence(entry({
      field: 'cleared_footage_accounts',
      before: [account('@a', true)],
      after: [account('@a', false), account('@c', true)],
    }))
    expect(line).toBe('Accounts we watch: was 1 account, now 2 accounts. Reposting videos from @a on Instagram: turned off.')
  })
})

describe('ENG-1034 review — the same handle on two platforms', () => {
  const acct = (handle: string, platform: string, repost: boolean) => ({ handle, platform, repost_videos: repost })
  it('an added account next to an IG/TikTok pair invents no flip', () => {
    const line = changeSentence(entry({
      field: 'cleared_footage_accounts',
      before: [acct('@v', 'instagram', true), acct('@v', 'tiktok', false)],
      after: [acct('@v', 'instagram', true), acct('@v', 'tiktok', false), acct('@new', 'instagram', true)],
    }))
    expect(line).toBe('Accounts we watch: was 2 accounts, now 3 accounts.')
  })
  it('a flip on the TikTok one names TikTok', () => {
    const line = changeSentence(entry({
      field: 'cleared_footage_accounts',
      before: [acct('@v', 'instagram', true), acct('@v', 'tiktok', true)],
      after: [acct('@v', 'instagram', true), acct('@v', 'tiktok', false)],
    }))
    expect(line).toBe('Reposting videos from @v on TikTok: turned off.')
  })
})
