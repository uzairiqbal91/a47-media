// @vitest-environment node
/** ENG-1288 (V12 M2) — a morning clip's clean area, from the bands its watch saw. */
import { describe, expect, it } from 'vitest'
import { framingForBox } from '../compose-kit-page'
import { cleanFromBands, wordsContent } from '../morning-kit'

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

describe('ENG-1442 — a clip\'s burned-in words are never framed out of its box', () => {
  // Staging, 19 Oct: reel 728152e7 (@lovindubai, 720×1280) in a style with a landscape video box showed
  // only a band around the faces; its captions at 0.37–0.83 of the height were cut off.
  const captions = [
    { kind: 'captions' as const, top: 0.66, bottom: 0.82 },
    { kind: 'captions' as const, top: 0.43, bottom: 0.52 },
    { kind: 'captions' as const, top: 0.37, bottom: 0.43 },
    { kind: 'captions' as const, top: 0.68, bottom: 0.83 },
  ]
  const faces = [{ top: 0.11, bottom: 0.33, kind: 'face' as const }, { top: 0.5, bottom: 0.82, kind: 'text' as const }]
  const landscape = { width: 1080, height: 608 }

  it('a tall clip showing captions keeps them in view: whole, on a blurred copy, when the box cannot hold them', () => {
    const clip = cleanFromBands(720, 1280, captions, faces)
    expect(clip.content).toEqual({ x: 0, y: Math.round(0.11 * 1280), width: 720, height: Math.round(0.83 * 1280) - Math.round(0.11 * 1280) })
    expect(framingForBox(clip, landscape).fit).toBe('blur')
    // A box that holds them still fills.
    expect(framingForBox(clip, { width: 1080, height: 1920 }).fit).toBe('fill')
  })

  it('its own subtitles count too; rows not known keep the whole clip; no words: it fills as before', () => {
    expect(cleanFromBands(720, 1280, [], [], [{ top: 0.8, bottom: 0.9 }]).content).toEqual({ x: 0, y: 1024, width: 720, height: 128 })
    expect(cleanFromBands(720, 1280, [], [], null).content).toEqual({ x: 0, y: 0, width: 720, height: 1280 })
    const plain = cleanFromBands(720, 1280, [{ kind: 'outlet_logo', top: 0.02, bottom: 0.08 }], faces)
    expect(plain).not.toHaveProperty('content')
    expect(framingForBox(plain, landscape).fit).toBe('fill')
    expect(wordsContent({ x: 0, y: 0, width: 720, height: 1280 }, [], [], undefined, 1280)).toBeNull()
  })

  it('a watermark band is never cropped into a caption beside it: the crop stops at the caption', () => {
    const clip = cleanFromBands(720, 1280, [{ kind: 'watermark', top: 0, bottom: 0.2 }, { kind: 'captions', top: 0.15, bottom: 0.25 }], [])
    expect(clip.clean.y).toBe(Math.round(0.15 * 1280))
    expect(clip.content).toMatchObject({ y: Math.round(0.15 * 1280) })
    // Its own subtitles likewise, at the bottom.
    expect(cleanFromBands(720, 1280, [{ kind: 'outlet_logo', top: 0.8, bottom: 1 }], [], [{ top: 0.78, bottom: 0.9 }]).clean).toMatchObject({ y: 0, height: Math.round(0.9 * 1280) })
    // No words beside it: cropped as before.
    expect(cleanFromBands(720, 1280, [{ kind: 'watermark', top: 0, bottom: 0.2 }], []).clean.y).toBe(256)
    // Its own subtitles at rows not known (a montage): nothing is cropped off, and all of it is what matters.
    const unknown = cleanFromBands(720, 1280, [{ kind: 'watermark', top: 0, bottom: 0.2 }], [], null)
    expect(unknown.clean).toEqual({ x: 0, y: 0, width: 720, height: 1280 })
    expect(unknown.content).toEqual({ x: 0, y: 0, width: 720, height: 1280 })
  })
})
