/**
 * ENG-1036 / ENG-1037 — the reel's boxes. These pin the numbers Meta confirmed (ENG-1029) and the
 * rules Andre set on 5 Oct: the clip's shape decides the layout in every template, and our headline
 * and logo never leave the safe rectangle or cover a face or the video's own text.
 */
import { describe, expect, it } from 'vitest'

import {
  REEL_TEMPLATES,
  checkReelLayout,
  clipShapeOf,
  planReelLayout,
  type ReelLayout,
  type ReelLayoutInput,
} from '../brand-reel-layout'
import { REEL_COVER_HEADLINE_RECT, REEL_SAFE_RECT, boxBottom, boxInside } from '../reel-safe-zone'

const LOGO = { width: 180, height: 64, clearSpace: 16 }
const PORTRAIT = { sourceWidth: 1080, sourceHeight: 1920 }
const LANDSCAPE = { sourceWidth: 1920, sourceHeight: 1080 }
const SQUARE = { sourceWidth: 1080, sourceHeight: 1080 }

function plan(over: Partial<ReelLayoutInput>): ReelLayout {
  return planReelLayout({ template: 'headline_top', ...PORTRAIT, headlineHeights: [200, 150, 110], logo: LOGO, ...over })
}

describe('the safe rectangle (Meta Ads Guide, ENG-1029)', () => {
  it('is x 65–1015, y 269–1248 on 1080×1920', () => {
    expect(REEL_SAFE_RECT).toEqual({ x: 65, y: 269, width: 950, height: 979 })
    expect(boxBottom(REEL_SAFE_RECT)).toBe(1248)
    expect(REEL_COVER_HEADLINE_RECT).toEqual({ x: 65, y: 420, width: 950, height: 828 })
  })
})

describe('clip shape', () => {
  it('taller than wide is portrait; within 2% is square; else landscape', () => {
    expect(clipShapeOf(1080, 1920)).toBe('portrait')
    expect(clipShapeOf(1080, 1350)).toBe('portrait')
    expect(clipShapeOf(1080, 1080)).toBe('square')
    expect(clipShapeOf(1090, 1080)).toBe('square')
    expect(clipShapeOf(1920, 1080)).toBe('landscape')
  })
})

describe('every template × every shape passes the safe-zone check', () => {
  for (const template of REEL_TEMPLATES) {
    for (const [name, source] of Object.entries({ PORTRAIT, LANDSCAPE, SQUARE, FOUR_FIVE: { sourceWidth: 1080, sourceHeight: 1350 } })) {
      it(`${template} / ${name}`, () => {
        const layout = plan({ template, ...source })
        expect(checkReelLayout(layout)).toEqual([])
        expect(layout.headline).not.toBeNull()
        expect(boxInside(layout.headline!.box, REEL_SAFE_RECT)).toBe(true)
        if (layout.logo) expect(boxInside(layout.logo, REEL_SAFE_RECT)).toBe(true)
      })
    }
  }
})

describe('Andre\'s rule (5 Oct): the clip\'s shape decides, in every template', () => {
  it.each(REEL_TEMPLATES)('a portrait clip is FULL SCREEN in %s — template 3 included', (template) => {
    const layout = plan({ template })
    expect(layout.mode).toBe('full')
    expect(layout.video).toEqual({ x: 0, y: 0, width: 1080, height: 1920 })
    expect(layout.frame).toBeNull()
  })

  it.each(REEL_TEMPLATES)('a landscape clip is CENTRED in the safe area in %s, never in the caption strip', (template) => {
    const layout = plan({ template, ...LANDSCAPE })
    expect(layout.mode).toBe('box')
    expect(boxInside(layout.video, REEL_SAFE_RECT)).toBe(true)
    // Centred horizontally.
    expect(Math.abs(layout.video.x + layout.video.width / 2 - 540)).toBeLessThanOrEqual(2)
  })

  it('a landscape clip uses the full safe width when a short headline fits above it', () => {
    const layout = plan({ template: 'headline_top', ...LANDSCAPE, headlineHeights: [70], logo: null })
    expect(layout.video.width).toBe(950)
    expect(layout.headline!.box.y + layout.headline!.box.height).toBeLessThanOrEqual(layout.video.y)
  })

  it('a long headline above a landscape clip shrinks the clip rather than leave the cover box (settled y 420)', () => {
    const layout = plan({ template: 'headline_top', ...LANDSCAPE })
    expect(layout.headline!.box.y).toBeGreaterThanOrEqual(420)
    expect(layout.video.width).toBeLessThan(950)
    expect(checkReelLayout(layout)).toEqual([])
  })

  it('template 2 puts the strip BELOW a centred clip; templates 1 and 3 put the headline ABOVE', () => {
    expect(plan({ template: 'headline_strip', ...LANDSCAPE }).headline!.position).toBe('below_video')
    expect(plan({ template: 'headline_top', ...LANDSCAPE }).headline!.position).toBe('above_video')
    expect(plan({ template: 'brand_frame', ...LANDSCAPE }).headline!.position).toBe('above_video')
  })

  it('template 3 frames a centred clip in brand colour, inside the safe area', () => {
    const layout = plan({ template: 'brand_frame', ...LANDSCAPE })
    expect(layout.frame).not.toBeNull()
    expect(boxInside(layout.frame!, REEL_SAFE_RECT)).toBe(true)
    expect(boxInside(layout.video, layout.frame!)).toBe(true)
  })

  it('a 4:5 portrait clip is cropped to fill the screen (70% kept); a clip that would lose too much is centred', () => {
    const fourFive = plan({ sourceWidth: 1080, sourceHeight: 1350 })
    expect(fourFive.mode).toBe('full')
    expect(fourFive.pictureKept).toBeCloseTo(0.703, 2)
    // 1000×1060: filling 1080×1920 would keep under 60% of its width, so it is centred instead.
    const nearSquare = plan({ sourceWidth: 1000, sourceHeight: 1060 })
    expect(nearSquare.mode).toBe('box')
  })
})

describe('the headline stays in the cover crops', () => {
  it.each(REEL_TEMPLATES)('%s: on a portrait clip the strip sits inside y 420–1248', (template) => {
    const box = plan({ template }).headline!.box
    expect(boxInside(box, REEL_COVER_HEADLINE_RECT)).toBe(true)
  })

  it.each(REEL_TEMPLATES)('%s: on a landscape or square clip the headline is inside y 420–1248', (template) => {
    for (const source of [LANDSCAPE, SQUARE]) {
      const box = plan({ template, ...source }).headline!.box
      expect(boxInside(box, REEL_COVER_HEADLINE_RECT)).toBe(true)
    }
  })

  it('a short headline over a landscape clip sits inside Meta\'s 1:1 feed-cover square too (y ≥ 420)', () => {
    expect(plan({ ...LANDSCAPE, headlineHeights: [70], logo: null }).headline!.box.y).toBeGreaterThanOrEqual(420)
  })
})

describe('the headline never covers a face or the video\'s own text (team review, ENG-1037)', () => {
  it('template 1 prefers the upper strip, but moves down when a face is there', () => {
    expect(plan({}).headline!.position).toBe('upper')
    const moved = plan({ keepClear: [{ top: 0.2, bottom: 0.4, kind: 'face' }] })
    expect(moved.headline!.position).toBe('lower')
    expect(checkReelLayout(moved)).toEqual([])
  })

  it('template 2 prefers the lower strip, but moves up when the video has burned-in captions there', () => {
    expect(plan({ template: 'headline_strip' }).headline!.position).toBe('lower')
    const moved = plan({ template: 'headline_strip', keepClear: [{ top: 0.5, bottom: 0.66, kind: 'text' }] })
    expect(moved.headline!.position).toBe('upper')
  })

  it('shrinks the headline when only a smaller size fits between busy bands', () => {
    // Clear gap 420…600 px: only the smallest block (110 + 56 = 166 px) fits above a face at 600.
    const layout = plan({ keepClear: [{ top: 600 / 1920, bottom: 1, kind: 'face' }] })
    expect(layout.headline!.sizeIndex).toBe(2)
    expect(checkReelLayout(layout)).toEqual([])
  })

  it('ENG-1153 — no clear spot: the headline goes on a solid band over the clip\'s own text, never a face', () => {
    const layout = plan({ keepClear: [{ top: 0.2, bottom: 0.35, kind: 'face' }, { top: 0.36, bottom: 0.41, kind: 'face' }, { top: 0.42, bottom: 0.58, kind: 'text' }, { top: 0.59, bottom: 0.7, kind: 'face' }] })
    expect(layout.headline).not.toBeNull()
    expect(layout.headline!.coversClipText).toBe(true)
    expect(layout.headlineLeftOut).toBeNull()
    // Over the WHOLE caption (806–1114 on the frame), inside the cover crop, clear of every face.
    expect(layout.headline!.box.y).toBeLessThanOrEqual(806)
    expect(boxBottom(layout.headline!.box)).toBeGreaterThanOrEqual(1114)
    expect(boxBottom(layout.headline!.box)).toBeLessThanOrEqual(boxBottom(REEL_COVER_HEADLINE_RECT))
    expect(layout.headline!.box.height).toBeLessThanOrEqual(360)
    expect(checkReelLayout(layout)).toEqual([])
  })

  it('ENG-1153 — the 8 Oct Athens clip (text 22–38 %, text 72–95 %, face 45–75 %) now carries its headline', () => {
    const layout = plan({
      template: 'brand_frame',
      headlineHeights: [260, 200, 150],
      keepClear: [{ top: 0.22, bottom: 0.38, kind: 'text' }, { top: 0.72, bottom: 0.95, kind: 'text' }, { top: 0.45, bottom: 0.75, kind: 'face' }],
    })
    expect(layout.headline?.coversClipText).toBe(true)
    expect(checkReelLayout(layout)).toEqual([])
  })

  it('ENG-1153 review — a caption the band cannot cover whole is skipped, never cut in half', () => {
    // Caption 0.57–0.73 (1094–1402) reaches below the drawable area; with faces elsewhere, no band.
    const layout = plan({ keepClear: [{ top: 0.2, bottom: 0.35, kind: 'face' }, { top: 0.36, bottom: 0.56, kind: 'face' }, { top: 0.57, bottom: 0.73, kind: 'text' }] })
    expect(layout.headline).toBeNull()
    expect(layout.headlineLeftOut).toBe('no_clear_spot')
  })

  it('leaves the headline OUT when faces fill every spot, and says why', () => {
    const layout = plan({ keepClear: [{ top: 0.2, bottom: 0.35, kind: 'face' }, { top: 0.36, bottom: 0.7, kind: 'face' }] })
    expect(layout.headline).toBeNull()
    expect(layout.headlineLeftOut).toBe('no_clear_spot')
    expect(checkReelLayout(layout)).toEqual([])
  })

  it('a band over clip text that touches a face is refused by the check', () => {
    const layout = plan({ keepClear: [{ top: 0.2, bottom: 0.35, kind: 'face' }, { top: 0.36, bottom: 0.41, kind: 'face' }, { top: 0.42, bottom: 0.58, kind: 'text' }, { top: 0.59, bottom: 0.7, kind: 'face' }] })
    const onFace = { ...layout, headline: { ...layout.headline!, box: { ...layout.headline!.box, y: 400 } } }
    expect(checkReelLayout(onFace)).toContain('headline_covers_face_or_text')
  })

  it('the logo moves off a face: template 1\'s top-left spot is busy, so it goes top-right or bottom', () => {
    const layout = plan({ keepClear: [{ top: 0.1, bottom: 0.3, kind: 'face' }] })
    expect(layout.logo).not.toBeNull()
    expect(layout.logo!.y).toBeGreaterThan(1000)
    expect(checkReelLayout(layout)).toEqual([])
  })

  it('the logo is left out, and says so, when every spot is busy', () => {
    const layout = plan({ keepClear: [{ top: 0.1, bottom: 0.3, kind: 'face' }, { top: 0.55, bottom: 0.7, kind: 'text' }], headlineHeights: [] })
    expect(layout.logo).toBeNull()
    expect(layout.logoLeftOut).toBe('no_clear_spot')
  })

  it('never draws our logo over the creator\'s own logo (7 Oct: A47 over Lovin, top right)', () => {
    const strip = plan({ template: 'headline_strip' })
    expect(strip.logo!.x).toBeGreaterThan(540) // template 2 prefers the top right…
    const moved = plan({ template: 'headline_strip', ownLogoCorners: ['top_right'] })
    expect(moved.logo).not.toBeNull()
    expect(moved.logo!.x).toBeLessThan(540) // …and takes the top left when the creator's mark is there
    expect(moved.logo!.y).toBe(strip.logo!.y)
    expect(checkReelLayout(moved)).toEqual([])
  })

  it('goes to the bottom when both top corners carry the creator\'s logo; bottom corners do not block it', () => {
    const layout = plan({ ownLogoCorners: ['top_left', 'top_right', 'bottom_left', 'bottom_right'] })
    expect(layout.logo).not.toBeNull()
    expect(layout.logo!.y).toBeGreaterThan(1000)
    expect(checkReelLayout(layout)).toEqual([])
  })

  it('an analysis stored before the field existed changes nothing', () => {
    expect(plan({ ownLogoCorners: undefined }).logo).toEqual(plan({}).logo)
  })

  it('maps the bands through the crop of a 4:5 clip (no vertical crop, so fractions map 1:1)', () => {
    const layout = plan({ sourceWidth: 1080, sourceHeight: 1350, keepClear: [{ top: 0.5, bottom: 0.6, kind: 'text' }] })
    expect(layout.keepClearOnFrame[0].top).toBeCloseTo(960, 0)
    expect(layout.keepClearOnFrame[0].bottom).toBeCloseTo(1152, 0)
  })
})

describe('the check refuses a layout that breaks the rules', () => {
  it('names a headline outside the safe zone, over the logo, or over a face', () => {
    const good = plan({})
    const broken: ReelLayout = {
      ...good,
      headline: { ...good.headline!, box: { x: 0, y: 1300, width: 1080, height: 200 } },
      logo: { x: 0, y: 1300, width: 100, height: 50 },
      keepClearOnFrame: [{ top: 1350, bottom: 1400, kind: 'face' }],
    }
    expect(checkReelLayout(broken)).toEqual(expect.arrayContaining([
      'headline_outside_safe_zone',
      'logo_outside_safe_zone',
      'headline_covers_logo',
      'headline_covers_face_or_text',
      'headline_outside_cover_crop',
    ]))
  })

  it('names a centred clip that strays into the caption strip', () => {
    const good = plan({ ...LANDSCAPE })
    expect(checkReelLayout({ ...good, video: { ...good.video, y: 1100 } })).toContain('video_outside_safe_zone')
  })
})

describe('no headline and no logo still lay out', () => {
  it('a reel with neither has the clip alone', () => {
    const layout = plan({ headlineHeights: [], logo: null, ...LANDSCAPE })
    expect(layout.headline).toBeNull()
    expect(layout.headlineLeftOut).toBeNull()
    expect(checkReelLayout(layout)).toEqual([])
  })
})
