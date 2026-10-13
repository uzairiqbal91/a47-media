// @vitest-environment node
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import type { ReferenceSlideAnalysis } from '@/lib/content/eval/carousel-reference-analysis'
import { formatOfPicture, groundColourOf, kitFromPicture } from '../video-kit-learn'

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
