// @vitest-environment node
/**
 * ENG-1176 — a montage: 2 to 5 clips of one story, at most 60 s, time shared fairly, cuts on sentence
 * ends, every clip on one canvas, and the layout keeps every clip's faces and text clear.
 */
import { describe, expect, it } from 'vitest'

import { joinMontageArgs, montageCanvas, montageClutter, montageFilter, montageKeepClear, montageLogoCorners, placeOnCanvas, planMontageCuts } from '../montage'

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
    // ENG-1322 — a clip that does not fill the canvas sits whole on a blurred copy of itself (was black bars).
    expect(filter).toContain('[1:v]crop=iw:trunc(ih*0.9000/2)*2:0:trunc(ih*0.1000/2)*2,null[mc1];[mc1]split[mg1f][mg1g]')
    expect(filter).toContain('[mg1bg][mg1fg]overlay=(W-w)/2:(H-h)/2[mo1]')
    expect(filter).not.toContain('pad=')
    expect(filter).toContain('[1:a]aresample=48000')
    expect(filter.endsWith('[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]')).toBe(true)
  })
})

describe('ENG-1200 — every clip\'s clutter on the montage (for the cover clean-up)', () => {
  const canvas = { width: 1080, height: 1920 }
  it('moved onto the joined timeline and the canvas; outside its cut, or cropped off, it is gone', () => {
    const items = montageClutter([
      { width: 1080, height: 1920, crop: null, clutter: [{ kind: 'captions', top: 0.1, bottom: 0.15, from_seconds: 4, to_seconds: 8 }] },
      { width: 1080, height: 1920, crop: { top: 0.2, bottom: 0 }, clutter: [
        { kind: 'outlet_logo', top: 0.05, bottom: 0.1, from_seconds: null, to_seconds: null },
        { kind: 'watermark', top: 0.8, bottom: 0.9, from_seconds: 30, to_seconds: 40 },
        { kind: 'captions', top: 0.6, bottom: 0.7, from_seconds: 12, to_seconds: 14 },
      ] },
    ], [{ start: 2, end: 12 }, { start: 10, end: 20 }], canvas)
    // Clip 1 runs 0–10 on the joined timeline: its caption at 4–8 s of the clip is 2–6 s.
    expect(items[0]).toMatchObject({ kind: 'captions', top: 0.1, bottom: 0.15, from_seconds: 2, to_seconds: 6 })
    // Clip 2 runs 10–20: the logo was cropped off; the watermark shows after its cut; its caption at 12–14 s is 12–14 on the joined timeline.
    expect(items).toHaveLength(2)
    expect(items[1]).toMatchObject({ kind: 'captions', from_seconds: 12, to_seconds: 14 })
  })
})

describe('joinMontageArgs', () => {
  const onDisk = { window: { startSeconds: 0, endSeconds: 10 }, sentenceEnds: [], keepClear: [], ownLogoCorners: [] }
  it('reads each cut only, and encodes at the cuts\' 30 fps, not ffmpeg 7\'s 25 fps default after concat (ENG-1861)', () => {
    const args = joinMontageArgs([{ ...portrait, ...onDisk, path: '/w/a.mp4' }, { ...landscape, ...onDisk, path: '/w/b.mp4' }], [{ start: 1, end: 5 }, { start: 0, end: 3 }], { width: 1080, height: 1920 }, '/w/out.mp4')
    expect(args.join(' ')).toContain('-ss 1.000 -t 4.000 -i /w/a.mp4 -ss 0.000 -t 3.000 -i /w/b.mp4')
    expect(args[args.indexOf('-filter_complex') + 1].match(/fps=30,/g)).toHaveLength(2)
    expect(args[args.indexOf('-r') + 1]).toBe('30')
    expect(args.at(-1)).toBe('/w/out.mp4')
  })
})

describe('ENG-1322 — a montage clip\'s marks are blurred on its cut\'s clock', () => {
  it('blurs before the crop and fit; clips without patches are unchanged', () => {
    const clip = { width: 1920, height: 1080, crop: null, patches: [{ left: 0.7, top: 0.85, right: 0.95, bottom: 0.95, from_seconds: 14, to_seconds: 20 }] }
    const filter = montageFilter([clip, { width: 1920, height: 1080, crop: null }], { width: 1920, height: 1080 }, [{ start: 10, end: 25 }, { start: 0, end: 8 }])
    expect(filter).toMatch(/^\[0:v\]split\[m0p0a\]\[m0p0b\]/)
    expect(filter).toMatch(/enable='between\(t,3\.50,10\.50\)'\[m0p0\];\[m0p0\]scale=/)
    expect(filter).toMatch(/;\[1:v\]scale=/)
  })
})
