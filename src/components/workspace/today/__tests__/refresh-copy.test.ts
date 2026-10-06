/**
 * ENG-1072 — what the card says about a refresh, and when it offers the button (Andre, 6 Oct 2026).
 */
import { describe, expect, it } from 'vitest'

import { pickApprovalLine, refreshButtonState, refreshNote } from '../today-copy'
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
  it('is not called approved while it waits', () => {
    const waiting = item({ id: 'a', execution_status: 'held', held_reason: 'refresh_awaiting_approval' })
    expect(pickApprovalLine(waiting, silence, null)).toBeNull()
  })
})
