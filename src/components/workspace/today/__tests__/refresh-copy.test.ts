/**
 * ENG-1072 — what the card says about a refresh, and when it offers the button (Andre, 6 Oct 2026).
 */
import { describe, expect, it } from 'vitest'

import { countHeldForNoApproval, pickApprovalLine, refreshButtonState, refreshNote, statusLine } from '../today-copy'
import { item, plan } from './today-fixtures'

const NOW = new Date('2026-09-07T12:00:00.000Z')
const base = { timezone: 'Asia/Dubai', refreshing_since: null, context: {} }

describe('refreshNote', () => {
  it('says it is running while the lock is fresh', () => {
    expect(refreshNote({ ...base, refreshing_since: '2026-09-07T11:59:00.000Z' }, NOW)).toMatch(/^Refreshing/)
  })
  it('says nothing new, from when, and that it did not count', () => {
    const context = { last_refresh: { at: '2026-09-07T11:57:00.000Z', outcome: 'nothing_new', since: '2026-09-07T04:30:00.000Z' } }
    expect(refreshNote({ ...base, context }, NOW)).toBe(
      'Nothing new since 08:30 — your card is unchanged. That refresh did not count towards today’s two.',
    )
  })
  it('says what a refresh brought', () => {
    const context = { last_refresh: { at: '2026-09-07T11:57:00.000Z', outcome: 'refreshed', since: '2026-09-07T04:30:00.000Z', new: 2, replaced: 1 } }
    expect(refreshNote({ ...base, context }, NOW)).toBe('Refreshed at 15:57: 2 new stories to approve, 1 replaced.')
  })
  it('a refresh that did not finish says nothing changed', () => {
    const context = { last_refresh: { at: '2026-09-07T11:57:00.000Z', outcome: 'failed', since: '2026-09-07T04:30:00.000Z' } }
    expect(refreshNote({ ...base, context }, NOW)).toMatch(/did not finish/)
  })
  it('an old outcome is not repeated all day', () => {
    const context = { last_refresh: { at: '2026-09-07T06:00:00.000Z', outcome: 'nothing_new', since: '2026-09-07T04:30:00.000Z' } }
    expect(refreshNote({ ...base, context }, NOW)).toBeNull()
  })
})

describe('refreshButtonState', () => {
  const live = { status: 'confirmed' as const, proposed_at: '2026-09-07T04:40:00.000Z', context: {}, refreshing_since: null }
  const as = (viewerIsStaff: boolean) => ({ historical: false, routineActive: true, viewerIsStaff, now: NOW })
  it('an owner sees how many are left, and none left disables it', () => {
    expect(refreshButtonState(live, as(false))).toEqual({ show: true, disabled: false, left: '2 refreshes left today' })
    expect(refreshButtonState({ ...live, context: { owner_refreshes: 1 } }, as(false)).left).toBe('1 refresh left today')
    expect(refreshButtonState({ ...live, context: { owner_refreshes: 2 } }, as(false))).toMatchObject({ disabled: true, left: 'No refreshes left today' })
  })
  it('staff are not limited', () => {
    expect(refreshButtonState({ ...live, context: { owner_refreshes: 2 } }, as(true))).toEqual({ show: true, disabled: false, left: null })
  })
  it('not on a past card, a paused routine, a card still being made, or a morning that never finished', () => {
    expect(refreshButtonState(live, { ...as(false), historical: true }).show).toBe(false)
    expect(refreshButtonState(live, { ...as(false), routineActive: false }).show).toBe(false)
    expect(refreshButtonState({ ...live, status: 'planning' }, as(false)).show).toBe(false)
    expect(refreshButtonState({ ...live, status: 'failed', proposed_at: null }, as(false)).show).toBe(false)
  })
  it('disabled while one runs', () => {
    expect(refreshButtonState({ ...live, refreshing_since: '2026-09-07T11:59:00.000Z' }, as(true)).disabled).toBe(true)
  })
})

describe('pickApprovalLine — a refreshed story', () => {
  const silence = plan({ status: 'executing', confirmation_kind: 'silence', confirmed_at: '2026-09-05T05:45:47.000Z' })
  it('is the person’s own approval, never "automatically"', () => {
    const approved = item({ id: 'a', decision: 'keep', decided_by: 'u1', auto_approved: false, execution_status: 'queued', material: { approved_after_refresh_at: '2026-09-05T12:00:00.000Z' } })
    expect(pickApprovalLine(approved, silence, null)).toBe('Approved after the refresh.')
  })
  it('ENG-1131 — a backup approved in place of an unreadable story says so', () => {
    const approved = item({ id: 'a', decision: 'keep', decided_by: 'u1', auto_approved: false, execution_status: 'queued', material: { approved_after_refresh_at: '2026-09-05T12:00:00.000Z', replaces_unreadable: { item_id: 'x', headline: 'X', url: 'https://a.example', at: '2026-09-05T11:00:00.000Z' } } as never })
    expect(pickApprovalLine(approved, silence, null)).toBe('Approved as a replacement.')
  })
  it('is not called approved while it waits', () => {
    const waiting = item({ id: 'a', execution_status: 'held', held_reason: 'refresh_awaiting_approval' })
    expect(pickApprovalLine(waiting, silence, null)).toBeNull()
  })
})

describe('ENG-1075 — the status line after a refresh', () => {
  const routine = { status: 'active' as const, deadline_time: '11:00:00', timezone: 'Asia/Dubai', pause_reason: null, deadline_silence_action: 'publish' }
  const proposed = plan({ status: 'proposed' })
  const base = { plan: proposed, routine, confirmedByName: null, historical: false, heldForNoApproval: 0 }

  it('says what is waiting instead of "0 pieces go out"', () => {
    expect(statusLine({ ...base, preview: { willPublish: 0, willHold: 0 }, awaitingRefreshApproval: 2 }))
      .toBe('2 new stories from your refresh wait for you to approve them — nothing goes out on its own.')
    expect(statusLine({ ...base, preview: { willPublish: 0, willHold: 0 }, awaitingRefreshApproval: 1 }))
      .toBe('1 new story from your refresh waits for you to approve it — nothing goes out on its own.')
  })

  it('adds the waiting stories beside what the deadline would send', () => {
    expect(statusLine({ ...base, preview: { willPublish: 2, willHold: 0 }, awaitingRefreshApproval: 1 }))
      .toBe('Do nothing by 11:00 and 2 pieces go out as proposed. 1 new story from your refresh waits for you to approve it.')
  })

  it('a card with no refresh reads exactly as before', () => {
    expect(statusLine({ ...base, preview: { willPublish: 3, willHold: 0 } })).toBe('Do nothing by 11:00 and 3 pieces go out as proposed.')
    expect(statusLine({ ...base, preview: { willPublish: 0, willHold: 0 } })).toBe('Do nothing by 11:00 and 0 pieces go out as proposed.')
  })
})

describe('ENG-1075 — production check (6 Oct): a refresh on a held "don\'t post it" card', () => {
  const routine = { status: 'active' as const, deadline_time: '11:00:00', timezone: 'Asia/Kuala_Lumpur', pause_reason: null, deadline_silence_action: 'hold' }
  const locked = plan({ status: 'executing', confirmation_kind: 'silence', confirmed_at: '2026-10-06T04:56:00.000Z', deadline_at: '2026-10-06T03:00:00.000Z', timezone: 'Asia/Kuala_Lumpur' })

  it('still says Held once the refresh replaced the held picks — never "approved automatically"', () => {
    const items = [
      item({ id: 'a', execution_status: 'cancelled', decision: 'drop', auto_approved: false, material: { replaced_by_refresh_at: '2026-10-06T05:47:00.000Z', replaced_held_reason: 'no_approval' } as never }),
      item({ id: 'b', execution_status: 'held', held_reason: 'refresh_awaiting_approval', auto_approved: false }),
    ]
    const line = statusLine({ plan: locked, routine, preview: null, confirmedByName: null, historical: false, heldForNoApproval: countHeldForNoApproval(items), awaitingRefreshApproval: 1 })
    expect(line).toBe('Held — nobody approved by 11:00, and this routine is set not to post without approval. 1 new story from your refresh waits for you to approve it.')
  })

  it('ENG-1131 — names a waiting backup that replaces an unreadable story, apart from refreshed ones', () => {
    const items = [item({ id: 'a', execution_status: 'held', held_reason: 'no_approval', auto_approved: false })]
    expect(statusLine({ plan: locked, routine, preview: null, confirmedByName: null, historical: false, heldForNoApproval: countHeldForNoApproval(items), awaitingReplacementApproval: 1 }))
      .toBe('Held — nobody approved by 11:00, and this routine is set not to post without approval. 1 backup replacing a story we couldn’t open waits for you to approve it.')
    expect(statusLine({ plan: locked, routine, preview: null, confirmedByName: null, historical: false, heldForNoApproval: countHeldForNoApproval(items), awaitingRefreshApproval: 2, awaitingReplacementApproval: 2 }))
      .toBe('Held — nobody approved by 11:00, and this routine is set not to post without approval. 2 new stories from your refresh wait for you to approve them; 2 backups replacing stories we couldn’t open wait for you to approve them.')
  })

  it('a card approved by a person names the waiting refreshed stories too', () => {
    const human = plan({ status: 'executing', confirmation_kind: 'human', confirmed_at: '2026-10-06T02:00:00.000Z', timezone: 'Asia/Kuala_Lumpur' })
    expect(statusLine({ plan: human, routine, preview: null, confirmedByName: 'Amna', historical: false, heldForNoApproval: 0, awaitingRefreshApproval: 2 }))
      .toBe('Approved by Amna at 10:00. 2 new stories from your refresh wait for you to approve them.')
  })
})
