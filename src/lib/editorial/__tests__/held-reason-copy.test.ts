import { describe, expect, it } from 'vitest'

import { heldSentence, executionSentence } from '@/components/workspace/today/today-copy'
import { heldReasonPhrase, heldSentences } from '@/components/workspace/today/weekly-review-copy'
import { HELD_REASON_COPY, heldReasonCopy } from '@/lib/editorial/held-reason-copy'
import { heldLine } from '@/lib/editorial/sweep/sweep-copy'
import { HELD_REASONS, PUBLISH_REVIEW_HOLDS, isPublishReviewHold } from '@/lib/editorial/types'

// ENG-1005 — the Today card, the bell and the weekly report read ONE map. tsc enforces the map is
// complete; these pin it at runtime too, because tsc on this machine is not a reliable gate.
describe('held reason copy', () => {
  it('has words for every held reason on every surface', () => {
    for (const reason of Object.values(HELD_REASONS)) {
      const copy = HELD_REASON_COPY[reason]
      expect(copy, reason).toBeDefined()
      expect(copy.card.trim(), reason).not.toBe('')
      expect(copy.note.trim(), reason).not.toBe('')
      expect(copy.phrase.trim(), reason).not.toBe('')
    }
    expect(Object.keys(HELD_REASON_COPY).sort()).toEqual([...Object.values(HELD_REASONS)].sort())
  })

  it('gives every publish review hold its own words — no two holds share a sentence', () => {
    for (const surface of ['card', 'note', 'phrase'] as const) {
      const said = PUBLISH_REVIEW_HOLDS.map((hold) => HELD_REASON_COPY[hold][surface])
      expect(new Set(said).size, surface).toBe(said.length)
    }
  })

  it('only the template hold mentions the template (the audit case: painted words that did not match)', () => {
    for (const hold of PUBLISH_REVIEW_HOLDS) {
      if (hold === HELD_REASONS.templateFallbackNeedsReview) continue
      const { card, note, phrase } = HELD_REASON_COPY[hold]
      expect(`${card} ${note} ${phrase}`, hold).not.toMatch(/template/i)
    }
    const item = {
      execution_status: 'held' as const,
      held_reason: HELD_REASONS.paintedWordsMismatch,
      failure_reason: null,
      slot_time: '13:00:00',
      published_at: null,
      format_delivered: 'carousel',
      format: 'carousel' as const,
    }
    expect(executionSentence(item, 'Asia/Dubai')).toBe(
      'Made, but held for you: the words painted on one slide do not match its copy. Have a look before it goes out.',
    )
  })

  it('every surface renders the same reason it was given', () => {
    expect(heldSentence(HELD_REASONS.textOnlySlideNeedsReview)).toContain('text only')
    expect(heldLine('UAE warns of fake job scams', HELD_REASONS.paintedPersonNeedsReview)).toBe(
      'UAE warns of fake job scams — one slide shows a painted photo of a person with no real photo behind it — have a look before it goes out',
    )
    expect(heldReasonPhrase(HELD_REASONS.paintedWordsCut)).toBe('words painted on one slide ran off its edge')
    // Pre-ENG-1005 wording is unchanged for the codes that already existed.
    expect(heldSentence(HELD_REASONS.noConnection)).toBe('Made, but not posted: Instagram is not connected for this client yet.')
  })

  it('still renders a code it has never heard of, and never an inherited Object key', () => {
    expect(heldReasonCopy('toString')).toBeUndefined()
    expect(heldSentence('toString')).toBe('Held: toString')
    expect(heldLine('Headline', 'constructor')).toBe('Headline — it is waiting for you')
    expect(heldSentences({ held_reasons: [{ key: 'some_new_reason', count: 2 }] } as never)[0]).toContain(
      'held because some_new_reason',
    )
  })

  it('isPublishReviewHold accepts exactly the review holds', () => {
    for (const hold of PUBLISH_REVIEW_HOLDS) expect(isPublishReviewHold(hold)).toBe(true)
    expect(isPublishReviewHold(HELD_REASONS.noConnection)).toBe(false)
    expect(isPublishReviewHold('template_fallback_review')).toBe(false)
    // ENG-2344 — finished, not looked at: the card says so and offers no "Looks right — post it".
    expect(isPublishReviewHold(HELD_REASONS.captionHasBlank)).toBe(false)
    expect(heldSentence(HELD_REASONS.captionHasBlank)).toContain('Finish the caption, then publish it.')
  })
})

describe('ENG-1356 — a rejected piece reads as rejected, never as a failure', () => {
  const base = {
    held_reason: null,
    failure_reason: null,
    slot_time: '17:00:00',
    published_at: null,
    format_delivered: 'carousel',
    format: 'carousel' as const,
  }

  it('before its slot: says it will not be posted', () => {
    expect(executionSentence({ ...base, execution_status: 'made' as const }, 'Asia/Dubai', true)).toBe(
      'Rejected. It will not be posted.',
    )
    expect(executionSentence({ ...base, execution_status: 'made' as const }, 'Asia/Dubai')).toBe('Made. Going out at 17:00.')
  })

  it('after its slot dropped it: not posted, rejected', () => {
    expect(
      executionSentence(
        { ...base, execution_status: 'cancelled' as const, failure_reason: 'rejected: The piece was rejected, so it was not posted.' },
        'Asia/Dubai',
      ),
    ).toBe('Not posted. This piece was rejected.')
  })

  it('a published piece is never relabelled', () => {
    expect(executionSentence({ ...base, execution_status: 'published' as const }, 'Asia/Dubai', true)).toBe('Published.')
  })
})
