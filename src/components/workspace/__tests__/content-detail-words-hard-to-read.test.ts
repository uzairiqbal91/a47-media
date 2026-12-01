/**
 * ENG-2509 — a whole-slide render's review listed no slide codes, so a cover flagged hard to read was approved without
 * anyone seeing the flag (production, Low Light `fe65de1b`). The warning now stands beside Approve.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

import { wordsHardToReadWarning } from '@/components/workspace/ContentDetailPanel'

describe('wordsHardToReadWarning', () => {
  it('names the cover, a slide, or both', () => {
    expect(wordsHardToReadWarning(['html_fallback', 'cover_words_hard_to_read'])).toMatch(/^Some words on the cover are hard to read/)
    expect(wordsHardToReadWarning(['slide_words_hard_to_read'])).toMatch(/^Some words on one slide are hard to read/)
    expect(wordsHardToReadWarning(['cover_words_hard_to_read', 'slide_words_hard_to_read'])).toMatch(/^Some words on the cover and another slide/)
  })

  it('says nothing when no words were measured hard to read', () => {
    expect(wordsHardToReadWarning(['html_fallback', 'photo_placed_in_template'])).toBeNull()
    expect(wordsHardToReadWarning(undefined)).toBeNull()
  })
})
