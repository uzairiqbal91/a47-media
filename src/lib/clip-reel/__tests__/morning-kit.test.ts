// @vitest-environment node
/** ENG-1288 (V12 M2) — a morning clip's clean area, from the bands its watch saw. */
import { describe, expect, it } from 'vitest'
import { cleanFromBands } from '../morning-kit'

describe('cleanFromBands', () => {
  it('crops captions off the bottom and a logo bar off the top, keeping the face in view', () => {
    const got = cleanFromBands(1080, 1920, [{ top: 0.8, bottom: 0.9 }, { top: 0, bottom: 0.08 }], [{ top: 0.2, bottom: 0.4, kind: 'face' }])
    expect(got.clean).toEqual({ x: 0, y: 154, width: 1080, height: 1382 })
    expect(got.focus).toEqual({ x: 540, y: 576 })
  })

  it('ignores a band across the middle, and uses the whole frame when too little is left', () => {
    expect(cleanFromBands(1920, 1080, [{ top: 0.45, bottom: 0.55 }], []).clean).toEqual({ x: 0, y: 0, width: 1920, height: 1080 })
    const tight = cleanFromBands(1920, 1080, [{ top: 0, bottom: 0.33 }, { top: 0.5, bottom: 1 }], [])
    expect(tight.clean).toEqual({ x: 0, y: 0, width: 1920, height: 1080 })
    expect(tight.focus).toEqual({ x: 960, y: 486 })
  })

  it('keeps the focus inside the clean area', () => {
    const got = cleanFromBands(1000, 1000, [{ top: 0.7, bottom: 1 }], [{ top: 0.8, bottom: 0.95, kind: 'face' }])
    expect(got.focus.y).toBe(700)
  })
})

describe('ENG-1322 — a wide clip is shown whole, a tall one fills', () => {
  it('marks only a wide clip\'s clean area as content; the creator\'s own graphics are never cropped around', () => {
    expect(cleanFromBands(1920, 1080, [], []).content).toEqual({ x: 0, y: 0, width: 1920, height: 1080 })
    expect(cleanFromBands(1080, 1920, [], [])).not.toHaveProperty('content')
    expect(cleanFromBands(1080, 1920, [{ kind: 'graphic', top: 0.85, bottom: 0.95 }], []).clean.height).toBe(1920)
    // ENG-1442 (Andre, 19 Oct) — captions burned in are not cropped around either; another outlet's logo is.
    expect(cleanFromBands(1080, 1920, [{ kind: 'captions', top: 0.85, bottom: 0.95 }], []).clean.height).toBe(1920)
    expect(cleanFromBands(1080, 1920, [{ kind: 'outlet_logo', top: 0.85, bottom: 0.95 }], []).clean.height).toBeLessThan(1920)
  })
})
