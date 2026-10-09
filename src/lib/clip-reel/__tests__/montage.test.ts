// @vitest-environment node
/**
 * ENG-1176 — a montage: 2 to 5 clips of one story, at most 60 s, time shared fairly, cuts on sentence
 * ends, every clip on one canvas, and the layout keeps every clip's faces and text clear.
 */
import { describe, expect, it } from 'vitest'

import { montageCanvas, montageFilter, montageKeepClear, montageLogoCorners, placeOnCanvas, planMontageCuts } from '../montage'

const clip = (start: number, end: number, sentenceEnds: number[] = []) => ({ window: { startSeconds: start, endSeconds: end }, sentenceEnds })
const portrait = { width: 1080, height: 1920, crop: null }
const landscape = { width: 1920, height: 1080, crop: null }

describe('planMontageCuts', () => {
  it('clips that fit in the limit keep their whole windows', () => {
    expect(planMontageCuts([clip(2, 20), clip(0, 15)], 60)).toEqual([{ start: 2, end: 20 }, { start: 0, end: 15 }])
  })

  it('over the limit: a short clip keeps all of it, the long ones share the rest', () => {
    const cuts = planMontageCuts([clip(0, 40), clip(5, 15), clip(0, 50)], 60)
    expect(cuts).toEqual([{ start: 0, end: 25 }, { start: 5, end: 15 }, { start: 0, end: 25 }])
    expect(cuts.reduce((sum, c) => sum + c.end - c.start, 0)).toBeLessThanOrEqual(60)
  })

  it('a cut ends on a sentence end when one is close, never after its share', () => {
    expect(planMontageCuts([clip(0, 40, [12, 18.5, 31]), clip(0, 40)], 40)[0]).toEqual({ start: 0, end: 18.5 })
    // A sentence end far before the share is not worth losing most of the clip for.
    expect(planMontageCuts([clip(0, 40, [5]), clip(0, 40)], 40)[0]).toEqual({ start: 0, end: 20 })
  })

  it('a style with a shorter limit makes a shorter montage', () => {
    const cuts = planMontageCuts([clip(0, 30), clip(0, 30), clip(0, 30)], 30)
    expect(cuts.every((c) => c.end - c.start === 10)).toBe(true)
  })
})

describe('the canvas', () => {
  it('portrait unless most clips are landscape; a tie is portrait', () => {
    expect(montageCanvas([portrait, landscape])).toEqual({ width: 1080, height: 1920 })
    expect(montageCanvas([landscape, landscape, portrait])).toEqual({ width: 1920, height: 1080 })
    // A wide clip with its captions cropped off counts by what it shows.
    expect(montageCanvas([{ width: 1080, height: 1350, crop: { top: 0, bottom: 0.3 } }, landscape])).toEqual({ width: 1920, height: 1080 })
  })

  it('a clip near the canvas shape fills it; any other is shown whole on black', () => {
    expect(placeOnCanvas({ width: 720, height: 1280, crop: null }, { width: 1080, height: 1920 })).toMatchObject({ fill: true })
    const centred = placeOnCanvas(landscape, { width: 1080, height: 1920 })
    expect(centred.fill).toBe(false)
    expect(centred.scaledHeight).toBeCloseTo(607.5)
    expect(centred.top).toBeCloseTo(656.25)
  })

  it("every clip's faces and text are kept clear, moved to where they sit on the canvas", () => {
    const bands = montageKeepClear([
      { ...portrait, keepClear: [{ top: 0.1, bottom: 0.2, kind: 'face' as const }] },
      { ...landscape, keepClear: [{ top: 0, bottom: 0.5, kind: 'text' as const }] },
    ], { width: 1080, height: 1920 })
    expect(bands[0]).toEqual({ top: 0.1, bottom: 0.2, kind: 'face' })
    expect(bands[1].kind).toBe('text')
    expect(bands[1].top).toBeCloseTo(656.25 / 1920)
    expect(bands[1].bottom).toBeCloseTo((656.25 + 303.75) / 1920)
  })

  it("a creator's logo corner counts only from a clip that fills the canvas", () => {
    expect(montageLogoCorners([
      { ...portrait, ownLogoCorners: ['top_left'] },
      { ...landscape, ownLogoCorners: ['bottom_right'] },
    ], { width: 1080, height: 1920 })).toEqual(['top_left'])
  })
})

describe('montageFilter', () => {
  it('crops a cluttered clip, fits each to the canvas, and joins pictures and sound', () => {
    const filter = montageFilter([portrait, { ...landscape, crop: { top: 0.1, bottom: 0 } }], { width: 1080, height: 1920 })
    expect(filter).toContain('[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920')
    expect(filter).toContain('[1:v]crop=iw:trunc(ih*0.9000/2)*2:0:trunc(ih*0.1000/2)*2,scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920')
    expect(filter).toContain('[1:a]aresample=48000')
    expect(filter.endsWith('[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]')).toBe(true)
  })
})
