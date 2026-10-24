import { describe, expect, it } from 'vitest'
import { parseTrack } from '@/lib/video-reframe/reframe-look'

describe('parseTrack', () => {
  it('reads boxes as centres, on either scale, and nulls for missing frames', () => {
    const track = parseTrack(
      { frames: [{ t: 0, box: { left: 0.4, top: 0.1, right: 0.6, bottom: 0.3 } }, { t: 1, box: null }, { t: 2, box: { left: 100, top: 0, right: 300, bottom: 200 } }] },
      [0, 1, 2],
    )
    expect(track?.[0]).toEqual({ t: 0, x: 0.5, y: 0.2 })
    expect(track?.[1]).toEqual({ t: 1, x: null, y: null })
    expect(track?.[2].x).toBeCloseTo(0.2)
  })
  it('is null for a reply that is not a track', () => {
    expect(parseTrack({ nope: true }, [0])).toBeNull()
  })
})
