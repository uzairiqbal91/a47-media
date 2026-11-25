import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { colorContrastRatio } from '@/lib/brand/brand-color-overrides'
import type { CarouselRenderInput, CarouselRenderSlide } from '@/lib/content/carousel-render-contract'
import { composeHtmlFallbackSlide, composeHtmlFallbackSlideAtHeadlineSize, unspacedWordsBroken } from '@/lib/content/render-html-carousel'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'

/**
 * ENG-2335 (staging, 23 Nov: Design 12 `7d67e817`, Design 14 `8d4d5368`) — a cover that fell back to the plain template in a
 * style whose cover has no body box, its headline's box near the slide's foot: the body was joined onto the headline, 20
 * words all in headline type. The real compose, nothing stubbed.
 */
const HEADLINE = 'Huang offered to return. Nvidia’s board said no.'
const BODY = 'Jensen Huang said he was ready to return as CEO if the board offered him the job.'
const noBody = { box: { x: 0, y: 0, width: 0.02, height: 0.02 }, align: 'left', maxLines: 0, maxWords: 0, minLines: 0, minWords: 0, overflow: 'hide_optional', presence: 'forbidden', targetLines: 0, verticalAlign: 'bottom' }
/** The two styles' covers as compiled. */
const design12 = {
  headlineSlot: { box: { x: 0.068, y: 0.788, width: 0.848, height: 0.142 }, align: 'left', maxLines: 4, maxWords: 24, minLines: 2, minWords: 12, overflow: 'rewrite', presence: 'required', typography: { color: '#ffffff', family: 'serif', sizePx: 52, weight: 400, lineHeight: 1.22, letterSpacingEm: -0.01 }, targetLines: 3, verticalAlign: 'bottom' },
  mediaBox: { x: 0, y: 0, width: 1, height: 0.738 },
  backgroundTreatment: { box: { x: 0, y: 0.738, width: 1, height: 0.262 }, type: 'solid_panel', color: '#0b0f14', source: 'pixel_measurement', opacity: 1, confidence: 0.87 },
}
const design14 = {
  headlineSlot: { box: { x: 0.165, y: 0.703, width: 0.67, height: 0.194 }, align: 'center', maxLines: 5, maxWords: 16, minLines: 2, minWords: 6, overflow: 'rewrite', presence: 'required', typography: { color: '#ffffff', family: 'sans', sizePx: 54, weight: 800, lineHeight: 1.18, letterSpacingEm: -0.01 }, targetLines: 4, verticalAlign: 'bottom' },
  mediaBox: { x: 0, y: 0, width: 1, height: 0.653 },
  backgroundTreatment: { box: { x: 0, y: 0.653, width: 1, height: 0.347 }, type: 'solid_panel', color: '#020202', source: 'pixel_measurement', opacity: 1, confidence: 0.9 },
}
type Layout = typeof design12
const withHeadlineSlot = (layout: Layout, change: object): Layout => ({ ...layout, headlineSlot: { ...layout.headlineSlot, ...change } })

function contextFor(layout: Layout, bodySlot: object = noBody) {
  const entry = { source: 'reconciled_component_analysis', confidence: 0.95, ...layout, bodySlot, logoSlot: { box: { x: 0.844, y: 0.036, width: 0.106, height: 0.087 }, confidence: 0.97 }, overlayTreatments: [], warnings: [] }
  return {
    input: {
      runId: 'r', contentOutputId: 'o', width: 1080, height: 1350,
      theme: { background: '#000000', surface: '#111111', foreground: '#ffffff', muted: '#888888', accent: '#00aa88', headingFont: 'Inter', bodyFont: 'Inter', brandName: 'Example' },
      styleProfile: {
        ...DEFAULT_CAROUSEL_STYLE_PROFILE, referenceKind: 'reference_set', referenceCount: 2,
        referenceSequence: [{ position: 1, slideClass: 'cover', layout: entry }, { position: 2, slideClass: 'content', layout: entry }],
      },
      slides: [],
    } as unknown as CarouselRenderInput,
  } as never
}

async function compose(layout: Layout, words: Partial<CarouselRenderSlide> = {}, options: { bodySlot?: object; keepBody?: boolean; strictLegibility?: boolean; photo?: string; noPhoto?: boolean; planned?: boolean } = {}) {
  const photo = await sharp({ create: { width: 1080, height: 1350, channels: 3, background: options.photo ?? '#8899aa' } }).png().toBuffer()
  const slide = {
    position: 1, kind: 'cover', headline: HEADLINE, body: BODY, ...words,
    ...(options.noPhoto ? {} : { resolvedImageUrl: `data:image/png;base64,${photo.toString('base64')}` }), asset: { assetType: 'real_photo', reasonCode: 'web_search_relevant_image' },
  } as unknown as CarouselRenderSlide
  const context = { ...(contextFor(layout, options.bodySlot) as object), ...(options.planned ? { carouselCopy: { slides: [{ source_content: { headline: slide.headline, body: slide.body } }] } } : {}) } as never
  const result = await composeHtmlFallbackSlide({ context, slide, keepBody: options.keepBody ?? true, ...(options.strictLegibility ? { strictLegibility: true } : {}) })
  const metrics = result.metrics!
  const block = (slot: string) => metrics.textBlocks!.find((candidate) => candidate.slot === slot)
  return { context, slide, result, metrics, headline: block('headline')!, body: block('body')! }
}

/** The least contrast of a block's colour against any row really under it (the drawn background), where no plate was laid. */
async function leastContrast(result: Awaited<ReturnType<typeof composeHtmlFallbackSlide>>, slot: 'headline' | 'body') {
  const metrics = result.metrics!
  const block = metrics.textBlocks!.find((candidate) => candidate.slot === slot)!
  const plate = slot === 'headline' ? metrics.colorsUsed.headlinePanel : metrics.colorsUsed.bodyPanel
  const colour = slot === 'headline' ? metrics.colorsUsed.headlineBase! : metrics.colorsUsed.bodyBase!
  if (plate) return 21
  const { data, info } = await sharp(result.background)
    .extract({ left: block.left, top: block.top, width: block.right - block.left, height: block.bottom - block.top })
    .resize(1, block.bottom - block.top, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const rows = Array.from({ length: info.height }, (_, row) => `#${[0, 1, 2].map((channel) => data[row * info.channels + channel].toString(16).padStart(2, '0')).join('')}`)
  return Math.min(...rows.map((row) => colorContrastRatio(colour, row)!))
}

/** Headline and body whole, as two sizes, neither over the other nor over anything else, and nothing flagged. */
function expectTwoSizes(cover: Awaited<ReturnType<typeof compose>>, words = { headline: HEADLINE, body: BODY }) {
  expect(cover.result.composedCopy).toMatchObject(words)
  expect(cover.metrics.headline!.truncated).toBe(false)
  expect(cover.metrics.body!.truncated).toBe(false)
  expect(cover.metrics.body!.fontSizePx).toBeGreaterThanOrEqual(24)
  expect(cover.metrics.body!.fontSizePx).toBeLessThanOrEqual(cover.metrics.headline!.fontSizePx * 0.6)
  expect(cover.headline.bottom).toBeLessThan(cover.body.top)
  expect(cover.metrics.textOverlap).toBeFalsy()
  expect(cover.metrics.safeArea!.violations).toEqual([])
  expect(cover.result.copyFitFallback).toBeUndefined()
  expect(cover.result.copyShortening).toBeUndefined()
}

describe('a fallback cover keeps its headline and body apart when its style has no body box (ENG-2335)', () => {
  it.each([['Design 12', design12, HEADLINE], ['Design 14', design14, 'Nvidia’s board said no.']] as const)('%s: the headline at its own size, the body small under it, on the text panel', async (_name, layout, headline) => {
    const cover = await compose(layout as Layout, { headline })
    expectTwoSizes(cover, { headline, body: BODY })
    expect(cover.metrics.headline!.fontSizePx).toBe(layout.headlineSlot.typography.sizePx)
    expect(cover.headline.top).toBeGreaterThan(layout.backgroundTreatment.box.y * 1350)
    expect(cover.body.bottom).toBeLessThanOrEqual(Math.ceil(0.95 * 1350))
  })

  it('keeps the headline\'s alignment in the box: top, middle or bottom', async () => {
    const at = async (verticalAlign: string) => {
      const cover = await compose(withHeadlineSlot(design14, { verticalAlign }), { headline: 'Nvidia’s board said no.' })
      expectTwoSizes(cover, { headline: 'Nvidia’s board said no.', body: BODY })
      return cover
    }
    const [top, center, bottom] = [await at('top'), await at('center'), await at('bottom')]
    expect(top.headline.top).toBeLessThan(center.headline.top)
    expect(center.headline.top).toBeLessThan(bottom.headline.top)
    expect(bottom.body.bottom).toBeGreaterThan(center.body.bottom)
  })

  // Review — a headline box regrown over the photo was coloured for it: black words on a near-black panel.
  it.each([['white', '#ffffff'], ['sky', '#bfe0ff'], ['grey', '#8899aa'], ['dark', '#101418']])('its words read on what is under them, whatever the photo (%s)', async (_name, photo) => {
    for (const [layout, headline] of [[design12, HEADLINE], [design14, 'Nvidia’s board said no.'], [withHeadlineSlot(design12, { box: { x: 0.068, y: 0.81, width: 0.848, height: 0.12 } }), HEADLINE]] as const) {
      const cover = await compose(layout as Layout, { headline }, { photo })
      expect(cover.result.composedCopy).toMatchObject({ headline })
      expect(await leastContrast(cover.result, 'headline')).toBeGreaterThanOrEqual(4.5)
      if (cover.metrics.body) expect(await leastContrast(cover.result, 'body')).toBeGreaterThanOrEqual(4.5)
      expect(cover.metrics.colorsUsed.headlinePanel).toBe(false)
      // Raised (ENG-2318): still whole on its panel, never half on the photo.
      const fromPx = cover.metrics.headline!.fontSizePx
      const raised = await composeHtmlFallbackSlideAtHeadlineSize({
        context: cover.context, slide: cover.slide, headlineSizePx: 76, picture: cover.result.picture,
        sizeOnly: { fromPx, ...(cover.metrics.body ? { bodyFontPx: cover.metrics.body.fontSizePx } : {}), copy: cover.result.composedCopy!, carry: {}, firstMetrics: cover.metrics, overTint: 'cover' },
      })
      if (!raised) continue
      expect(raised.metrics!.textBlocks!.find((block) => block.slot === 'headline')!.top).toBeGreaterThanOrEqual(layout.backgroundTreatment.box.y * 1350)
      expect(await leastContrast(raised, 'headline')).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('a headline is never set smaller for its body: one that fits joined at its size stays joined', async () => {
    const headline = 'Huang offered to return as chief executive this week, but Nvidia’s board of directors has said no.'
    for (const layout of [design12, design14, withHeadlineSlot(design12, { box: { x: 0.068, y: 0.81, width: 0.848, height: 0.12 } })]) {
      const cover = await compose(layout as Layout, { headline })
      const before = await compose(layout as Layout, { headline }, { strictLegibility: true })
      expect(cover.metrics.headline!.fontSizePx).toBeGreaterThanOrEqual(before.metrics.headline!.fontSizePx)
    }
  })

  it('a box too small for both lets the headline grow into the free space of its panel, never over the photo', async () => {
    const short = withHeadlineSlot(design12, { box: { x: 0.068, y: 0.82, width: 0.848, height: 0.11 }, maxLines: 2 })
    const cover = await compose(short, { body: 'He had said he was ready to return as CEO.' })
    expectTwoSizes(cover, { headline: HEADLINE, body: 'He had said he was ready to return as CEO.' })
    expect(cover.metrics.headline!.fontSizePx).toBe(52)
    expect(cover.headline.top).toBeLessThan(0.82 * 1350)
    expect(cover.headline.top).toBeGreaterThan(0.738 * 1350)
  })

  it('joined words that do not fit: the two apart instead of a cut, the planned headline alone as before', async () => {
    const long = 'Jensen Huang said he was ready to return as chief executive officer if the board offered him the job, and that he would stay until the next generation of chips had shipped to every customer waiting for them.'
    const words = { headline: 'Nvidia’s board said no.', body: long }
    const layout = withHeadlineSlot(design14, { minWords: 1 })
    const cut = await compose(withHeadlineSlot(design14, { minWords: 9 }), words, { photo: '#ffffff' })
    expectTwoSizes(cut, { headline: words.headline, body: long })
    const planned = await compose(layout, words, { planned: true })
    expect(planned.result.composedCopy).toMatchObject({ headline: words.headline, body: '' })
    expect(planned.result.copyFitFallback).toEqual({ headline: 'planned_copy' })
  })

  it('a tight line height: the body starts under the headline\'s descenders', async () => {
    const tight = withHeadlineSlot(design14, { typography: { ...design14.headlineSlot.typography, sizePx: 84, lineHeight: 0.85 }, box: { x: 0.08, y: 0.66, width: 0.84, height: 0.24 } })
    const cover = await compose(tight, { headline: 'Grumpy guppy jigs' })
    expectTwoSizes(cover, { headline: 'Grumpy guppy jigs', body: BODY })
  })

  it('Chinese words with no spaces take their lines, none lost', async () => {
    const words = { headline: '英伟达董事会说不', body: '黄仁勋表示，如果董事会邀请他担任首席执行官，他已准备好在本周末之前回到公司并继续领导团队完成新一代芯片的发布。' }
    const cover = await compose(design14, words, { planned: true })
    expect(cover.metrics.headline).toMatchObject({ fontSizePx: 54, truncated: false })
    expect(cover.metrics.body).toMatchObject({ truncated: false })
    expect(cover.metrics.body!.lines).toBeGreaterThan(1)
    expect(cover.result.composedCopy!.body!.replace(/\s/g, '')).toBe(words.body)
    expect(cover.headline.bottom).toBeLessThan(cover.body.top)
  })

  it('review 2 — a figure or a Latin word is never split between two Chinese lines', () => {
    const text = '公司本季度收入3.08亿美元同比增长12.5%净利润达到1,250万美元CEO黄仁勋表示将继续投资'
    for (let width = 160; width <= 420; width += 10) {
      const lines = unspacedWordsBroken(text, width, 26, 400).split(' ')
      expect(lines.join('')).toBe(text)
      for (const figure of ['3.08', '12.5%', '1,250', 'CEO']) expect(lines.some((line) => line.includes(figure)), `${figure} at ${width}`).toBe(true)
    }
  })

  it('no picture: the plain page shows the headline large and the body under it', async () => {
    for (const layout of [design12, { ...design14, headlineSlot: { ...design14.headlineSlot, box: { x: 0.068, y: 0.83, width: 0.848, height: 0.07 } } }]) {
      const cover = await compose(layout as Layout, {}, { noPhoto: true })
      expect(cover.result.textOnlyPage).toBe(true)
      expect(cover.result.composedCopy).toMatchObject({ headline: HEADLINE, body: BODY })
      expect(cover.metrics.headline!.fontSizePx).toBeGreaterThanOrEqual(76)
      expect(cover.metrics.body).toMatchObject({ fontSizePx: 38, truncated: false })
      expect(cover.headline.bottom).toBeLessThan(cover.body.top)
      expect(cover.result.copyFitFallback).toBeUndefined()
    }
  })

  it('a raised headline (ENG-2318) keeps the body\'s words and size', async () => {
    const cover = await compose(design14, { headline: 'Nvidia’s board said no.' })
    const raised = (await composeHtmlFallbackSlideAtHeadlineSize({
      context: cover.context, slide: cover.slide, headlineSizePx: 70, picture: cover.result.picture,
      sizeOnly: { fromPx: 54, bodyFontPx: cover.metrics.body!.fontSizePx, copy: cover.result.composedCopy!, carry: {}, firstMetrics: cover.metrics, overTint: 'cover' },
    }))!
    expect(raised.metrics!.headline!.fontSizePx).toBeGreaterThan(54)
    expect(raised.metrics!.body).toMatchObject({ fontSizePx: cover.metrics.body!.fontSizePx, truncated: false })
    expect(raised.composedCopy).toMatchObject({ headline: 'Nvidia’s board said no.', body: BODY })
    expect(raised.metrics!.safeArea!.violations).toEqual([])
  })

  it('no room for both even at 85%: the headline alone, never a headline ending mid-body, the body left out and flagged', async () => {
    const tiny = {
      ...withHeadlineSlot(design14, { box: { x: 0.068, y: 0.83, width: 0.848, height: 0.07 }, maxLines: 2, minWords: 9, verticalAlign: 'top' }),
      mediaBox: { x: 0, y: 0, width: 1, height: 0.82 }, backgroundTreatment: { ...design14.backgroundTreatment, box: { x: 0, y: 0.82, width: 1, height: 0.18 } },
    }
    const headline = 'A sunflower brings a little Sunday brightness'
    const cover = await compose(tiny, { headline, body: 'November 19, 2026 · A small thought from the person sending flowers to someone special.' })
    expect(cover.result.composedCopy).toMatchObject({ headline, body: '' })
    expect(cover.metrics.headline).toMatchObject({ fontSizePx: 54, truncated: false })
    expect(cover.metrics.body).toBeNull()
    expect(cover.result.copyFitFallback).toEqual({ body: 'shortened' })
    expect(cover.result.drawnCopy).toMatchObject({ headline, body: '' })
  })

  it('only a painted deck\'s cover with no body box: an inner slide, the layered renderer and the deck layout as before', async () => {
    const joined = async (words: Partial<CarouselRenderSlide>, options: Parameters<typeof compose>[2] = {}) => (await compose(design12, words, options)).result.composedCopy!.headline.startsWith(`${HEADLINE} Jensen`)
    expect(await joined({ position: 2, kind: 'news' })).toBe(true)
    expect(await joined({}, { keepBody: false })).toBe(true)
    expect(await joined({}, { strictLegibility: true })).toBe(true)
  })

  it('a cover with its own body box keeps it', async () => {
    const bodySlot = { ...noBody, box: { x: 0.068, y: 0.9, width: 0.848, height: 0.06 }, maxLines: 2, maxWords: 30, presence: 'optional', verticalAlign: 'top', typography: { family: 'sans', sizePx: 26, weight: 400, lineHeight: 1.3, letterSpacingEm: 0 } }
    const cover = await compose(withHeadlineSlot(design12, { box: { x: 0.068, y: 0.77, width: 0.848, height: 0.12 } }), {}, { bodySlot })
    expect(cover.result.composedCopy).toMatchObject({ headline: HEADLINE, body: BODY })
    expect(cover.body.top).toBeGreaterThanOrEqual(Math.floor(0.89 * 1350))
  })
})
