/**
 * ENG-1504 (C12) — what reviewers said worked when approving, as a "keep doing" block kept apart from
 * the lessons learned from rejections.
 */
import { describe, expect, it, vi } from 'vitest'

import { APPROVAL_NOTES_HEADING, approvalNotesBlock, cleanApprovalNote, deliverApprovalNotes } from '../approval-notes'

describe('cleanApprovalNote', () => {
  it('trims, single-spaces and caps a note; nothing for an empty or non-text one', () => {
    expect(cleanApprovalNote('  Great   hook\n on slide 1 ')).toBe('Great hook on slide 1')
    expect(cleanApprovalNote('x'.repeat(900))).toHaveLength(500)
    expect(cleanApprovalNote('   ')).toBeNull()
    expect(cleanApprovalNote(42)).toBeNull()
  })
})

describe('approvalNotesBlock', () => {
  it('a heading, the rule that it never overrides the guideline or the lessons, then one line per note', () => {
    const block = approvalNotesBlock([{ note: 'Worked: photos.', reviewedAt: '2026-10-21T04:00:00Z' }, { note: 'Clear numbers.', reviewedAt: null }])!
    expect(block.startsWith(APPROVAL_NOTES_HEADING)).toBe(true)
    expect(block).toContain('Keep doing these. They never override')
    expect(block).toContain('- 21 Oct: Worked: photos.')
    expect(block).toContain('- Earlier: Clear numbers.')
    expect(approvalNotesBlock([])).toBeNull()
  })
})

describe('deliverApprovalNotes', () => {
  function client(result: { data: unknown; error: unknown }) {
    const query = { select: vi.fn(() => query), eq: vi.fn(() => query), not: vi.fn(() => query), order: vi.fn(() => query), limit: vi.fn(async () => result) }
    return { client: { from: vi.fn(() => query) } as never, query }
  }

  it('reads this workspace\'s newest notes', async () => {
    const fake = client({ data: [{ approval_note: 'Worked: copy.', reviewed_at: '2026-10-21T04:00:00Z' }], error: null })
    const out = await deliverApprovalNotes(fake.client, 'ws-1')
    expect(fake.query.eq).toHaveBeenCalledWith('client_workspace_id', 'ws-1')
    expect(fake.query.limit).toHaveBeenCalledWith(8)
    expect(out).toMatchObject({ ok: true, count: 1 })
    expect(out.block).toContain('Worked: copy.')
  })

  it('a failed read is "could not be read", never "none"', async () => {
    const fake = client({ data: null, error: { message: 'boom' } })
    expect(await deliverApprovalNotes(fake.client, 'ws-1')).toEqual({ ok: false, block: null, count: 0 })
  })
})
