// @vitest-environment node
// jsdom's typed arrays fail sharp's input check (see carousel-satori-compositor.test.ts); production is Node.
/**
 * ENG-857 — a cover's text blocks never sit on each other.
 *
 * Staging 92e98e46 (Torchlight 10, 26 Sept): the reference cover sets its title in two boxes that
 * touch — the headline (y 0.522–0.579) and a second line under it (0.579–0.635). The headline took
 * a legibility panel padded 28px past its ink, and the dark box lay over the top of "Paramount and
 * Warner Bros. Discovery", printed in black. The geometry below is that cover's, measured.
 */
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import {
  bodyShiftClearOfHeadline,
  clearPanelsOfNeighbours,
  composeSatoriCarouselSlide,
  layoutSatoriSlideText,
  TEXT_BLOCK_GAP_PX,
  type LegibilityPanel,
  type PaintedTextBlock,
} from '@/lib/content/carousel-satori-compositor'
import type { CarouselSlideArchetype, CarouselTextSlotContract } from '@/lib/content/carousel-style-profile'
import { buildCarouselQaSnapshot } from '@/lib/content/carousel-qa-snapshot'
import { buildAiImagePrompt, storyPictureTextBand } from '@/lib/content/render-html-carousel'

const W = 1080
const H = 1350

const archetype = {
  id: 'cover-sticker-overlay', role: 'cover', mediaMode: 'full_bleed', imageHeightPercent: 0, imageInsetPx: 0,
  imageRadiusPx: 0, textAlign: 'center', contentTopGapPx: 16, backgroundTreatment: 'solid',
  headingFamily: 'sans', headingWeight: 700, headingUppercase: false, headingSizePx: 52,
  headingLineHeight: 1.1, bodyWeight: 500, gradientAnchorXPercent: 50, gradientAnchorYPercent: 100,
  gradientRadiusPercent: 80, gradientOpacity: 0,
  slots: {} as never, colors: { background: '#141619', foreground: '#ffffff', accent: '#2b3bff' },
} as unknown as CarouselSlideArchetype

const theme = { background: '#141619', foreground: '#ffffff', accent: '#2b3bff' }
const typography = { family: 'sans', sizePx: 52, weight: 700, lineHeight: 1.1, letterSpacingEm: -0.02, color: '#000000' }

function slot(box: CarouselTextSlotContract['box'], overrides: Partial<CarouselTextSlotContract> = {}): CarouselTextSlotContract {
  return {
    presence: 'required', box, align: 'center', verticalAlign: 'center',
    targetLines: 1, minLines: 1, maxLines: 1, minWords: 1, maxWords: 10, overflow: 'fit',
    typography,
    ...overrides,
  } as CarouselTextSlotContract
}

// Torchlight 10's cover, as measured (reference `cover-sticker-overlay`). The render held the
// headline to one line (its safe-area budget); the second line may take two.
const T10_HEADLINE = slot({ x: 0.318, y: 0.522, width: 0.565, height: 0.057 })
const T10_SECONDARY = slot({ x: 0.388, y: 0.579, width: 0.426, height: 0.056 }, { presence: 'optional', maxLines: 2 })
const COPY = { headline: 'States settle merger challenge', secondaryBody: 'Paramount and Warner Bros. Discovery' }

/**
 * A picture that is busy down to `edge` (a fraction of the height) — pale on the left, dark on
 * the right, so neither black nor white reads across a text box there (the ENG-759 case) — and
 * plain `pale` below it.
 */
function picture(edge: number, dark = '#1f3a73', pale = '#f7f4ec') {
  return sharp(Buffer.from(
    `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">`
    + `<rect width="${W}" height="${H}" fill="${pale}"/>`
    + `<rect x="${Math.round(W * 0.55)}" width="${Math.round(W * 0.45)}" height="${Math.round(H * edge)}" fill="${dark}"/></svg>`,
  )).png().toBuffer()
}

type Laid = Awaited<ReturnType<typeof layoutSatoriSlideText>>

/** Where a block's ink sits, from the items the compositor will paint. */
function inkSpan(laid: Laid, texts: string[]): { top: number; bottom: number } {
  const items = laid.items.filter((item) => texts.some((text) => item.text.length > 0 && text.includes(item.text)))
  expect(items.length).toBeGreaterThan(0)
  return {
    top: Math.min(...items.map((item) => item.baseline - Math.round(item.fontSize * 0.86))),
    bottom: Math.max(...items.map((item) => item.baseline + Math.round(item.fontSize * 0.3))),
  }
}

function panelSpan(panel: LegibilityPanel) {
  return { top: panel.top, bottom: panel.top + panel.height }
}

describe('ENG-857 — the headline panel never lies on the line under it (Torchlight 10 cover)', () => {
  it('staging 92e98e46: the headline over the dark picture takes a panel that stops short of the second line', async () => {
    const laid = await layoutSatoriSlideText({
      slide: COPY,
      archetype, headlineSlot: T10_HEADLINE, bodySlot: slot({ x: 0.47, y: 0.82, width: 0.38, height: 0.07 }, { presence: 'forbidden' }),
      secondaryBodySlot: T10_SECONDARY,
      theme, width: W, height: H, background: await picture(0.57),
    })
    const headlinePanel = laid.panels.find((panel) => panel.slot === 'headline')
    expect(headlinePanel).toBeDefined()
    const second = inkSpan(laid, [COPY.secondaryBody])
    // The panel ends before the second line's ink begins: nothing of it is drawn under that text.
    expect(panelSpan(headlinePanel!).bottom).toBeLessThanOrEqual(second.top)
    // And the two texts themselves do not touch.
    expect(inkSpan(laid, [COPY.headline]).bottom).toBeLessThan(second.top)
    expect(laid.metrics.textOverlap).toBeUndefined()
    // The panel still covers its own headline, top to bottom.
    const headline = inkSpan(laid, [COPY.headline])
    expect(panelSpan(headlinePanel!).top).toBeLessThanOrEqual(headline.top)
    expect(panelSpan(headlinePanel!).bottom).toBeGreaterThanOrEqual(headline.bottom)
  })

  it('the second line gets its own panel over a dark picture, and the two panels do not overlap', async () => {
    const laid = await layoutSatoriSlideText({
      slide: COPY,
      archetype, headlineSlot: T10_HEADLINE, bodySlot: slot({ x: 0.47, y: 0.82, width: 0.38, height: 0.07 }, { presence: 'forbidden' }),
      secondaryBodySlot: T10_SECONDARY,
      theme, width: W, height: H, background: await picture(1),
    })
    expect(laid.metrics.colorsUsed.headlinePanel).toBe(true)
    expect(laid.metrics.colorsUsed.secondaryBodyPanel).toBe(true)
    const [first, second] = [laid.panels.find((panel) => panel.slot === 'headline')!, laid.panels.find((panel) => panel.slot === 'secondary_body')!]
    expect(panelSpan(first).bottom).toBeLessThanOrEqual(panelSpan(second).top)
    // Black was asked for; on the dark panel the second line is set in a colour that reads.
    const secondItems = laid.items.filter((item) => COPY.secondaryBody.includes(item.text))
    expect(secondItems.every((item) => item.color !== '#000000')).toBe(true)
  })

  it('a pale picture under both lines keeps today\'s render: no panel, nothing moved', async () => {
    const laid = await layoutSatoriSlideText({
      slide: COPY,
      archetype, headlineSlot: T10_HEADLINE, bodySlot: slot({ x: 0.47, y: 0.82, width: 0.38, height: 0.07 }, { presence: 'forbidden' }),
      secondaryBodySlot: T10_SECONDARY,
      theme, width: W, height: H, background: await picture(0),
    })
    expect(laid.panels).toEqual([])
    expect(laid.metrics.secondaryBody?.shiftedPx).toBeUndefined()
    expect(laid.metrics.colorsUsed.secondaryBodyPanel).toBeUndefined()
  })

  it('a headline that runs past its box pushes the second line down clear of it, instead of printing over it', async () => {
    // Two headline lines in a one-line box, top-aligned: the second headline line lands in the
    // second line's box.
    const laid = await layoutSatoriSlideText({
      slide: { headline: 'States settle the merger challenge over theatrical releases', secondaryBody: COPY.secondaryBody },
      archetype, headlineSlot: slot(T10_HEADLINE.box, { maxLines: 2, verticalAlign: 'top' }),
      bodySlot: slot({ x: 0.47, y: 0.82, width: 0.38, height: 0.07 }, { presence: 'forbidden' }),
      secondaryBodySlot: T10_SECONDARY,
      theme, width: W, height: H, background: await picture(0),
    })
    expect(laid.metrics.secondaryBody?.shiftedPx).toBeGreaterThan(0)
    const headline = inkSpan(laid, ['States settle the merger challenge over theatrical releases'])
    const second = inkSpan(laid, [COPY.secondaryBody])
    expect(second.top).toBeGreaterThanOrEqual(headline.bottom)
    expect(laid.metrics.textOverlap).toBeUndefined()
  })

  it('when the canvas has no room to move it, the overlap is reported for review, never hidden', async () => {
    const laid = await layoutSatoriSlideText({
      slide: { headline: 'A headline long enough to take two lines here', secondaryBody: 'Second line' },
      archetype,
      headlineSlot: slot({ x: 0.1, y: 0.9, width: 0.5, height: 0.04 }, { maxLines: 2, verticalAlign: 'top' }),
      bodySlot: slot({ x: 0.1, y: 0.1, width: 0.5, height: 0.04 }, { presence: 'forbidden' }),
      secondaryBodySlot: slot({ x: 0.1, y: 0.94, width: 0.5, height: 0.05 }, { presence: 'optional', maxLines: 1 }),
      theme, width: W, height: H, background: await picture(0),
    })
    expect(laid.metrics.textOverlap).toBe(true)
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-1', contentOutputId: 'output-1', phase: 'complete', expectedSlideCount: 1, imageUrls: ['u1'],
      renderMetadata: { layout_metrics: [{ position: 1, textOverlap: true }] },
    })
    expect(snapshot.slides[0].reasonCodes).toContain('text_blocks_overlap')
    expect(snapshot.status).toBe('needs_review')
  })

  it('the composed slide is the laid-out one: the panel under the headline stops above the second line in the pixels too', async () => {
    const result = await composeSatoriCarouselSlide({
      slide: COPY,
      archetype, headlineSlot: T10_HEADLINE, bodySlot: slot({ x: 0.47, y: 0.82, width: 0.38, height: 0.07 }, { presence: 'forbidden' }),
      secondaryBodySlot: T10_SECONDARY,
      theme, width: W, height: H, background: await picture(0.57),
    })
    expect(result.metrics.colorsUsed.headlinePanel).toBe(true)
    expect(result.metrics.textOverlap).toBeUndefined()
  })
})

describe('ENG-857 — the same padding reached a body line on another brand (prod A47 social posts 7d57a80e)', () => {
  it('a bottom-aligned two-line headline\'s panel stops a gap short of the body under it', async () => {
    // cover-impact, measured: headline 0.363–0.566 bottom-aligned at 105px, body from 0.589 at 68px.
    // Before: the panel ran 9px into the body's first line.
    const laid = await layoutSatoriSlideText({
      slide: { headline: 'The Fires That Won\'t Stop', body: 'Indonesia\'s slash-and-burn crisis.' },
      archetype,
      headlineSlot: slot({ x: 0.056, y: 0.363, width: 0.74, height: 0.203 }, {
        align: 'left', verticalAlign: 'bottom', maxLines: 3,
        typography: { family: 'sans', sizePx: 105, weight: 800, lineHeight: 1.05, letterSpacingEm: -0.02, color: '#0b589e' },
      }),
      bodySlot: slot({ x: 0.056, y: 0.589, width: 0.58, height: 0.266 }, {
        align: 'left', verticalAlign: 'top', maxLines: 5,
        typography: { family: 'sans', sizePx: 68, weight: 400, lineHeight: 1.15, letterSpacingEm: -0.01, color: '#ffffff' },
      }),
      theme: { background: '#2a6ad0', foreground: '#ffffff', accent: '#ffffff' },
      // A pale-and-dark illustration down to 53.9%, the brand blue below it.
      width: W, height: H, background: await sharp(Buffer.from(
        `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">`
        + `<rect width="${W}" height="${H}" fill="#2a6ad0"/>`
        + `<rect width="${W}" height="${Math.round(H * 0.539)}" fill="#f7f4ec"/>`
        + `<rect x="${Math.round(W * 0.4)}" width="${Math.round(W * 0.6)}" height="${Math.round(H * 0.539)}" fill="#2b2b2b"/></svg>`,
      )).png().toBuffer(),
    })
    const headlinePanel = laid.panels.find((panel) => panel.slot === 'headline')
    expect(headlinePanel).toBeDefined()
    const body = inkSpan(laid, ['Indonesia\'s slash-and-burn crisis.'])
    expect(panelSpan(headlinePanel!).bottom).toBeLessThanOrEqual(body.top)
  })
})

describe('clearPanelsOfNeighbours', () => {
  const block = (slot: PaintedTextBlock['slot'], left: number, top: number, right: number, bottom: number): PaintedTextBlock => ({ slot, left, top, right, bottom })
  const panel = (slot: LegibilityPanel['slot'], left: number, top: number, width: number, height: number): LegibilityPanel =>
    ({ slot, left, top, width, height, color: '#000000', opacity: 0.72, radius: 24 })

  it('gives way to bare text by a gap, to a facing panel halfway, and never past its own ink', () => {
    const headline = block('headline', 100, 100, 500, 150)
    const second = block('secondary_body', 120, 160, 480, 200)
    // Facing bare text: stops a gap short of it (160 - gap)…
    const [alone] = clearPanelsOfNeighbours([panel('headline', 72, 72, 456, 106)], [headline, second])
    expect(alone.top + alone.height).toBe(160 - TEXT_BLOCK_GAP_PX)
    // …but never above its own ink's bottom (150), even when the neighbour is closer than the gap.
    const touching = block('secondary_body', 120, 152, 480, 200)
    const [tight] = clearPanelsOfNeighbours([panel('headline', 72, 72, 456, 106)], [headline, touching])
    expect(tight.top + tight.height).toBe(150)
    const farther = block('secondary_body', 120, 190, 480, 230)
    const [gap] = clearPanelsOfNeighbours([panel('headline', 72, 72, 456, 150)], [headline, farther])
    expect(gap.top + gap.height).toBe(190 - TEXT_BLOCK_GAP_PX)
    // A panel that already stops short is left as it is.
    const [short] = clearPanelsOfNeighbours([panel('headline', 72, 72, 456, 106)], [headline, farther])
    expect(short.top + short.height).toBe(178)
    // Facing another panel: both meet halfway between the texts, a gap apart.
    const [top, bottom] = clearPanelsOfNeighbours(
      [panel('headline', 72, 72, 456, 106), panel('secondary_body', 92, 162, 416, 96)],
      [headline, farther],
    )
    expect(top.top + top.height).toBeLessThanOrEqual(bottom.top)
    expect(top.top + top.height).toBeGreaterThanOrEqual(150)
    expect(bottom.top).toBeLessThanOrEqual(190)
  })

  it('leaves a panel alone when the neighbour is beside it, not under it, and far away', () => {
    const headline = block('headline', 100, 100, 400, 150)
    const aside = block('body', 700, 100, 900, 150)
    const original = panel('headline', 72, 72, 356, 106)
    expect(clearPanelsOfNeighbours([original], [headline, aside])).toEqual([original])
  })

  it('a neighbour beside it that the padding reaches: gives way sideways', () => {
    const headline = block('headline', 100, 100, 400, 150)
    const aside = block('body', 420, 100, 600, 150)
    const [cleared] = clearPanelsOfNeighbours([panel('headline', 72, 72, 356, 106)], [headline, aside])
    expect(cleared.left + cleared.width).toBe(420 - TEXT_BLOCK_GAP_PX)
  })
})

describe('ENG-857 — the story picture is told where the text sits', () => {
  const layout = (overrides: Record<string, unknown> = {}) => ({
    source: 'reconciled_component_analysis' as const, confidence: 0.95, warnings: [],
    mediaBox: { x: 0, y: 0, width: 1, height: 1 },
    headlineSlot: T10_HEADLINE,
    secondaryBodySlot: T10_SECONDARY,
    bodySlot: slot({ x: 0.47, y: 0.82, width: 0.38, height: 0.07 }, { presence: 'forbidden' }),
    ...overrides,
  }) as never

  it('Torchlight 10\'s cover: the band its title actually uses, not "a lower panel"', () => {
    const band = storyPictureTextBand(layout(), COPY)
    expect(band).toEqual({ top: 49, bottom: 67 })
    const prompt = buildAiImagePrompt({
      position: 1, total: 5, articleTitle: 'Merger', headline: COPY.headline, body: '', brandContext: 'Navy.', textBand: band,
    })
    expect(prompt).toContain('from about 49% to 67% of its height')
    expect(prompt).toContain('no blank strip')
    expect(prompt).not.toContain('lower HTML/CSS text panel')
  })

  it('an empty second line does not widen the band; text wholly outside the picture fills the frame', () => {
    expect(storyPictureTextBand(layout(), { headline: COPY.headline })).toEqual({ top: 49, bottom: 61 })
    const below = storyPictureTextBand(layout({ mediaBox: { x: 0, y: 0, width: 1, height: 0.45 } }), COPY)
    expect(below).toBe('outside')
    expect(buildAiImagePrompt({ position: 1, total: 5, articleTitle: 'M', headline: 'H', body: '', brandContext: '', textBand: below }))
      .toContain('fill the whole frame edge to edge')
  })

  it('a slide with no measured layout keeps today\'s prompt exactly', () => {
    expect(storyPictureTextBand(undefined, COPY)).toBeUndefined()
    const prompt = buildAiImagePrompt({ position: 1, total: 5, articleTitle: 'M', headline: 'H', body: '', brandContext: '' })
    expect(prompt).toContain('Leave useful negative space for a lower HTML/CSS text panel. Keep faces and the main subject out of that lower text area.')
  })

  it('a picture box that covers part of the slide is measured in its own height', () => {
    // prod 7d57a80e: picture 0–53.9%, headline 36.3–56.6% → the lower third of the picture.
    const band = storyPictureTextBand(layout({
      mediaBox: { x: 0, y: 0, width: 1, height: 0.539 },
      headlineSlot: slot({ x: 0.056, y: 0.363, width: 0.74, height: 0.203 }),
      secondaryBodySlot: undefined,
      bodySlot: slot({ x: 0.056, y: 0.589, width: 0.58, height: 0.266 }),
    }), { headline: 'The Fires That Won\'t Stop', body: 'Indonesia\'s crisis.' })
    expect(band).toEqual({ top: 64, bottom: 100 })
  })
})

describe('ENG-2398 — a body\'s panel never lies over the headline whose last line runs into it', () => {
  // Staging ec2c2fdf (26 Nov): the headline's descenders reach 10 px into the body's first line, so the two inks
  // overlap and the panel's 28 px padding was left over the headline's last line.
  const headline: PaintedTextBlock = { slot: 'headline', left: 53, right: 960, top: 331, bottom: 626 }
  const body: PaintedTextBlock = { slot: 'body', left: 55, right: 638, top: 616, bottom: 747 }
  const panelOf = (block: PaintedTextBlock): LegibilityPanel => ({
    slot: block.slot, left: block.left - 28, top: block.top - 28, width: block.right - block.left + 56, height: block.bottom - block.top + 56, color: '#141414', opacity: 0.72, radius: 24,
  })

  it('the body\'s panel starts at its own ink, below the headline', () => {
    const [cleared] = clearPanelsOfNeighbours([panelOf(body)], [headline, body])
    expect(cleared.top).toBe(body.top)
    expect(cleared.top + cleared.height).toBe(body.bottom + 28)
  })

  it('with both panelled, each stops at its own ink where they meet', () => {
    const [up, down] = clearPanelsOfNeighbours([panelOf(headline), panelOf(body)], [headline, body])
    expect(up.top + up.height).toBe(headline.bottom)
    expect(down.top).toBe(body.top)
  })

  it('the body moves down clear of the headline\'s letters when the safe area has room, and stays when it has not', () => {
    // 626 − 616 = 10 px of letters over each other, plus the usual air.
    expect(bodyShiftClearOfHeadline(headline, body, 1300)).toBe(626 + TEXT_BLOCK_GAP_PX - 616)
    const moved = { ...body, top: body.top + 18, bottom: body.bottom + 18 }
    expect(moved.top - headline.bottom).toBe(TEXT_BLOCK_GAP_PX)
    // With both panelled after the move, the two panels do not overlap.
    const [up, down] = clearPanelsOfNeighbours([panelOf(headline), panelOf(moved)], [headline, moved])
    expect(up.top + up.height).toBeLessThanOrEqual(down.top)
    // No room below: nothing moves, and the headline is set smaller instead (headlineClearOfCrossings).
    expect(bodyShiftClearOfHeadline(headline, body, 760)).toBe(0)
    // Apart already, or side by side: nothing to move.
    expect(bodyShiftClearOfHeadline({ ...headline, bottom: 600 }, body, 1300)).toBe(0)
    expect(bodyShiftClearOfHeadline(headline, { ...body, left: 970, right: 1040 }, 1300)).toBe(0)
  })

  it('blocks side by side and blocks apart are cleared as before', () => {
    const left: PaintedTextBlock = { slot: 'headline', left: 40, right: 500, top: 300, bottom: 420 }
    const right: PaintedTextBlock = { slot: 'body', left: 520, right: 1000, top: 320, bottom: 400 }
    const [panel] = clearPanelsOfNeighbours([panelOf(right)], [left, right])
    expect(panel.left).toBe(500 + TEXT_BLOCK_GAP_PX)
    const above: PaintedTextBlock = { ...headline, bottom: 580 }
    const [apart] = clearPanelsOfNeighbours([panelOf(body)], [above, body])
    expect(apart.top).toBe(body.top - 28)
  })
})

describe('ENG-2398 — over a photo, a headline gets the treatment the text under it gets', () => {
  const darkType = (box: CarouselTextSlotContract['box'], size: number) => slot(box, {
    align: 'left', verticalAlign: 'top', maxLines: 3, maxWords: 30, typography: { ...typography, family: 'sans', sizePx: size, color: '#1a1a18' },
  })
  // Light where the headline is; pale and dark side by side where the body is (no colour reads on it).
  const photo = () => sharp(Buffer.from(
    `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg"><rect width="${W}" height="${H}" fill="#d9d2c4"/>` +
    `<rect x="0" y="${Math.round(H * 0.6)}" width="${W / 2}" height="${Math.round(H * 0.4)}" fill="#f7f4ec"/>` +
    `<rect x="${W / 2}" y="${Math.round(H * 0.6)}" width="${W / 2}" height="${Math.round(H * 0.4)}" fill="#1f2a3a"/></svg>`,
  )).png().toBuffer()
  const compose = async (background?: Buffer, plainCover = true) => composeSatoriCarouselSlide({
    slide: { headline: 'Bengali disco song lands on radio', body: 'Her song features on an in-game radio station today.' },
    archetype, theme, width: W, height: H,
    headlineSlot: darkType({ x: 0.05, y: 0.4, width: 0.85, height: 0.18 }, 70),
    bodySlot: darkType({ x: 0.05, y: 0.62, width: 0.9, height: 0.12 }, 36),
    ...(background ? { background } : {}),
    ...(plainCover ? { plainCover: true as const } : {}),
  })

  it('the body takes a panel on the photo, so the headline takes one too and reads on it', async () => {
    const result = await compose(await photo())
    expect(result.metrics.colorsUsed).toMatchObject({ bodyPanel: true, headlinePanel: true })
    expect(result.metrics.colorsUsed.headlineBase).toBe('#ffffff')
    expect(result.metrics.colorsUsed.headlineContrast!).toBeGreaterThanOrEqual(4.5)
  })

  it('an inner slide over the same photo is drawn as before: only the plain cover gets it', async () => {
    const inner = await compose(await photo(), false)
    expect(inner.metrics.colorsUsed).toMatchObject({ bodyPanel: true, headlinePanel: false })
    expect(inner.metrics.colorsUsed.headlineBase).toBe('#1a1a18')
  })

  it('on the plain cover, a body whose letters run into the headline\'s moves down clear of them before its panel', async () => {
    const tight = (plainCover: boolean) => composeSatoriCarouselSlide({
      slide: { headline: 'Bengali disco song lands on the radio today', body: 'Her song features on an in-game radio station today.' },
      archetype, theme, width: W, height: H,
      headlineSlot: slot({ x: 0.05, y: 0.4, width: 0.85, height: 0.08 }, { align: 'left', verticalAlign: 'top', maxLines: 3, maxWords: 30, typography: { ...typography, family: 'sans', sizePx: 70, color: '#1a1a18' } }),
      bodySlot: slot({ x: 0.05, y: 0.5, width: 0.9, height: 0.12 }, { align: 'left', verticalAlign: 'top', maxLines: 3, maxWords: 30, typography: { ...typography, family: 'sans', sizePx: 36, color: '#1a1a18' } }),
      background: undefined,
      ...(plainCover ? { plainCover: true as const } : {}),
    })
    const blocksOf = async (plainCover: boolean) => {
      const blocks = (await tight(plainCover)).metrics.textBlocks ?? []
      return { headline: blocks.find((block) => block.slot === 'headline')!, body: blocks.find((block) => block.slot === 'body')! }
    }
    const before = await blocksOf(false)
    expect(before.body.top).toBeLessThan(before.headline.bottom)
    const after = await blocksOf(true)
    expect(after.body.top - after.headline.bottom).toBe(TEXT_BLOCK_GAP_PX)
    expect(after.headline).toEqual(before.headline)
  })

  it('a photo the body reads on, and a slide with no photo, are drawn as before', async () => {
    const calm = await sharp({ create: { width: W, height: H, channels: 3, background: '#e6e1d6' } }).png().toBuffer()
    expect((await compose(calm)).metrics.colorsUsed).toMatchObject({ bodyPanel: false, headlinePanel: false, headlineBase: '#1a1a18' })
    // On the dark page the dark type is set light, as it always was: no panel.
    expect((await compose()).metrics.colorsUsed).toMatchObject({ bodyPanel: false, headlinePanel: false, headlineBase: '#ffffff' })
  })
})
