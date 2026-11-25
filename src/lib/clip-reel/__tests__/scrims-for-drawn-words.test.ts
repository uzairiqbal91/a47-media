// @vitest-environment node
/** ENG-2347 — a reel's shade belongs to its words: none drawn, no shade; short words, a short shade. */
import { describe, expect, it } from 'vitest'

import { scrimsForDrawnWords } from '../render-kit-page'
import { fullFrameKitPage, kitPageFor } from '../video-kit'
import { videoPreset } from '../video-kit-presets'

const split = kitPageFor(videoPreset('a47_reel'), 'reel')
const full = fullFrameKitPage(split, { keepWords: true })
const twoLines = [{ slot: 0, top: 912, bottom: 1060 }]

describe('scrimsForDrawnWords', () => {
  it('draws no shade, and no fade running on from it, when the headline is left out', () => {
    expect(full.scrims).toHaveLength(2)
    expect(scrimsForDrawnWords(full, 'reel', [])).toEqual([])
    expect(scrimsForDrawnWords(split, 'reel', [])).toEqual([])
  })

  it('starts just above the words, keeps its dark edge, and the fade below is shorter', () => {
    const [shade, fade] = scrimsForDrawnWords(full, 'reel', twoLines)
    expect(shade.box.y * 1920).toBeGreaterThan(700)
    expect(shade.box.y * 1920).toBeLessThan(912)
    expect(shade.box.y + shade.box.height).toBeCloseTo(split.scrims[0].box.y + split.scrims[0].box.height, 5)
    expect(shade.opacity).toBe(split.scrims[0].opacity)
    expect(fade.box.y).toBeCloseTo(full.scrims[1].box.y, 5)
    expect(fade.box.height).toBeLessThan(full.scrims[1].box.height)
  })

  it('never grows past the style\'s own shade', () => {
    const [shade] = scrimsForDrawnWords(full, 'reel', [{ slot: 0, top: 700, bottom: 1060 }])
    expect(shade.box.y).toBeGreaterThanOrEqual(split.scrims[0].box.y)
  })

  it('keeps a shade no words sit on (subtitles, the foot of the frame), a light one, and one behind the logo', () => {
    const foot = { ...split.scrims[0], box: { x: 0, y: 0.8, width: 1, height: 0.2 } }
    expect(scrimsForDrawnWords({ ...split, scrims: [foot] }, 'reel', [])).toEqual([foot])
    const light = { ...split.scrims[0], opacity: 0.5 }
    expect(scrimsForDrawnWords({ ...split, scrims: [light] }, 'reel', twoLines)).toEqual([light])
    const logoPage = { ...split, logo: { ...split.logo!, box: { x: 0.08, y: 0.4, width: 0.14, height: 0.08 } } }
    expect(scrimsForDrawnWords(logoPage, 'reel', [])).toEqual(split.scrims)
  })

  it('leaves carousels alone', () => {
    expect(scrimsForDrawnWords(split, 'carousel', [])).toEqual(split.scrims)
  })
})
