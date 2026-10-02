/**
 * ENG-1006 — `pickApprovalLine`: which stories the card may call approved, and how.
 */
import { describe, it, expect } from 'vitest'

import { pickApprovalLine, statusLine } from '../today-copy'
import { item, plan, routine } from './today-fixtures'

const silence = plan({ status: 'executing', confirmation_kind: 'silence', confirmed_at: '2026-09-05T05:45:47.000Z' })
const human = plan({ status: 'completed', confirmation_kind: 'human', confirmed_at: '2026-09-05T05:12:00.000Z' })

describe('pickApprovalLine', () => {
  it('says "automatically" for a silence lock and names the person for a human one', () => {
    const kept = item({ id: 'a', decision: 'keep', auto_approved: true, execution_status: 'published' })
    expect(pickApprovalLine(kept, silence, null)).toBe('Approved automatically at 09:45.')
    expect(pickApprovalLine(kept, human, 'Amna')).toBe('Approved by Amna at 09:12.')
    expect(pickApprovalLine(kept, human, null)).toBe('Approved by someone on the team at 09:12.')
  })

  it('credits a person’s Keep on a day the deadline locked', () => {
    const kept = item({ id: 'a', decision: 'keep', decided_by: 'u1', auto_approved: false, execution_status: 'queued' })
    expect(pickApprovalLine(kept, silence, null)).toBe('Kept, then approved automatically at 09:45.')
  })

  it('keeps calling a piece approved when a later check held it at its slot', () => {
    const held = item({ id: 'a', decision: 'keep', auto_approved: true, execution_status: 'held', held_reason: 'no_connection' })
    expect(pickApprovalLine(held, silence, null)).toBe('Approved automatically at 09:45.')
  })

  it('never calls a story approved when the deadline held it instead', () => {
    for (const reason of ['risk_flagged_on_silence', 'silence_cap', 'checks_need_review', 'own_copy_claims_need_review', 'compliance_approval_required']) {
      const held = item({ id: 'a', decision: 'keep', auto_approved: true, execution_status: 'held', held_reason: reason })
      expect(pickApprovalLine(held, silence, null)).toBeNull()
    }
  })

  it('says nothing for a dropped, swapped-out, stopped or still-open story', () => {
    expect(pickApprovalLine(item({ id: 'a', decision: 'drop', execution_status: 'cancelled' }), human, 'Amna')).toBeNull()
    expect(pickApprovalLine(item({ id: 'a', decision: 'swap', execution_status: 'cancelled' }), human, 'Amna')).toBeNull()
    expect(pickApprovalLine(item({ id: 'a', decision: 'keep', execution_status: 'cancelled' }), human, 'Amna')).toBeNull()
    expect(pickApprovalLine(item({ id: 'a', kind: 'backup', execution_status: 'queued' }), human, 'Amna')).toBeNull()
    expect(pickApprovalLine(item({ id: 'a' }), plan(), null)).toBeNull()
  })
})

describe('statusLine after the deadline', () => {
  it('says the day was approved automatically, not that it "went out"', () => {
    const line = statusLine({ plan: silence, routine: routine(), preview: null, confirmedByName: null, historical: false })
    expect(line).toBe('Approved automatically at 09:45 — nobody confirmed it by the deadline.')
  })
})
