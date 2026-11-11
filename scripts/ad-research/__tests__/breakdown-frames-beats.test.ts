import { describe, expect, it } from 'vitest'

import { beatContext, framePath, frameTimeSec, withBeatContext } from '../breakdown-recipe.mjs'

// ENG-2019: frames are cut from the middle of each shot, and each beat carries what was shown,
// said and written inside it. Both are free (no model call).

const recipe = {
  kind: 'video',
  lengthSeconds: 14.4,
  shots: [
    { n: 1, startSec: 0, endSec: 1.17 },
    { n: 2, startSec: 1.17, endSec: 2.07 },
    { n: 3, startSec: 2.07, endSec: 9.83 },
    { n: 4, startSec: 9.83, endSec: 14.4 },
  ],
  transcript: [
    { startSec: 0, endSec: 2, text: 'These are the gliders.' },
    { startSec: 5.4, endSec: 9.8, text: 'Machine washable.' },
    { startSec: 11.2, endSec: 14.3, text: 'Shop now.' },
  ],
  onScreenText: [
    { startSec: 0, endSec: 14.4, text: 'logo' },
    { startSec: 0, endSec: 2, text: 'These are the gliders' },
    { startSec: 14.4, endSec: 14.4, text: 'end card' },
  ],
  structure: {
    beats: [
      { job: 'hook', startSec: 0, endSec: 2.1, said: ['stale'] },
      { job: 'demo', startSec: 2.1, endSec: 9.8 },
      { job: 'cta', startSec: 9.8, endSec: 14.4 },
    ],
  },
  ourVersion: { hook: 'Meet my new pair.' },
}

describe('frames', () => {
  it('cuts each frame at the middle of its shot', () => {
    expect(frameTimeSec({ startSec: 0, endSec: 1.17 })).toBe(0.59)
    expect(frameTimeSec({ startSec: 2, endSec: 2 })).toBe(2)
    expect(frameTimeSec({})).toBe(0)
  })

  it('stores frames under frames/<ad id>/<shot>.jpg', () => {
    expect(framePath('abc', 3)).toBe('frames/abc/3.jpg')
  })
})

describe('beatContext', () => {
  it('puts each shot, spoken line and on-screen text in its beats', () => {
    const [hook, demo, cta] = beatContext(recipe)
    expect(hook).toEqual({ job: 'hook', startSec: 0, endSec: 2.1, shots: [1, 2], said: ['These are the gliders.'], onScreen: ['logo', 'These are the gliders'] })
    // Shot 3's middle (5.95 s) is in the demo beat; a line belongs to the beat it starts in.
    expect(demo.shots).toEqual([3])
    expect(demo.said).toEqual(['Machine washable.'])
    // Text shown across the whole ad is in every beat; text at the very end is in the last.
    expect(demo.onScreen).toEqual(['logo'])
    expect(cta.shots).toEqual([4])
    expect(cta.said).toEqual(['Shop now.'])
    expect(cta.onScreen).toEqual(['logo', 'end card'])
  })

  it('gives beats with no timings (stills) empty lists', () => {
    const [b] = beatContext({ kind: 'still', structure: { beats: [{ job: 'cta', startSec: null, endSec: null }] } })
    expect(b).toEqual({ job: 'cta', startSec: null, endSec: null, shots: [], said: [], onScreen: [] })
  })

  it('changes only structure.beats', () => {
    const next = withBeatContext(recipe)
    expect(next.ourVersion).toBe(recipe.ourVersion)
    expect(next.shots).toBe(recipe.shots)
    expect(next.structure.beats).toHaveLength(3)
    expect(recipe.structure.beats[0].said).toEqual(['stale'])
  })
})
