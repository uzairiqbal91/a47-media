// @vitest-environment node
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import type { ReferenceSlideAnalysis } from '@/lib/content/eval/carousel-reference-analysis'
import { formatOfPicture, groundColourOf, inBrandColours, kitFromPages, kitFromPicture, textsClearOfVideo, withRoom } from '../video-kit-learn'
import { videoKitSchema } from '../video-kit'
import { videoPreset } from '../video-kit-presets'

const ev = { source: 'vision_classification' as const, confidence: 0.9 }
function analysis(components: ReferenceSlideAnalysis['components']): ReferenceSlideAnalysis {
  return { version: 1, position: 1, status: 'analysed', slideType: 'image_text_split', components, warnings: [] }
}

describe('learning a video style from a picture (ENG-1274)', () => {
  it('reads the format from the picture\'s shape', () => {
    expect(formatOfPicture(1080, 1350)).toBe('carousel')
    expect(formatOfPicture(1080, 1920)).toBe('reel')
    expect(formatOfPicture(1080, 1080)).toBeNull()
  })

  it('takes the picture\'s video box, headline, text and colour over the closest ready-made look', () => {
    const learned = kitFromPicture(analysis([
      { role: 'media', box: { x: 0.05, y: 0.4, width: 0.9, height: 0.45 }, evidence: ev, cornerRadiusPx: 24 },
      { role: 'headline', box: { x: 0.05, y: 0.08, width: 0.9, height: 0.15 }, evidence: ev, uppercase: true, lineCount: 2, typography: { family: 'condensed_sans', sizePx: 88, weight: 800, lineHeight: 1, letterSpacingEm: 0, color: '#ffe600' } },
      { role: 'body', box: { x: 0.05, y: 0.25, width: 0.9, height: 0.1 }, evidence: ev, typography: { family: 'sans', sizePx: 30, weight: 400, lineHeight: 1.3, letterSpacingEm: 0, color: '#eeeeee' } },
    ]), 'carousel', '#101010')
    if (!learned.ok) throw new Error(learned.reason)
    expect(learned.base).toBe('evolving_carousel') // a dark page starts from the dark look
    const inside = learned.kit.pages.inside!
    expect(inside.background).toEqual({ kind: 'solid', colours: ['#101010'] })
    expect(inside.media).toMatchObject({ box: { x: 0.05, y: 0.4, width: 0.9, height: 0.45 }, radiusPx: 24 })
    expect(inside.texts.find((t) => t.content === 'headline')).toMatchObject({ family: 'condensed_sans', weight: 800, case: 'upper', colour: '#ffe600' })
    expect(inside.texts.find((t) => t.content === 'body')).toMatchObject({ colour: '#eeeeee' })
    // Nothing kept from the ready-made look sits on top of what was learned.
    expect(learned.kit.pages.cover).toBeTruthy()
  })

  it('refuses a picture with no box the video can go in, and a light page starts from cream editorial', () => {
    expect(kitFromPicture(analysis([{ role: 'headline', box: { x: 0.1, y: 0.1, width: 0.8, height: 0.1 }, evidence: ev }]), 'carousel', '#f4efe6')).toMatchObject({ ok: false })
    expect(kitFromPicture(analysis([{ role: 'logo', box: { x: 0.1, y: 0.1, width: 0.1, height: 0.1 }, evidence: ev }, { role: 'media', box: { x: 0, y: 0.3, width: 0.2, height: 0.2 }, evidence: ev }]), 'carousel', '#f4efe6')).toMatchObject({ ok: false })
    const light = kitFromPicture(analysis([{ role: 'media', box: { x: 0.05, y: 0.4, width: 0.9, height: 0.45 }, evidence: ev }]), 'carousel', '#f4efe6')
    expect(light).toMatchObject({ ok: true, base: 'cream_editorial' })
  })

  it('words on the page always read against it: white words on a light page take the dark ink', () => {
    const learned = kitFromPicture(analysis([
      { role: 'media', box: { x: 0, y: 0.4, width: 1, height: 0.5 }, evidence: ev },
      { role: 'headline', box: { x: 0.05, y: 0.08, width: 0.9, height: 0.12 }, evidence: ev, typography: { family: 'sans', sizePx: 60, weight: 800, lineHeight: 1.1, letterSpacingEm: 0, color: '#ffffff' } },
    ]), 'carousel', '#d8d6d0')
    if (!learned.ok) throw new Error(learned.reason)
    expect(learned.kit.pages.inside!.texts.find((t) => t.content === 'headline')!.colour).toBe('#141414')
  })

  it('reads the page colour from the picture\'s edges', async () => {
    const png = await sharp({ create: { width: 200, height: 250, channels: 3, background: '#123456' } })
      .composite([{ input: await sharp({ create: { width: 100, height: 100, channels: 3, background: '#ff0000' } }).png().toBuffer(), left: 50, top: 70 }])
      .png().toBuffer()
    expect(await groundColourOf(png)).toBe('#123456')
  })
})

const SAMPLE = process.env.VIDEO_KIT_LEARN_SAMPLE
describe.skipIf(!SAMPLE)('learning from a real picture (calls the vision model)', () => {
  it('learns our own cream page back as a cream-like style', async () => {
    const { analyseReferenceSlide } = await import('@/lib/content/eval/carousel-reference-analysis')
    const { renderVideoKitPreview } = await import('../video-kit-preview')
    const buffer = readFileSync(SAMPLE!)
    const [a, ground] = await Promise.all([analyseReferenceSlide({ buffer, position: 1 }), groundColourOf(buffer)])
    const learned = kitFromPicture(a, 'carousel', ground)
    console.log(JSON.stringify({ ground, ok: learned.ok, ...(learned.ok ? { base: learned.base, media: learned.kit.pages.inside?.media, texts: learned.kit.pages.inside?.texts.map((t) => [t.content, t.family, t.weight, t.colour]) } : { reason: learned.reason }) }))
    expect(learned.ok).toBe(true)
    if (learned.ok && process.env.VIDEO_KIT_PREVIEW_OUT) {
      const url = await renderVideoKitPreview(learned.kit, { colors: { accentHex: '#c8161d', groundHex: '#111111', inkHex: '#ffffff' } as never, fontSource: 'template_default', logo: null, logoSource: 'none' }, 'Torchlight 10')
      writeFileSync(join(process.env.VIDEO_KIT_PREVIEW_OUT, 'learned.jpg'), Buffer.from(url.split(',')[1], 'base64'))
    }
  }, 120_000)
})

describe('room for learned words (staging, 13 Oct: a 45 px headline drawn at 24 px)', () => {
  const headline = { content: 'headline', box: { x: 0.084, y: 0.163, width: 0.408, height: 0.046 }, align: 'left', verticalAlign: 'top', family: 'sans', weight: 800, sizePx: 45, lineHeight: 1.15, letterSpacingEm: 0, case: 'upper', italic: false, skewDeg: 0, colour: '#ffffff', prefix: 'none', maxLines: 2, shadow: false } as never
  it('takes the page\'s text width and the height of its lines', () => {
    const roomy = withRoom(headline, [{ x: 0.006, y: 0.4, width: 0.988, height: 0.45 }], 1350)
    expect(roomy.box.width).toBeCloseTo(0.832, 3)
    expect(roomy.box.height).toBeCloseTo((45 * 1.15 * 2) / 1350, 3)
  })
  it('never grows over what sits below it or beside it', () => {
    const below = withRoom(headline, [{ x: 0, y: 0.22, width: 1, height: 0.3 }], 1350)
    expect(below.box.y + below.box.height).toBeLessThanOrEqual(0.22)
    expect(below.box.height).toBeGreaterThanOrEqual(0.046) // never shorter than it was
    const beside = withRoom(headline, [{ x: 0.6, y: 0.15, width: 0.3, height: 0.05 }], 1350)
    expect(beside.box.width).toBeCloseTo(0.408, 3)
  })
})

describe('room never takes what the ready-made look keeps (review of #1644)', () => {
  it('a top-left headline grows down, not over the brand name and logo beside it', () => {
    const learned = kitFromPicture(analysis([
      { role: 'media', box: { x: 0.05, y: 0.4, width: 0.9, height: 0.45 }, evidence: ev },
      { role: 'headline', box: { x: 0.04, y: 0.02, width: 0.5, height: 0.04 }, evidence: ev, lineCount: 1, typography: { family: 'sans', sizePx: 45, weight: 800, lineHeight: 1.1, letterSpacingEm: 0, color: '#ffffff' } },
    ]), 'carousel', '#000000')
    if (!learned.ok) throw new Error(learned.reason)
    const inside = learned.kit.pages.inside!
    const preset = videoPreset('evolving_carousel').pages.inside!
    // Whatever of the ready-made look sat clear of the original headline is still there.
    for (const t of preset.texts.filter((t) => t.content !== 'headline' && t.content !== 'body' && !(t.box.x < 0.54 && t.box.y < 0.06))) {
      if (!(t.box.y + t.box.height > 0.4 && t.box.y < 0.85)) expect(inside.texts.some((k) => k.content === t.content)).toBe(true)
    }
    if (preset.logo) expect(inside.logo).toBeTruthy()
    expect(inside.texts.find((t) => t.content === 'headline')!.box.height).toBeGreaterThan(0.04)
  })

  it('a headline and its text never end up over each other', () => {
    const learned = kitFromPicture(analysis([
      { role: 'media', box: { x: 0.05, y: 0.5, width: 0.9, height: 0.4 }, evidence: ev },
      { role: 'headline', box: { x: 0.55, y: 0.1, width: 0.4, height: 0.05 }, evidence: ev, align: 'right', lineCount: 1, typography: { family: 'sans', sizePx: 60, weight: 800, lineHeight: 1.1, letterSpacingEm: 0, color: '#ffffff' } },
      { role: 'body', box: { x: 0.05, y: 0.2, width: 0.4, height: 0.05 }, evidence: ev, lineCount: 1, typography: { family: 'sans', sizePx: 30, weight: 400, lineHeight: 1.3, letterSpacingEm: 0, color: '#ffffff' } },
    ]), 'carousel', '#000000')
    if (!learned.ok) throw new Error(learned.reason)
    const texts = learned.kit.pages.inside!.texts
    const [h, b] = [texts.find((t) => t.content === 'headline')!.box, texts.find((t) => t.content === 'body')!.box]
    expect(h.x < b.x + b.width && b.x < h.x + h.width && h.y < b.y + b.height && b.y < h.y + h.height).toBe(false)
  })
})

type Box = { x: number; y: number; width: number; height: number }
const over = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
const type = (family: 'sans' | 'monospace', sizePx: number, weight: number, color: string) => ({ family, sizePx, weight, lineHeight: 1.2, letterSpacingEm: 0, color })

// The vision model's reads of two @evolving.ai inside pages (18 Oct production test, re-read locally):
// a Winamp screenshot filling the page, its own green track list read as "headline" and "body"; and
// a designed page with a white bold headline and text above two photos.
const winamp = analysis([
  { role: 'screenshot', box: { x: 0, y: 0, width: 1, height: 1 }, evidence: ev },
  { role: 'headline', box: { x: 0.148, y: 0.078, width: 0.844, height: 0.046 }, evidence: ev, uppercase: true, typography: type('monospace', 28, 700, '#a8d836') },
  { role: 'body', box: { x: 0.016, y: 0.776, width: 0.922, height: 0.165 }, evidence: ev, typography: type('monospace', 24, 500, '#9bcf33') },
])
const studio = analysis([
  { role: 'logo', box: { x: 0.722, y: 0.007, width: 0.076, height: 0.061 }, evidence: ev },
  { role: 'headline', box: { x: 0.806, y: 0.015, width: 0.181, height: 0.041 }, evidence: ev, typography: type('sans', 24, 700, '#ffffff') },
  { role: 'headline', box: { x: 0.038, y: 0.144, width: 0.407, height: 0.054 }, evidence: ev, typography: type('sans', 58, 800, '#ffffff') },
  { role: 'body', box: { x: 0.038, y: 0.231, width: 0.825, height: 0.063 }, evidence: ev, typography: type('sans', 34, 400, '#ffffff') },
  { role: 'media', box: { x: 0.034, y: 0.312, width: 0.464, height: 0.542 }, evidence: ev },
  { role: 'media', box: { x: 0.504, y: 0.312, width: 0.464, height: 0.542 }, evidence: ev },
])

describe('the examples\' headline, not a screenshot\'s own words (production, 18 Oct)', () => {
  it('a page that is all picture is not a layout: its words inside the picture are never the headline', () => {
    expect(kitFromPicture(winamp, 'carousel', '#53482c')).toMatchObject({ ok: false })
    const learned = kitFromPages({ format: 'carousel', ground: '#050505', inside: [winamp, studio] })
    if (!learned.ok) throw new Error(learned.reason)
    const inside = learned.kit.pages.inside!
    expect(inside.texts.find((t) => t.content === 'headline')).toMatchObject({ family: 'sans', weight: 800, colour: '#ffffff' })
    expect(inside.texts.some((t) => t.family === 'monospace')).toBe(false)
  })

  it('the words\' look comes from the examples\' most common headline family, not the first page', () => {
    const mono = analysis([
      { role: 'media', box: { x: 0.05, y: 0.4, width: 0.9, height: 0.45 }, evidence: ev },
      { role: 'headline', box: { x: 0.05, y: 0.1, width: 0.9, height: 0.05 }, evidence: ev, typography: type('monospace', 30, 500, '#00ff00') },
    ])
    const learned = kitFromPages({ format: 'carousel', ground: '#050505', inside: [mono, studio, studio] })
    if (!learned.ok) throw new Error(learned.reason)
    expect(learned.kit.pages.inside!.texts.find((t) => t.content === 'headline')).toMatchObject({ family: 'sans', colour: '#ffffff' })
  })

  it('no words sit over the video once the box moves to where the pages agree', () => {
    // The lead page's text ends at 0.294; the other pages put the video higher, at 0.2.
    const higher = analysis([
      { role: 'media', box: { x: 0.03, y: 0.2, width: 0.94, height: 0.6 }, evidence: ev },
      { role: 'headline', box: { x: 0.04, y: 0.05, width: 0.6, height: 0.05 }, evidence: ev, typography: type('sans', 50, 800, '#ffffff') },
    ])
    const learned = kitFromPages({ format: 'carousel', ground: '#050505', inside: [studio, higher, higher] })
    if (!learned.ok) throw new Error(learned.reason)
    const inside = learned.kit.pages.inside!
    for (const t of inside.texts) expect(over(t.box, inside.media!.box)).toBe(false)
    expect(inside.texts.find((t) => t.content === 'headline')).toBeTruthy()
  })
})

describe('words moved clear of the video box (textsClearOfVideo)', () => {
  type Slot = Parameters<typeof textsClearOfVideo>[0][number]
  const slot = (content: 'headline' | 'body', box: Box, sizePx = 30, maxLines = 4): Slot => ({ content, box, align: 'left', verticalAlign: 'top', family: 'sans', weight: 400, sizePx, lineHeight: 1.2, letterSpacingEm: 0, case: 'as_written', italic: false, skewDeg: 0, colour: '#ffffff', prefix: 'none', maxLines, shadow: false })
  const media = { x: 0.03, y: 0.31, width: 0.78, height: 0.54 }

  it('the production kit: text over the bottom of the video moves below it and keeps the lines that fit', () => {
    const headline = slot('headline', { x: 0.145, y: 0.078, width: 0.84, height: 0.04 }, 24, 2)
    const body = slot('body', { x: 0.018, y: 0.775, width: 0.935, height: 0.17 }, 28, 5)
    const out = textsClearOfVideo([headline, body], media, 1350, 'headline')!
    expect(out[0]).toBe(headline) // already clear: untouched
    expect(out[1].box.y).toBeCloseTo(0.86, 3)
    expect(out[1].box.y + out[1].box.height).toBeLessThanOrEqual(1)
    expect(out[1].maxLines).toBe(Math.floor((1 - 0.86) / ((28 * 1.2) / 1350)))
    expect(over(out[1].box, media)).toBe(false)
  })

  it('text over the top of the video shrinks to the room above it, never over the words above', () => {
    const headline = slot('headline', { x: 0.04, y: 0.05, width: 0.9, height: 0.06 }, 50, 2)
    const body = slot('body', { x: 0.04, y: 0.25, width: 0.9, height: 0.1 })
    const [h, b] = textsClearOfVideo([headline, body], media, 1350, 'headline')!
    expect(h).toBe(headline)
    expect(b.box.y).toBeGreaterThanOrEqual(0.25)
    expect(b.box.y + b.box.height).toBeLessThanOrEqual(media.y)
    expect(over(b.box, h.box)).toBe(false)
  })

  it('words with no room either side are dropped; a title with no room fails the page', () => {
    const full = { x: 0, y: 0, width: 1, height: 1 }
    expect(textsClearOfVideo([slot('headline', { x: 0.1, y: 0.05, width: 0.8, height: 0.05 }), slot('body', { x: 0.1, y: 0.5, width: 0.8, height: 0.1 })], { x: 0, y: 0.12, width: 1, height: 0.88 }, 1350, 'headline'))
      .toMatchObject([{ content: 'headline' }])
    expect(textsClearOfVideo([slot('headline', { x: 0.1, y: 0.5, width: 0.8, height: 0.1 })], full, 1350, 'headline')).toBeNull()
  })
})

describe('inBrandColours (ENG-1890)', () => {
  it('turns the example\'s fixed colours into brand roles, and keeps words over the footage as they are', () => {
    const kit = videoKitSchema.parse({
      version: 1, format: 'reel', pacing: { maxSeconds: 90, minSeconds: 10 },
      subtitles: { colour: '#ffffff', highlight: '#f0c030' },
      pages: { reel: {
        background: { kind: 'solid', colours: ['#a79f8f'] },
        media: { box: { x: 0, y: 0, width: 1, height: 0.56 }, radiusPx: 0 },
        rules: [{ box: { x: 0.1, y: 0.6, width: 0.8, height: 0.002 }, colour: '#e63946' }],
        texts: [
          { box: { x: 0.1, y: 0.61, width: 0.78, height: 0.09 }, content: 'headline', family: 'serif', sizePx: 36, weight: 700, colour: '#111111', highlight: { colour: '#f0c030' } },
          { box: { x: 0.1, y: 0.4, width: 0.8, height: 0.05 }, content: 'kicker', family: 'sans', sizePx: 30, weight: 600, colour: '#ffffff' },
        ],
      } },
    })
    const out = inBrandColours(kit)
    const page = out.pages.reel!
    expect(page.background.colours).toEqual(['ground'])
    expect(page.texts[0].colour).toBe('ink')
    expect(page.texts[0].highlight?.colour).toBe('accent')
    // Over the footage: white reads against the video, so it stays.
    expect(page.texts[1].colour).toBe('#ffffff')
    expect(page.rules[0].colour).toBe('accent')
    expect(out.subtitles.highlight).toBe('accent')
    expect(out.subtitles.colour).toBe('#ffffff')
    expect(videoKitSchema.safeParse(out).success).toBe(true)
  })
})
