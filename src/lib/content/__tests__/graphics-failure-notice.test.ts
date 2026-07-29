/**
 * What a person actually reads when a graphic gives up.
 *
 * The first real production failure (2026-07-26) told an operator:
 *
 *   "I couldn't produce that graphic — the image render failed after 3 attempts.
 *    Reason: infographic upload failed: The object exceeded the maximum allowed size"
 *
 * Which object? What size? What now? The raw reason still belongs on the run and the card, where
 * whoever debugs it will look — but not in a sentence addressed to someone who just wants their
 * picture.
 */
import { describe, it, expect } from 'vitest'
import { operatorFailureNotice } from '@/lib/content/graphics-queue'

describe('operatorFailureNotice', () => {
  it('turns the storage-size refusal into something actionable', () => {
    const notice = operatorFailureNotice('infographic upload failed: The object exceeded the maximum allowed size', 1)

    expect(notice).toMatch(/too large to store/i)
    // Names the cause the operator can actually influence…
    expect(notice).toMatch(/busy, high-contrast/i)
    // …and does not leak the vendor's phrasing into the chat.
    expect(notice).not.toMatch(/maximum allowed size/i)
  })

  it('explains a content-safety refusal and what usually clears it', () => {
    const notice = operatorFailureNotice('The image provider declined this infographic on content-safety grounds.', 1)
    expect(notice).toMatch(/content-safety/i)
    expect(notice).toMatch(/rephras/i)
  })

  it('tells the operator a timeout is worth simply retrying', () => {
    const notice = operatorFailureNotice('graphic render exceeded the route deadline', 3)
    expect(notice).toMatch(/ran out of time/i)
    expect(notice).toMatch(/retry often/i)
  })

  it('keeps the raw reason for an UNRECOGNISED cause rather than inventing a friendly lie', () => {
    const notice = operatorFailureNotice('ECONNRESET talking to the render host', 2)
    // A vague-but-honest message beats a confident wrong one, and an unmapped cause is exactly
    // where the detail is worth something.
    expect(notice).toContain('ECONNRESET talking to the render host')
    expect(notice).toMatch(/2 attempts/)
  })

  it('always tells the operator the copy survived and where to retry', () => {
    for (const reason of [
      'The object exceeded the maximum allowed size',
      'declined on content-safety grounds',
      'exceeded the route deadline',
      'something nobody has seen before',
    ]) {
      const notice = operatorFailureNotice(reason, 1)
      expect(notice).toMatch(/copy and caption are saved/i)
      expect(notice).toMatch(/retry the image from the card/i)
    }
  })

  it('gets the singular/plural of the attempt count right', () => {
    expect(operatorFailureNotice('ECONNRESET', 1)).toMatch(/1 attempt\b/)
    expect(operatorFailureNotice('ECONNRESET', 3)).toMatch(/3 attempts\b/)
  })
})
