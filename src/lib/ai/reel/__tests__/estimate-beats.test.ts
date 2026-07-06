import { describe, expect, it } from 'vitest'

import { estimateBeats } from '@/lib/ai/reel/estimate-beats'

describe('estimateBeats', () => {
  it('splits into sentence beats that tile 0 → totalDuration', () => {
    const beats = estimateBeats('Wait. These funds lost money. It was the worst day.', 30)
    expect(beats).toHaveLength(3)
    expect(beats[0].startS).toBe(0)
    expect(beats.at(-1)!.endS).toBe(30)
    // contiguous
    beats.reduce((prevEnd, b) => { expect(b.startS).toBe(prevEnd); return b.endS }, 0)
  })

  it('allocates duration proportional to word count', () => {
    // "a b c d e f" (6 words) vs "g h" (2 words) over 8s → 6s / 2s
    const beats = estimateBeats('a b c d e f. g h.', 8)
    expect(beats[0].endS).toBeCloseTo(6, 5)
    expect(beats.at(-1)!.endS).toBe(8)
  })

  it('carries the spoken text on each beat', () => {
    const beats = estimateBeats('Hook line here. Payoff line.', 10)
    expect(beats[0].voText).toBe('Hook line here.')
    expect(beats[1].voText).toBe('Payoff line.')
  })

  it('returns [] for empty script or non-positive duration', () => {
    expect(estimateBeats('', 10)).toEqual([])
    expect(estimateBeats('Hi.', 0)).toEqual([])
  })
})
