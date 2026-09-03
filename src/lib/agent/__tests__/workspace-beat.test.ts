/**
 * ENG-482 follow-up — reading the beat out of a House Lens payload.
 *
 * The shape matters and is not uniform in production: a lens version's `json_payload` stores
 * `topics_covered` as an ARRAY (`["technology","business"]` — verified on the preview workspace),
 * while an onboarding interview answer stores the same field as a STRING. Both are live, so both
 * are read rather than one being assumed.
 */
import { describe, expect, it } from 'vitest'

import { BEAT_MAX_CHARS, beatFromLensPayload } from '../workspace-beat'

describe('beatFromLensPayload', () => {
  it('reads the array shape a lens version actually stores', () => {
    expect(beatFromLensPayload({ topics_covered: ['technology', 'business'] }))
      .toBe('technology, business')
  })

  it('reads the string shape an interview answer stores', () => {
    expect(beatFromLensPayload({ topics_covered: 'UAE banking and fintech regulation' }))
      .toBe('UAE banking and fintech regulation')
  })

  it('folds in the audience when there is one', () => {
    expect(beatFromLensPayload({
      topics_covered: ['technology', 'business'],
      target_audience: 'Engineers and operators',
    })).toBe('technology, business — for Engineers and operators')
  })

  /**
   * An audience is not a beat. A workspace that said who it writes for but never what it covers has
   * not declared a beat, and steering a scan from the audience alone would produce exactly the
   * vague result this whole change removes.
   */
  it('returns null when the workspace never said what it covers', () => {
    expect(beatFromLensPayload({ target_audience: 'Engineers' })).toBeNull()
    expect(beatFromLensPayload({ topics_covered: [] })).toBeNull()
    expect(beatFromLensPayload({ topics_covered: '   ' })).toBeNull()
    expect(beatFromLensPayload({})).toBeNull()
    expect(beatFromLensPayload(null)).toBeNull()
    expect(beatFromLensPayload(undefined)).toBeNull()
  })

  it('ignores non-string members rather than rendering them', () => {
    expect(beatFromLensPayload({ topics_covered: ['tech', 42, null, 'business'] }))
      .toBe('tech, business')
  })

  it('caps the beat — it rides in a prompt, so it is a phrase not a document', () => {
    const long = Array.from({ length: 200 }, (_, i) => `topic${i}`)
    const beat = beatFromLensPayload({ topics_covered: long })

    expect(beat).not.toBeNull()
    expect(beat!.length).toBeLessThanOrEqual(BEAT_MAX_CHARS)
  })
})
