import { describe, expect, it } from 'vitest'

import { assertValidReelSpec } from '@/lib/ai/reel/reel-spec-core'
import type { BrollShot, ReelSpec } from '@/lib/ai/reel/reel-models'

const shot = (): BrollShot => ({ prompt: 'a clean cutaway', shotSize: 'MS', angle: 'eye', shotType: 'cutaway', movement: 'static' })

// A valid assembled spec: 3 contiguous segments, ugc_ad A/B kinds.
const VALID: ReelSpec = {
  reelFormat: 'ugc_ad',
  segments: [
    { kind: 'aroll', vinRole: 'open_loop', startSec: 0, endSec: 4, captionText: 'Hook line.' },
    { kind: 'broll', vinRole: 'credibility', startSec: 4, endSec: 10, captionText: 'Proof line.', brollShot: shot(), overlay: { kind: 'stat', text: '2.5 hrs', emphasisText: '2.5' } },
    { kind: 'aroll', vinRole: 'payoff', startSec: 10, endSec: 15, captionText: 'CTA line.' },
  ],
}

describe('assertValidReelSpec', () => {
  it('accepts a well-formed spec and strips to a clean copy', () => {
    const out = assertValidReelSpec(VALID, 'ugc_ad')
    expect(out.segments).toHaveLength(3)
    expect(out.segments[1].overlay?.emphasisText).toBe('2.5')
  })

  it('strips unknown client-injected fields', () => {
    const dirty = { ...VALID, segments: VALID.segments.map(s => ({ ...s, credit_cost: 9999, hacked: true })) }
    const out = assertValidReelSpec(dirty, 'ugc_ad')
    expect((out.segments[0] as unknown as Record<string, unknown>).credit_cost).toBeUndefined()
    expect((out.segments[0] as unknown as Record<string, unknown>).hacked).toBeUndefined()
  })

  it('rejects a format mismatch', () => {
    expect(() => assertValidReelSpec(VALID, 'faceless')).toThrow(/format does not match/)
  })

  it('rejects an empty segment list', () => {
    expect(() => assertValidReelSpec({ reelFormat: 'ugc_ad', segments: [] }, 'ugc_ad')).toThrow(/no segments/)
  })

  it('rejects a b-roll segment missing its shot', () => {
    const bad = { reelFormat: 'ugc_ad', segments: [{ kind: 'broll', vinRole: 'credibility', startSec: 0, endSec: 5, captionText: 'x' }] }
    expect(() => assertValidReelSpec(bad, 'ugc_ad')).toThrow(/brollShot/)
  })

  it('rejects an overlapping / non-monotonic timeline', () => {
    const overlap = {
      reelFormat: 'ugc_ad',
      segments: [
        { kind: 'aroll', vinRole: 'open_loop', startSec: 0, endSec: 6, captionText: 'a' },
        { kind: 'aroll', vinRole: 'payoff', startSec: 4, endSec: 9, captionText: 'b' }, // starts before prev end
      ],
    }
    expect(() => assertValidReelSpec(overlap, 'ugc_ad')).toThrow(/overlap|out of order/)
  })

  it('rejects a non-object', () => {
    expect(() => assertValidReelSpec(null, 'ugc_ad')).toThrow(/not an object/)
  })
})
