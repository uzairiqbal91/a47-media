/**
 * PR #1254 review, round 2 finding 14 — the figures a copy pass cut are named for the reviewer: the
 * deck pass's and the latest render's in one list, never more than four shown by name.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

import { copyPolicyNotes } from '@/components/workspace/ContentDetailPanel'

describe('copyPolicyNotes — dropped figures', () => {
  it('names up to four, then says how many more', () => {
    expect(copyPolicyNotes({ dropped_figures: ['2022', '2023'] })).toContain('Figures cut to fit the slide: 2022, 2023.')
    expect(copyPolicyNotes({ dropped_figures: ['1', '2', '3', '4', '5', '6'] })).toContain('Figures cut to fit the slide: 1, 2, 3, 4 +2 more.')
  })

  it('joins the deck pass\'s cuts with the latest render\'s, once each', () => {
    expect(copyPolicyNotes({ dropped_figures: ['2022'], render_dropped_figures: ['2022', '418'] }))
      .toContain('Figures cut to fit the slide: 2022, 418.')
    expect(copyPolicyNotes({}).some((note) => note.startsWith('Figures cut'))).toBe(false)
  })
})
