// @vitest-environment node
// jsdom is a separate realm: the typed array @vercel/og hands to sharp fails sharp's input check
// (see hero-render.smoke.test.ts, which documents the same artifact). Production is plain Node.
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import {
  brandLogoOverlay,
  composeSatoriCarouselSlide,
  highlightSlicesByLine,
  inkGroundReading,
  INK_GROUND_PANEL_OPACITY,
  layoutSatoriSlideText,
  legibilityTreatmentsFor,
  photoEdgeColor,
  wholePhotoSourceFor,
  resolveArchetypeRenderTheme,
  underCopyGradientRegions,
  withoutBareEllipsis,
  TEXT_BLOCK_GAP_PX,
  type ComposeSatoriSlideParams,
} from './carousel-satori-compositor'
import { blendCopyGradient, blendReferenceScrims, FULL_BLEED_COPY_CONTRAST } from './carousel-photo-full-bleed'
import { CONTAINED_PHOTO_WORD_GAP_PX, fitPhotoToWindow, PHOTO_PASTE_MAX_UPSCALE } from './carousel-photo-window'
import { registerUploadedHeadingFont } from './carousel-satori-fonts'
import { FRAUNCES_SERIF_FACE } from '@/lib/content/carousel-font-registry'
import { hasOverlayFont } from './overlay-text-layer'
import type { CarouselRenderTheme } from './carousel-render-contract'
import type { CarouselReferenceLayout, CarouselSlideArchetype, CarouselTextSlotContract } from './carousel-style-profile'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from './carousel-style-profile'
import { buildCarouselQaSnapshot, SECONDARY_BODY_SHORTENED_CODE } from './carousel-qa-snapshot'
import { resolveCarouselSafeAreaContract } from './carousel-safe-areas'

const W = 540
const H = 675

const archetype = {
  id: 'cover', role: 'cover', mediaMode: 'full_bleed', imageHeightPercent: 0, imageInsetPx: 0,
  imageRadiusPx: 0, textAlign: 'left', contentTopGapPx: 16, backgroundTreatment: 'solid',
  headingFamily: 'sans', headingWeight: 700, headingUppercase: false, headingSizePx: 40,
  headingLineHeight: 1.1, bodyWeight: 500, gradientAnchorXPercent: 50, gradientAnchorYPercent: 100,
  gradientRadiusPercent: 80, gradientOpacity: 0.5,
  slots: {} as never, colors: { background: '#101418', foreground: '#ffffff', accent: '#4fd1b5' },
} as unknown as CarouselSlideArchetype

function slot(overrides: Partial<CarouselTextSlotContract> = {}): CarouselTextSlotContract {
  return {
    presence: 'required',
    box: { x: 0.08, y: 0.62, width: 0.84, height: 0.2 },
    align: 'left', verticalAlign: 'top',
    targetLines: 2, minLines: 1, maxLines: 3, minWords: 1, maxWords: 40,
    overflow: 'rewrite',
    ...overrides,
  } as CarouselTextSlotContract
}

const theme = { background: '#101418', foreground: '#ffffff', accent: '#4fd1b5' }

describe('composeSatoriCarouselSlide', () => {
  it('renders headline with a colored highlight run, body, and returns both composite and clean bg', async () => {
    const result = await composeSatoriCarouselSlide({
      slide: { headline: 'Why Gold Rises When the Dollar Falls', body: 'A five-decade inverse relationship.', highlightPhrase: 'Dollar Falls' },
      archetype, headlineSlot: slot(), bodySlot: slot({ box: { x: 0.08, y: 0.84, width: 0.84, height: 0.12 } }),
      theme, width: W, height: H,
    })
    const meta = await sharp(result.composite).metadata()
    expect([meta.width, meta.height]).toEqual([W, H])
    expect(result.metrics.headline!.lines).toBeGreaterThan(0)
    expect(result.metrics.body!.lines).toBeGreaterThan(0)
    expect(result.metrics.highlightRun).toBe('rendered')
    // The clean background must NOT contain the text — composite and bg differ.
    expect(Buffer.compare(result.composite, result.background)).not.toBe(0)
  })

  it('renders semantic emphasis runs accurately for centered headlines', async () => {
    const result = await composeSatoriCarouselSlide({
      slide: { headline: 'Gold and the Dollar', highlightPhrase: 'Dollar' },
      archetype, headlineSlot: slot({
        align: 'center',
        colorSemantics: {
          baseColor: '#ffffff', emphasisColor: '#e6bd32', emphasisMode: 'phrase',
          confidence: 0.92, observedRuns: [],
        },
      }), bodySlot: slot({ presence: 'forbidden' }),
      theme, width: W, height: H,
    })
    expect(result.metrics.highlightRun).toBe('rendered')
    expect(result.metrics.colorsUsed).toMatchObject({
      headlineBase: '#ffffff', headlineEmphasis: '#e6bd32',
    })
  })

  it('shrinks then truncates copy that cannot fit the slot, and records it', async () => {
    const result = await composeSatoriCarouselSlide({
      slide: { headline: 'An extremely long headline that keeps going well past any reasonable slot capacity for a single line' },
      archetype, headlineSlot: slot({ maxLines: 1, targetLines: 1 }), bodySlot: slot({ presence: 'forbidden' }),
      theme, width: W, height: H,
    })
    expect(result.metrics.headline!.truncated).toBe(true)
    expect(result.metrics.headline!.fitScale).toBeLessThan(1)
  })

  it('composites a logo at measured aspect inside the detected reference slot', async () => {
    const wideLogo = await sharp({ create: { width: 400, height: 80, channels: 4, background: '#ff0000' } }).png().toBuffer()
    const withLogo = await composeSatoriCarouselSlide({
      slide: { headline: 'Headline' }, archetype, headlineSlot: slot(), bodySlot: slot({ presence: 'forbidden' }),
      theme, width: W, height: H, logo: wideLogo,
      referenceLayout: {
        logoSlot: { box: { x: 0.7, y: 0.08, width: 0.2, height: 0.08 }, confidence: 0.94 },
        source: 'reconciled_component_analysis', confidence: 0.94, warnings: [],
      },
    })
    // The detected slot is used, while the original 5:1 aspect remains intact inside it.
    const raw = await sharp(withLogo.composite).raw().toBuffer({ resolveWithObject: true })
    const px = (x: number, y: number) => {
      const i = (y * raw.info.width + x) * raw.info.channels
      return [raw.data[i], raw.data[i + 1], raw.data[i + 2]]
    }
    expect(px(400, 75)[0]).toBeGreaterThan(200)
    expect(px(400, 75)[1]).toBeLessThan(80)
    expect(px(400, 100)[0]).toBeLessThan(120)
  })

  // ENG-803 — the brand's setting wins over the reference slot, and the logo hugs the corner it names.
  it('stamps the logo in the brand\'s chosen corner, not the reference slot, hugging that edge', async () => {
    const wideLogo = await sharp({ create: { width: 400, height: 80, channels: 4, background: '#ff0000' } }).png().toBuffer()
    const layer = await brandLogoOverlay({
      logo: wideLogo, width: 1080, height: 1350,
      logoPlacement: { position: 'bottom-left', size: 'small' },
      detectedBox: { x: 0.7, y: 0.08, width: 0.2, height: 0.08 },
    })
    const meta = await sharp(layer!.input as Buffer).metadata()
    // Small = 10% of 1080 wide; the 5:1 logo fills the width and keeps its aspect.
    expect(meta.width).toBe(108)
    expect(layer!.left).toBe(Math.round(0.04 * 1080))
    // Bottom-aligned inside its box: its lower edge sits 4% above the canvas bottom.
    expect((layer!.top ?? 0) + (meta.height ?? 0)).toBe(Math.round((0.96 - 0.08) * 1350) + Math.round(0.08 * 1350))
  })

  it('without a setting keeps today\'s placement: the reference slot, logo centred in it', async () => {
    const wideLogo = await sharp({ create: { width: 400, height: 80, channels: 4, background: '#ff0000' } }).png().toBuffer()
    const layer = await brandLogoOverlay({
      logo: wideLogo, width: 1080, height: 1350,
      detectedBox: { x: 0.7, y: 0.08, width: 0.2, height: 0.08 },
    })
    expect(layer!.left).toBe(Math.round(0.7 * 1080))
  })

  it('the composed slide carries the logo in the chosen corner when the theme has a setting', async () => {
    const redLogo = await sharp({ create: { width: 200, height: 200, channels: 4, background: '#ff0000' } }).png().toBuffer()
    const result = await composeSatoriCarouselSlide({
      slide: { headline: '' }, archetype: { ...archetype, gradientOpacity: 0 } as CarouselSlideArchetype,
      headlineSlot: slot({ presence: 'forbidden' }), bodySlot: slot({ presence: 'forbidden' }),
      theme: { ...theme, logoPlacement: { position: 'bottom-right', size: 'large' } }, width: W, height: H, logo: redLogo,
    })
    const raw = await sharp(result.composite).raw().toBuffer({ resolveWithObject: true })
    const red = (x: number, y: number) => raw.data[(y * raw.info.width + x) * raw.info.channels] > 200
    // Large box bottom-right on 540x675: x 0.76–0.96, y 0.80–0.96 → the square logo hugs the right edge.
    expect(red(Math.round(0.94 * W), Math.round(0.9 * H))).toBe(true)
    // The top-right default spot stays empty.
    expect(red(Math.round(0.9 * W), Math.round(0.08 * H))).toBe(false)
  })

  it('places a text-free generated visual inside the detected media box', async () => {
    const visual = await sharp({ create: { width: 300, height: 300, channels: 4, background: '#ff0000' } }).png().toBuffer()
    const referenceLayout: CarouselReferenceLayout = {
      mediaBox: { x: 0.1, y: 0.2, width: 0.5, height: 0.4 },
      source: 'reconciled_component_analysis', confidence: 0.94, warnings: [],
    }
    const result = await composeSatoriCarouselSlide({
      slide: { headline: '' },
      archetype: { ...archetype, gradientOpacity: 0 } as CarouselSlideArchetype,
      headlineSlot: slot({ presence: 'forbidden' }), bodySlot: slot({ presence: 'forbidden' }),
      theme, width: W, height: H, background: visual, referenceLayout,
    })
    const raw = await sharp(result.background).raw().toBuffer({ resolveWithObject: true })
    const px = (x: number, y: number) => {
      const i = (y * raw.info.width + x) * raw.info.channels
      return [raw.data[i], raw.data[i + 1], raw.data[i + 2]]
    }
    expect(px(100, 180)[0]).toBeGreaterThan(220)
    expect(px(20, 20)).toEqual([16, 20, 24])
  })

  it('empty copy renders background-only without throwing', async () => {
    const result = await composeSatoriCarouselSlide({
      slide: { headline: '' }, archetype, headlineSlot: slot(), bodySlot: slot(),
      theme, width: W, height: H,
    })
    expect(result.metrics.headline).toBeNull()
    expect(result.metrics.body).toBeNull()
    expect((await sharp(result.composite).metadata()).width).toBe(W)
  })

  it('corrects dark reference text on a dark rendered background', async () => {
    const darkTypography = {
      family: 'sans' as const,
      sizePx: 40,
      weight: 700,
      lineHeight: 1.1,
      letterSpacingEm: 0,
      color: '#111111',
    }
    const result = await composeSatoriCarouselSlide({
      slide: { headline: 'Readable headline', body: 'Readable supporting copy.' },
      archetype: { ...archetype, gradientOpacity: 0 } as CarouselSlideArchetype,
      headlineSlot: slot({ typography: darkTypography }),
      bodySlot: slot({
        box: { x: 0.08, y: 0.84, width: 0.84, height: 0.12 },
        typography: darkTypography,
      }),
      theme: { ...theme, background: '#050505' },
      width: W,
      height: H,
    })

    expect(result.metrics.colorsUsed).toMatchObject({
      headlineRequested: '#111111',
      headlineBase: '#ffffff',
      headlineAdjusted: true,
      bodyRequested: '#111111',
      bodyBase: '#ffffff',
      bodyAdjusted: true,
    })
    expect(result.metrics.colorsUsed.headlineContrast).toBeGreaterThanOrEqual(3)
    expect(result.metrics.colorsUsed.bodyContrast).toBeGreaterThanOrEqual(4.5)
  })

  it('uses one archetype palette while preserving manually approved roles', () => {
    const renderTheme = {
      ...theme,
      surface: '#202428', muted: '#777777', headingFont: 'Arial', bodyFont: 'Arial',
      brandName: 'A47',
    } as CarouselRenderTheme
    expect(resolveArchetypeRenderTheme(renderTheme, archetype)).toMatchObject(archetype.colors!)
    expect(resolveArchetypeRenderTheme({
      ...renderTheme,
      background: '#222222',
      colorProvenance: { background: 'manual' },
    }, archetype).background).toBe('#222222')
  })
})

describe('U2 — brand fonts', () => {
  it('condensed archetype typesets Bebas, sans body typesets Montserrat — recorded in fontsUsed', async () => {
    const result = await composeSatoriCarouselSlide({
      slide: { headline: 'Gold Explainer', body: 'Body copy.' },
      archetype: { ...archetype, headingFamily: 'condensed_sans' } as never,
      headlineSlot: slot(), bodySlot: slot({ box: { x: 0.08, y: 0.86, width: 0.84, height: 0.1 } }),
      theme, width: W, height: H,
    })
    expect(result.metrics.fontsUsed.headline).toBe('Bebas Neue')
    expect(result.metrics.fontsUsed.body).toBe('Montserrat')
    expect(result.metrics.uploadedFont).toBe('absent')
  })

  it('an unusable uploaded font is REPORTED and falls back to the category face', async () => {
    const result = await composeSatoriCarouselSlide({
      slide: { headline: 'Gold Explainer' },
      archetype, headlineSlot: slot(), bodySlot: slot({ presence: 'forbidden' }),
      theme: {
        ...theme,
        headingFontDataUrl: 'data:font/woff2;base64,AAAA',
        headingFontResolvedName: 'ClientFace',
        fontProvenance: { heading: { source: 'workspace_upload' } as never },
      },
      width: W, height: H,
    })
    expect(result.metrics.uploadedFont).toBe('unusable')
    expect(result.metrics.fontsUsed.headline).toBe('Montserrat')
  })

  it('does not register bundled Newsreader-Variable into the shared overlay cache', async () => {
    const dataUrl = `data:font/ttf;base64,${Buffer.alloc(32).toString('base64')}`
    const result = registerUploadedHeadingFont(dataUrl, 'Newsreader', {
      variable: true,
      source: 'bundled',
    })
    expect(result).toEqual({ status: 'absent' })
    expect(hasOverlayFont('Newsreader')).toBe(false)
    const laidOut = await layoutSatoriSlideText({
      slide: { headline: 'Serif Headline' },
      archetype: { ...archetype, headingFamily: 'serif' } as never,
      headlineSlot: slot(), bodySlot: slot({ presence: 'forbidden' }),
      theme: {
        ...theme,
        headingFontDataUrl: dataUrl,
        headingFontResolvedName: 'Newsreader',
        headingFontVariable: true,
        fontProvenance: { heading: { source: 'bundled' } as never },
      },
      width: W, height: H,
    })
    expect(laidOut.metrics.uploadedFont).toBe('absent')
    // ENG-535: the serif slot used to land on Montserrat — a SANS — purely because no static serif
    // existed to register. One ships now, so serif resolves to the bundled Fraunces instance. What
    // this test actually guards is unchanged and asserted above: Newsreader-Variable stays out of
    // the shared cache, because satori's parser throws on its `fvar` table.
    expect(laidOut.metrics.fontsUsed.headline).toBe(FRAUNCES_SERIF_FACE.family)
    expect(laidOut.metrics.fontsUsed.headline).not.toBe('Newsreader')
  })

  it('a variable workspace upload is unusable and does not join the cache', () => {
    const dataUrl = `data:font/ttf;base64,${Buffer.alloc(32).toString('base64')}`
    const result = registerUploadedHeadingFont(dataUrl, 'ClientVariable', {
      variable: true,
      source: 'workspace_upload',
    })
    expect(result).toEqual({ status: 'unusable' })
    expect(hasOverlayFont('ClientVariable')).toBe(false)
  })

  it('concurrent renders with different families do not corrupt the glyph cache (mutex)', async () => {
    const render = (family: string) => composeSatoriCarouselSlide({
      slide: { headline: 'Concurrent Render Test' },
      archetype: { ...archetype, headingFamily: family } as never,
      headlineSlot: slot(), bodySlot: slot({ presence: 'forbidden' }),
      theme, width: W, height: H,
    })
    const results = await Promise.all([render('condensed_sans'), render('serif'), render('heavy_sans'), render('sans')])
    expect(results).toHaveLength(4)
    for (const r of results) expect(r.metrics.headline!.lines).toBeGreaterThan(0)
  })
})

describe('safe-area enforcement (ENG-416)', () => {
  // The default archetypes are authored for the production 1080x1350 plane; a contract must be
  // resolved against the canvas its copy budgets will be measured on.
  const PW = 1080
  const PH = 1350
  const contract = resolveCarouselSafeAreaContract({
    profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
    slide: { position: 3, kind: 'receipt', styleArchetypeRole: 'text_editorial' },
    canvas: { width: PW, height: PH },
    hasBrandMark: true,
  })

  it('paints into the resolved slot box, not the raw slot box that crosses the logo', async () => {
    const raw = slot({ box: { x: 0.0, y: 0.0, width: 1, height: 0.3 }, maxLines: 2 })
    const result = await layoutSatoriSlideText({
      slide: { headline: 'Bahrain pays the fee' },
      archetype, headlineSlot: raw, bodySlot: slot({ presence: 'forbidden' }),
      theme, width: PW, height: PH, safeArea: contract,
    })

    const headline = result.items[0]
    expect(headline.x).toBeGreaterThanOrEqual(contract.slots.headline.box.x * PW)
    expect(result.metrics.safeArea?.status).toBe('pass')
  })

  it('reports a geometry verdict for what was painted', async () => {
    const result = await layoutSatoriSlideText({
      slide: { headline: 'Bahrain pays the fee', body: 'Malaysia funds track preparation.' },
      archetype,
      headlineSlot: slot({ box: contract.slots.headline.requestedBox }),
      bodySlot: slot({ box: contract.slots.body.requestedBox }),
      theme, width: PW, height: PH, safeArea: contract,
    })

    const audit = result.metrics.safeArea!
    expect(audit.status).toBe('pass')
    expect(audit.slots.map((entry) => entry.name)).toContain('headline')
    expect(audit.protectedRegions.some((region) => region.kind === 'logo')).toBe(true)
  })

  it('leaves the raw slot geometry alone when no contract is supplied', async () => {
    const result = await layoutSatoriSlideText({
      slide: { headline: 'Bahrain pays the fee' },
      archetype, headlineSlot: slot(), bodySlot: slot({ presence: 'forbidden' }),
      theme, width: W, height: H,
    })

    expect(result.metrics.safeArea).toBeNull()
    expect(result.items[0].x).toBe(Math.round(0.08 * W))
  })

  /**
   * ENG-416 pre-merge review, 2026-08-31. A `forbidden` eyebrow means the contract found no STRIP
   * above the headline — which it does for any reference layout whose headline is the topmost
   * measured box, since `margins.top` is derived from a union that includes the headline. Reading
   * that as "this slide has no eyebrow" deleted copy: the compositor painted the eyebrow above the
   * headline before this contract existed (and until ENG-685 every non-cover slide carried a
   * renderer-invented one; now only a stored eyebrow reaches here, which must survive the same way).
   */
  it('still paints the eyebrow when the contract resolved no strip for it', async () => {
    const contract = resolveCarouselSafeAreaContract({
      profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      slide: { position: 2, kind: 'receipt' },
      canvas: { width: W, height: H },
    })
    const noStrip = {
      ...contract,
      slots: {
        ...contract.slots,
        eyebrow: {
          ...contract.slots.eyebrow,
          presence: 'forbidden' as const,
          box: { ...contract.slots.eyebrow.box, height: 0 },
        },
      },
    }

    const result = await layoutSatoriSlideText({
      slide: { headline: 'Bahrain pays the fee', eyebrow: 'Why it matters' },
      archetype,
      headlineSlot: slot({ box: contract.slots.headline.requestedBox }),
      bodySlot: slot({ presence: 'forbidden' }),
      theme, width: W, height: H, safeArea: noStrip,
    })

    expect(result.items.map((item) => item.text)).toContain('Why it matters')
  })

  it('ENG-685 / ENG-686 — a blank end card paints no headline and no eyebrow', async () => {
    // Aurum Story 2026-09-15, variant ce83ceca: `closing_community_cta` — headline forbidden, body
    // is the follow line. The loader used to hand the compositor `headline: 'Update 5'`, which
    // `normalizeCarouselCopyForSlots` then merged into the body. Blank in, nothing painted.
    const result = await layoutSatoriSlideText({
      slide: { headline: '', body: 'Follow @aurumstory for the human side of every IPO', eyebrow: undefined },
      archetype,
      headlineSlot: slot({ presence: 'forbidden' }),
      bodySlot: slot({ box: contract.slots.body.requestedBox }),
      theme, width: PW, height: PH, safeArea: contract,
    })

    // Body lines are painted one item per wrapped line; joined, they are the follow line and
    // nothing else.
    expect(result.items.map((item) => item.text).join(' ')).toBe('Follow @aurumstory for the human side of every IPO')
    expect(result.metrics.headline).toBeNull()
  })
})

describe('ENG-759 — legibility panel and end card', () => {
  // A photo with both bright and dark ground under the text box — a face against a wall — so no
  // single colour reads across the sampled region: white fails on the bright half, black on the dark.
  const busyPhoto = () => sharp(Buffer.from(
    `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">` +
    `<rect width="${W}" height="${H}" fill="#f2efe8"/>` +
    `<rect x="${Math.round(W * 0.5)}" y="0" width="${Math.round(W * 0.5)}" height="${H}" fill="#14171b"/></svg>`,
  )).png().toBuffer()
  const noScrim = { ...archetype, gradientOpacity: 0 } as unknown as CarouselSlideArchetype
  const paleTheme = { background: '#eef2f6', foreground: '#ffffff', accent: '#4fd1b5' }

  it('text over a photo that is bright on one side and dark on the other gets a panel and a colour that reads', async () => {
    const result = await composeSatoriCarouselSlide({
      slide: { headline: 'Pardon hinges on RM50 million fine payment', body: 'The conditional pardon sets a precedent.' },
      archetype: noScrim, headlineSlot: slot(), bodySlot: slot({ box: { x: 0.08, y: 0.84, width: 0.84, height: 0.12 } }),
      theme: paleTheme, width: W, height: H, background: await busyPhoto(),
    })
    expect(result.metrics.colorsUsed.headlinePanel).toBe(true)
    expect(result.metrics.colorsUsed.bodyPanel).toBe(true)
    expect(result.metrics.colorsUsed.headlineContrast!).toBeGreaterThanOrEqual(3)
    expect(result.metrics.colorsUsed.bodyContrast!).toBeGreaterThanOrEqual(4.5)
    // The panel hugs the painted lines, not the slot: a short headline in a tall slot gets a panel
    // far shorter than the slot (on staging a slot-sized panel covered the face the operator asked for).
    const tallSlot = slot({ box: { x: 0.08, y: 0.4, width: 0.84, height: 0.42 } })
    const laidOut = await layoutSatoriSlideText({
      slide: { headline: 'Pardon hinges on the fine', body: 'The conditional pardon sets a precedent.' },
      archetype: noScrim, headlineSlot: tallSlot, bodySlot: slot({ box: { x: 0.08, y: 0.84, width: 0.84, height: 0.12 } }),
      theme: paleTheme, width: W, height: H, background: await busyPhoto(),
    })
    const headlinePanel = laidOut.panels.find((panel) => panel.slot === 'headline')!
    expect(headlinePanel.height).toBeLessThan(Math.round(H * 0.42 * 0.75))
    expect(headlinePanel.height).toBeGreaterThan(laidOut.metrics.headline!.fontSizePx)
  })

  it('text that already reads gets no panel', async () => {
    const result = await composeSatoriCarouselSlide({
      slide: { headline: 'Why Gold Rises', body: 'A five-decade inverse relationship.' },
      archetype: noScrim, headlineSlot: slot(), bodySlot: slot({ box: { x: 0.08, y: 0.84, width: 0.84, height: 0.12 } }),
      theme, width: W, height: H,
    })
    expect(result.metrics.colorsUsed.headlinePanel).toBe(false)
    expect(result.metrics.colorsUsed.bodyPanel).toBe(false)
  })

  it('a body-only brand end card keeps the reference line size — the larger type failed the slide on staging b209f40e', async () => {
    const endCard = await composeSatoriCarouselSlide({
      slide: { headline: '', body: 'House arrest until 2028', styleArchetypeRole: 'close_cta' },
      archetype: noScrim, headlineSlot: slot({ presence: 'forbidden' }), bodySlot: slot({ box: { x: 0.1, y: 0.45, width: 0.8, height: 0.2 }, typography: { sizePx: 22 } as never }),
      theme, width: W, height: H,
    })
    expect(endCard.metrics.body!.fontSizePx).toBeLessThanOrEqual(22)
    expect(endCard.metrics.body!.fitScale).toBe(1)
  })

  describe('ENG-845 — a web photo is credited in the caption, never on the slide', () => {
  it('draws no credit and no pill, even when a caller still hands the old credit param in', async () => {
    // The param was removed; a stale caller spreading it in must still get a clean slide.
    const stale = { photoCredit: 'Photo: reuters.com' } as object
    const laidOut = await layoutSatoriSlideText({
      slide: { headline: 'A pardon with conditions', body: 'The board set a fine.' },
      archetype: noScrim, headlineSlot: slot(), bodySlot: slot({ box: { x: 0.08, y: 0.84, width: 0.84, height: 0.12 } }),
      theme: paleTheme, width: W, height: H, background: await busyPhoto(),
      referenceLayout: { mediaBox: { x: 0.1, y: 0.1, width: 0.8, height: 0.5 } } as never,
      ...stale,
    })
    expect(laidOut.items.some((item) => item.text.startsWith('Photo:'))).toBe(false)
    expect(laidOut.panels.some((panel) => (panel.slot as string) === 'credit')).toBe(false)
    expect((laidOut.metrics as unknown as Record<string, unknown>).photoCredit).toBeUndefined()
  })
})
})

describe('ENG-762 — the second text block', () => {
  it('draws newline rows in its own box at one shared size and reports the lines', async () => {
    const secondarySlot = slot({
      presence: 'optional',
      box: { x: 0.15, y: 0.18, width: 0.7, height: 0.17 },
      maxLines: 5, maxWords: 30, minWords: 2,
      typography: { family: 'sans', sizePx: 29, weight: 400, lineHeight: 1.45, letterSpacingEm: 0, color: '#111111' },
    })
    const laidOut = await layoutSatoriSlideText({
      slide: { headline: 'Najib in Kuala Lumpur', secondaryBody: 'Fine: RM50 million\nTerm: to August 2028\nBreach: back to prison' },
      archetype, headlineSlot: slot(), bodySlot: slot({ presence: 'forbidden' }),
      secondaryBodySlot: secondarySlot,
      theme, width: W, height: H,
    })
    const rows = laidOut.items.filter((item) => /^(Fine|Term|Breach):/.test(item.text))
    expect(rows).toHaveLength(3)
    expect(new Set(rows.map((row) => row.fontSize)).size).toBe(1)
    expect(rows.every((row) => row.x === Math.round(0.15 * W))).toBe(true)
    expect(laidOut.metrics.secondaryBody).toMatchObject({ lines: 3, truncated: false })
  })

  // ENG-2413 — the Disco Jazz deck's slide 2 showed "Beyond / traditional": the block was cut to its
  // line count, with no mark, though its box had room for every word.
  const narrow = (height: number, maxLines = 2) => slot({
    presence: 'optional',
    box: { x: 0.08, y: 0.55, width: 0.3, height },
    maxLines, maxWords: 20, minWords: 1,
    typography: { family: 'sans', sizePx: 28, weight: 400, lineHeight: 1.2, letterSpacingEm: 0, color: '#111111' },
  })
  const secondaryWords = (laidOut: Awaited<ReturnType<typeof layoutSatoriSlideText>>, first: string) => {
    const start = laidOut.items.findIndex((item) => item.text.startsWith(first))
    return laidOut.items.slice(start, start + (laidOut.metrics.secondaryBody?.lines ?? 0)).map((item) => item.text).join(' ')
  }

  it('ENG-2413 — a block its box has room for shows every word, past its line count', async () => {
    const laidOut = await layoutSatoriSlideText({
      slide: { headline: 'Disco Jazz', secondaryBody: 'Beyond traditional Bengali music' },
      archetype, headlineSlot: slot(), bodySlot: slot({ presence: 'forbidden' }),
      secondaryBodySlot: narrow(0.2),
      theme, width: W, height: H,
    })
    expect(laidOut.metrics.secondaryBody).toMatchObject({ truncated: false })
    expect(laidOut.metrics.secondaryBody!.lines).toBeGreaterThan(2)
    expect(secondaryWords(laidOut, 'Beyond')).toBe('Beyond traditional Bengali music')
  })

  it('ENG-2413 — a block too long for its box even at its smallest ends on "…", and says it was cut', async () => {
    const laidOut = await layoutSatoriSlideText({
      slide: { headline: 'Disco Jazz', secondaryBody: 'Beyond traditional Bengali music' },
      archetype, headlineSlot: slot(), bodySlot: slot({ presence: 'forbidden' }),
      secondaryBodySlot: narrow(0.02),
      theme, width: W, height: H,
    })
    expect(laidOut.metrics.secondaryBody).toMatchObject({ truncated: true })
    const drawn = secondaryWords(laidOut, 'Beyond')
    expect(drawn.endsWith('…')).toBe(true)
    // ENG-2434 — the cut is between words ("Beyond / traditiona…" on staging `ec2c2fdf`).
    const drawnWords = drawn.slice(0, -1).split(' ')
    expect(drawnWords).toEqual('Beyond traditional Bengali music'.split(' ').slice(0, drawnWords.length))
    // The cut goes in front of a reviewer.
    const snapshot = buildCarouselQaSnapshot({
      runId: 'run-1', contentOutputId: 'output-1', phase: 'complete', expectedSlideCount: 1, imageUrls: ['u1'],
      renderMetadata: { layout_metrics: [{ position: 1, secondaryBodyShortened: true }] },
    })
    expect(snapshot.slides[0].reasonCodes).toContain(SECONDARY_BODY_SHORTENED_CODE)
  })

  it('ENG-2413 — label rows that do not fit: the rows that do are kept whole, the rest left out, and the cut is flagged', async () => {
    const laidOut = await layoutSatoriSlideText({
      slide: { headline: 'Najib in Kuala Lumpur', secondaryBody: 'Fine: RM50 million\nTerm: to August 2028\nBreach: back to prison' },
      archetype, headlineSlot: slot(), bodySlot: slot({ presence: 'forbidden' }),
      secondaryBodySlot: slot({ presence: 'optional', box: { x: 0.15, y: 0.18, width: 0.7, height: 0.02 }, maxLines: 2, maxWords: 30, minWords: 2, typography: { family: 'sans', sizePx: 29, weight: 400, lineHeight: 1.45, letterSpacingEm: 0, color: '#111111' } }),
      theme, width: W, height: H,
    })
    expect(laidOut.metrics.secondaryBody).toMatchObject({ lines: 2, truncated: true })
    const texts = laidOut.items.map((item) => item.text)
    expect(texts).toContain('Fine: RM50 million')
    expect(texts).toContain('Term: to August 2028')
    // Never two labels run together on one line.
    expect(texts.some((text) => text.includes('2028 Breach'))).toBe(false)
  })

  it('ENG-2413 review — copy with its own "…" that fits is no cut', async () => {
    const laidOut = await layoutSatoriSlideText({
      slide: { headline: 'Disco Jazz', secondaryBody: 'New season soon…' },
      archetype, headlineSlot: slot(), bodySlot: slot({ presence: 'forbidden' }),
      secondaryBodySlot: narrow(0.2),
      theme, width: W, height: H,
    })
    expect(laidOut.metrics.secondaryBody).toMatchObject({ truncated: false })
  })

  it('without a slot nothing is drawn, whatever the copy says', async () => {
    const laidOut = await layoutSatoriSlideText({
      slide: { headline: 'Najib in Kuala Lumpur', secondaryBody: 'Fine: RM50 million' },
      archetype, headlineSlot: slot(), bodySlot: slot({ presence: 'forbidden' }),
      theme, width: W, height: H,
    })
    expect(laidOut.items.some((item) => item.text.startsWith('Fine:'))).toBe(false)
    expect(laidOut.metrics.secondaryBody).toBeUndefined()
  })
})

describe('ENG-762 (4) — a fade is painted only where text sits on the photo', () => {
  const panel = { type: 'solid_panel' as const, color: '#282420', source: 'pixel_measurement' as const, opacity: 1, confidence: 0.8, box: { x: 0, y: 0.672, width: 1, height: 0.328 } }
  const fade = { type: 'linear_fade' as const, color: '#000000', source: 'vision' as const, opacity: 0.45, confidence: 0.85, direction: 'bottom_to_top' as const, startPercent: 0, endPercent: 100, box: { x: 0, y: 0.45, width: 1, height: 0.55 } }
  const layout = { source: 'reconciled_component_analysis' as const, confidence: 0.9, warnings: [], mediaBox: { x: 0, y: 0, width: 1, height: 0.672 }, backgroundTreatment: panel, overlayTreatments: [fade] }

  it('drops the fade when every text slot sits on the opaque panel', () => {
    const kept = legibilityTreatmentsFor({
      referenceLayout: layout,
      headlineSlot: slot({ presence: 'forbidden' }),
      bodySlot: slot({ box: { x: 0.09, y: 0.722, width: 0.81, height: 0.19 } }),
    })
    expect(kept.map((treatment) => treatment.type)).toEqual(['solid_panel'])
  })

  it('keeps the fade when a text slot sits on the photo, and keeps everything without a panel', () => {
    const kept = legibilityTreatmentsFor({
      referenceLayout: layout,
      headlineSlot: slot({ box: { x: 0.09, y: 0.5, width: 0.81, height: 0.1 } }),
      bodySlot: slot({ box: { x: 0.09, y: 0.722, width: 0.81, height: 0.19 } }),
    })
    expect(kept.map((treatment) => treatment.type)).toEqual(['solid_panel', 'linear_fade'])
    const noPanel = legibilityTreatmentsFor({
      referenceLayout: { ...layout, backgroundTreatment: undefined },
      headlineSlot: slot({ presence: 'forbidden' }),
      bodySlot: slot({ box: { x: 0.09, y: 0.722, width: 0.81, height: 0.19 } }),
    })
    expect(noPanel.map((treatment) => treatment.type)).toEqual(['linear_fade'])
  })
})

describe('ENG-916 — a clamp never shows a lone "…" where a line of copy was', () => {
  it('prod 4045779e: the body joined onto the headline ends on the headline\'s sentence, not "NAME. …"', () => {
    expect(withoutBareEllipsis(['Trump\'s “Super Intelligence”', 'order tells federal agencies, not', 'companies, to use the new name. …']))
      .toEqual(['Trump\'s “Super Intelligence”', 'order tells federal agencies, not', 'companies, to use the new name.'])
  })
  it('a clipped start of the next sentence goes with the ellipsis', () => {
    expect(withoutBareEllipsis(['companies, to use the new name. The X…'])).toEqual(['companies, to use the new name.'])
  })
  it('a line that is only "…" is dropped', () => {
    expect(withoutBareEllipsis(['A full headline.', '…'])).toEqual(['A full headline.'])
    expect(withoutBareEllipsis(['…'])).toEqual([])
  })
  it('a clamp inside one sentence keeps its ellipsis, and an early abbreviation is not a sentence end', () => {
    expect(withoutBareEllipsis(['The order tells federal agen…'])).toEqual(['The order tells federal agen…'])
    expect(withoutBareEllipsis(['U.S. Agencies must adopt the new name within thirty days of the or…'])).toEqual(['U.S. Agencies must adopt the new name within thirty days of the or…'])
    expect(withoutBareEllipsis(['No clamp here'])).toEqual(['No clamp here'])
  })
})

describe('ENG-2208 — a painted deck\'s template slide: the paste\'s photo crop and copy gradient', () => {
  const fade = { type: 'linear_fade', box: { x: 0, y: 0.45, width: 1, height: 0.55 }, color: '#000000', opacity: 0.86, direction: 'top_to_bottom', startPercent: 0, endPercent: 50, confidence: 1, source: 'pixel_measurement' }
  const underTint = { mediaBox: { x: 0, y: 0, width: 1, height: 1 }, overlayTreatments: [fade] } as unknown as CarouselReferenceLayout
  const scrims = [{ side: 'bottom' as const, extent: 0.45, opacity: 0.5, bandPx: 200 }]
  const base = async (extra: Partial<ComposeSatoriSlideParams> = {}): Promise<ComposeSatoriSlideParams> => ({
    slide: { headline: 'Island resort opens to visitors', body: 'Eight hundred residences are planned on the island.' },
    archetype, headlineSlot: slot({ box: { x: 0.08, y: 0.68, width: 0.84, height: 0.14 } }), bodySlot: slot({ box: { x: 0.08, y: 0.84, width: 0.84, height: 0.1 } }),
    theme, width: W, height: H, referenceLayout: underTint,
    background: await sharp({ create: { width: 800, height: 1000, channels: 3, background: '#e8e4dc' } }).png().toBuffer(),
    ...extra,
  })

  it('draws the full-bleed paste\'s gradient (`blendCopyGradient`) on the same photo, under the words it lays, in place of the fade and the archetype scrim', async () => {
    const params = await base({ photoFit: { protect: [] }, underCopyGradient: { scrims } })
    const result = await composeSatoriCarouselSlide(params)
    // The paste's own functions on the same photo layer and the template's own copy regions.
    const fitted = await fitPhotoToWindow(params.background!, W, H, { maxUpscale: Number.POSITIVE_INFINITY })
    const layer = Float32Array.from(fitted.raw)
    blendReferenceScrims(layer, W, H, scrims)
    const box = { x0: 0, y0: 0, x1: W, y1: H }
    const regions = underCopyGradientRegions(params)
    expect(regions).toHaveLength(2)
    const expected = blendCopyGradient({ layer, box, regions })
    if ('refused' in expected) throw new Error('refused')
    expect(result.metrics.underCopyGradient).toMatchObject({ scrims: expected.scrims })
    const gradient = result.metrics.underCopyGradient as { scrims: Array<{ side: string; color: string; opacity: number; solidFrom: number }>; minContrast: number }
    expect(gradient.scrims[0]).toMatchObject({ side: 'bottom', color: 'black' })
    expect(gradient.scrims[0].opacity).toBeGreaterThan(0.4)
    // Solid from where the headline's ink starts, as the paste's from where its words start.
    expect(gradient.scrims[0].solidFrom).toBe(Math.min(...regions.map(({ region }) => region.y0)))
    expect(gradient.minContrast).toBeGreaterThanOrEqual(FULL_BLEED_COPY_CONTRAST)
    // The clean background is exactly that layer: no fade over it.
    const clean = await sharp(result.background).removeAlpha().raw().toBuffer()
    let differs = 0
    for (let i = 0; i < layer.length; i++) if (clean[i] !== Math.max(0, Math.min(255, Math.round(layer[i])))) differs++
    expect(differs).toBe(0)
    // No archetype scrim on the composite either: away from the words it is the clean background.
    const composite = await sharp(result.composite).removeAlpha().raw().toBuffer()
    const at = (buffer: Buffer, x: number, y: number) => Array.from(buffer.subarray((y * W + x) * 3, (y * W + x) * 3 + 3))
    expect(at(composite, 10, H - 4)).toEqual(at(clean, 10, H - 4))
  })

  it('type no gradient lets read is refused, and the style\'s fade and the scrim draw as before', async () => {
    const red = slot({ box: { x: 0.08, y: 0.68, width: 0.84, height: 0.14 }, colorSemantics: { baseColor: '#ff4d4d', emphasisColor: '#ffffff', emphasisMode: 'none', confidence: 1, observedRuns: [] } } as Partial<CarouselTextSlotContract>)
    const params = await base({ headlineSlot: red, photoFit: { protect: [] }, underCopyGradient: { scrims } })
    const result = await composeSatoriCarouselSlide(params)
    expect(result.metrics.underCopyGradient).toMatchObject({ refused: 'copy_unreadable' })
    const plain = await composeSatoriCarouselSlide({ ...params, underCopyGradient: undefined })
    expect(Buffer.compare(result.background, plain.background)).toBe(0)
  })

  it('review — the eyebrow in its own slot is read too: the gradient stands, its region among the copy\'s', async () => {
    const contract = resolveCarouselSafeAreaContract({ profile: DEFAULT_CAROUSEL_STYLE_PROFILE, slide: { position: 2, kind: 'receipt' }, canvas: { width: W, height: H } })
    const safeArea = {
      ...contract,
      slots: {
        ...contract.slots,
        eyebrow: { ...contract.slots.eyebrow, presence: 'optional' as const, box: { x: 0.08, y: 0.6, width: 0.5, height: 0.05 } },
        headline: { ...contract.slots.headline, box: { x: 0.08, y: 0.68, width: 0.84, height: 0.14 } },
        body: { ...contract.slots.body, box: { x: 0.08, y: 0.84, width: 0.84, height: 0.1 } },
      },
    }
    const params = await base({ slide: { headline: 'Island resort opens', body: 'Eight hundred residences.', eyebrow: 'PROPERTY' }, safeArea, photoFit: { protect: [] }, underCopyGradient: { scrims } })
    const regions = underCopyGradientRegions(params)
    expect(regions).toHaveLength(3)
    // The eyebrow's line, at its slot's foot, in the accent it is set in.
    expect(regions[1].region.y1).toBeLessThanOrEqual(Math.ceil(0.65 * H) + 8)
    const result = await composeSatoriCarouselSlide(params)
    expect(result.metrics.underCopyGradient).toHaveProperty('scrims')
    expect(Math.min(...(result.metrics.underCopyGradient as { scrims: Array<{ solidFrom: number }> }).scrims.map((scrim) => scrim.solidFrom))).toBe(regions[1].region.y0)
  })

  it('ENG-2398 — on a tinted plain cover, the body moved clear of the headline keeps the drawn gradient under it', async () => {
    const tight = (plainCover: boolean) => base({
      slide: { headline: 'Island resort opens to visitors this week with eight hundred homes', body: 'Eight hundred residences are planned on the island.' },
      headlineSlot: slot({ box: { x: 0.08, y: 0.6, width: 0.84, height: 0.08 }, verticalAlign: 'top', maxLines: 3, maxWords: 30 }),
      bodySlot: slot({ box: { x: 0.08, y: 0.7, width: 0.84, height: 0.1 }, verticalAlign: 'top', maxLines: 3, maxWords: 30 }),
      photoFit: { protect: [] }, underCopyGradient: { scrims },
      ...(plainCover ? { plainCover: true as const } : {}),
    })
    const inks = (result: Awaited<ReturnType<typeof composeSatoriCarouselSlide>>) => {
      const blocks = result.metrics.textBlocks ?? []
      return { headline: blocks.find((block) => block.slot === 'headline')!, body: blocks.find((block) => block.slot === 'body')! }
    }
    const before = inks(await composeSatoriCarouselSlide(await tight(false)))
    expect(before.body.top).toBeLessThan(before.headline.bottom)
    const params = await tight(true)
    const result = await composeSatoriCarouselSlide(params)
    const after = inks(result)
    expect(after.body.top - after.headline.bottom).toBe(TEXT_BLOCK_GAP_PX)
    // The gradient was read against the moved body, so it is drawn, not refused as text_uncovered.
    expect(result.metrics.underCopyGradient).toHaveProperty('scrims')
    const bodyRegion = underCopyGradientRegions(params).at(-1)!.region
    expect(bodyRegion.y0).toBeLessThanOrEqual(after.body.top)
    expect(bodyRegion.y1).toBeGreaterThanOrEqual(after.body.bottom)
  })

  it('review — a second block moved off its box (clear of the headline) lies in no region read: the fade and the scrim, as before', async () => {
    const secondarySlot = slot({ presence: 'optional', box: { x: 0.08, y: 0.7, width: 0.84, height: 0.05 }, maxLines: 2, maxWords: 20, minWords: 1 })
    const params = await base({ slide: { headline: 'Island resort opens to visitors this week', secondaryBody: 'Opens: 1 December' }, bodySlot: slot({ presence: 'forbidden' }), secondaryBodySlot: secondarySlot, photoFit: { protect: [] }, underCopyGradient: { scrims } })
    const result = await composeSatoriCarouselSlide(params)
    expect(result.metrics.secondaryBody?.shiftedPx).toBeTruthy()
    expect(result.metrics.underCopyGradient).toEqual({ refused: 'text_uncovered', detail: { slots: ['secondary_body'] } })
    const before = await composeSatoriCarouselSlide({ ...params, underCopyGradient: undefined })
    expect(Buffer.compare(result.background, before.background)).toBe(0)
    expect(Buffer.compare(result.composite, before.composite)).toBe(0)
  })

  it('review — one side\'s gradient undoing the other\'s read is refused: the fade and the scrim, as before', async () => {
    // Dark type high on a grey photo takes a white gradient; white type just under the middle takes a black one,
    // whose ramp runs up behind the dark type (and the white one down behind the white type).
    const dark = slot({ box: { x: 0.08, y: 0.3, width: 0.84, height: 0.12 }, colorSemantics: { baseColor: '#111111', emphasisColor: '#111111', emphasisMode: 'none', confidence: 1, observedRuns: [] } } as Partial<CarouselTextSlotContract>)
    const params = await base({
      slide: { headline: 'Island resort', body: 'Eight hundred residences.' },
      headlineSlot: dark, bodySlot: slot({ box: { x: 0.08, y: 0.52, width: 0.84, height: 0.08 } }),
      background: await sharp({ create: { width: 800, height: 1000, channels: 3, background: '#808080' } }).png().toBuffer(),
      photoFit: { protect: [] }, underCopyGradient: { scrims: [] },
    })
    const result = await composeSatoriCarouselSlide(params)
    expect(result.metrics.underCopyGradient).toMatchObject({ refused: 'copy_unreadable', detail: { contrast: expect.any(Number) } })
    // Each side alone read (no `side`: the gradient was drawn); the finished layer did not.
    expect(result.metrics.underCopyGradient).not.toHaveProperty('detail.side')
    expect((result.metrics.underCopyGradient as unknown as { detail: { contrast: number } }).detail.contrast).toBeLessThan(FULL_BLEED_COPY_CONTRAST)
    const before = await composeSatoriCarouselSlide({ ...params, underCopyGradient: undefined })
    expect(Buffer.compare(result.background, before.background)).toBe(0)
  })

  it('keeps the photo\'s lettering whole (`protect`), where the centre crop cut it off', async () => {
    // A wide photo with a red sign at its left: the slide's window keeps a third of its width.
    const width = 1600
    const raw = Buffer.alloc(width * H * 3)
    for (let y = 0; y < H; y++) for (let x = 0; x < width; x++) raw.set(x >= 100 && x < 400 && y >= 280 && y < 340 ? [220, 30, 30] : [40, 60, 90], (y * width + x) * 3)
    const photo = await sharp(raw, { raw: { width, height: H, channels: 3 } }).png().toBuffer()
    const sign = { x: 100 / width, y: 280 / H, width: 300 / width, height: 60 / H }
    const redAt = async (png: Buffer, x: number) => {
      const data = await sharp(png).removeAlpha().raw().toBuffer()
      const p = (310 * W + x) * 3
      return data[p] > 180 && data[p + 1] < 80
    }
    const params = await base({ background: photo, referenceLayout: { mediaBox: { x: 0, y: 0, width: 1, height: 1 }, overlayTreatments: [] } as unknown as CarouselReferenceLayout })
    const centred = await composeSatoriCarouselSlide(params)
    const kept = await composeSatoriCarouselSlide({ ...params, photoFit: { protect: [sign] } })
    expect(await redAt(centred.background, 150)).toBe(false)
    // The sign's both ends are on the slide.
    expect(await redAt(kept.background, 105)).toBe(true)
    expect(await redAt(kept.background, 395)).toBe(true)
    expect(kept.metrics.photoFit).toMatchObject({ protected: 1, edits: ['text_safe_crop'] })
    expect(centred.metrics.photoFit).toBeUndefined()
  })
})

describe('ENG-2404 — an inside slide\'s photo shown whole over its blur stands below a long headline', () => {
  // A 16:9 red photo with lettering across its width: shown whole over a blur of itself (`text_safe_contain_on_blur`),
  // 304 px tall in the 540x675 slide, in the middle from 185.
  const photo = () => sharp({ create: { width: 1600, height: 900, channels: 3, background: { r: 220, g: 40, b: 40 } } }).png().toBuffer()
  const lettering = [{ x: 0, y: 0.05, width: 1, height: 0.1 }]
  const params = async (headline: string): Promise<ComposeSatoriSlideParams> => ({
    slide: { headline, body: 'Disco and jazz shaped it.' },
    archetype,
    headlineSlot: slot({ box: { x: 0.08, y: 0.1, width: 0.84, height: 0.3 }, maxLines: 4, typography: { sizePx: 44, lineHeight: 0.95 } as never }),
    bodySlot: slot({ box: { x: 0.08, y: 0.4, width: 0.84, height: 0.05 }, maxLines: 1 }),
    theme, width: W, height: H,
    referenceLayout: { mediaBox: { x: 0, y: 0, width: 1, height: 1 }, overlayTreatments: [] } as unknown as CarouselReferenceLayout,
    background: await photo(),
    photoFit: { protect: lettering },
  })
  /** The photo's top on the slide: the first row of its full red down column `x` (its blur is darker). */
  const photoTop = async (png: Buffer, x = W / 2) => {
    const raw = await sharp(png).removeAlpha().raw().toBuffer()
    for (let y = 0; y < H; y++) if (raw[(y * W + x) * 3] > 200) return y
    return -1
  }
  const lowestLetters = (result: Awaited<ReturnType<typeof composeSatoriCarouselSlide>>) => Math.max(
    ...(result.metrics.textBlocks ?? []).filter((block) => block.slot === 'headline' || block.slot === 'body').map((block) => block.bottom),
  )
  const long = 'Aaj Shanibar sounded different for its time'

  it('the four-line headline and its body lie on the blur, the photo the gap below their letters', async () => {
    const result = await composeSatoriCarouselSlide(await params(long))
    expect(result.metrics.photoFit?.edits).toEqual(['text_safe_contain_on_blur'])
    expect(result.metrics.headline?.lines).toBeGreaterThanOrEqual(3)
    const top = await photoTop(result.background)
    expect(top).toBeGreaterThan(Math.floor((H - 304) / 2))
    // Room below: the whole gap is kept (the words' rows are whole pixels, so within a pixel of it).
    expect(top - lowestLetters(result)).toBeGreaterThanOrEqual(CONTAINED_PHOTO_WORD_GAP_PX - 1)
    expect(top - lowestLetters(result)).toBeLessThanOrEqual(CONTAINED_PHOTO_WORD_GAP_PX + 1)
  })

  it('a picture area lower on the slide: the words are read in its own rows, the photo still the gap below them', async () => {
    // The picture area starts 135 px down: the photo in its middle would start at 135 + 118 = 253.
    const input = await params(long)
    const result = await composeSatoriCarouselSlide({
      ...input,
      referenceLayout: { mediaBox: { x: 0, y: 0.2, width: 1, height: 0.8 }, overlayTreatments: [] } as unknown as CarouselReferenceLayout,
      headlineSlot: slot({ box: { x: 0.08, y: 0.21, width: 0.84, height: 0.3 }, maxLines: 4, typography: { sizePx: 44, lineHeight: 0.95 } as never }),
      bodySlot: slot({ presence: 'forbidden' }),
      slide: { headline: long },
    })
    expect(result.metrics.photoFit?.edits).toEqual(['text_safe_contain_on_blur'])
    const top = await photoTop(result.background)
    // The letters reach past where the photo stood (253) and leave room for it and the gap below (675 - 304 - 24).
    expect(lowestLetters(result)).toBeGreaterThan(253)
    expect(lowestLetters(result)).toBeLessThanOrEqual(675 - 304 - CONTAINED_PHOTO_WORD_GAP_PX)
    expect(top - lowestLetters(result)).toBeGreaterThanOrEqual(CONTAINED_PHOTO_WORD_GAP_PX - 1)
    expect(top - lowestLetters(result)).toBeLessThanOrEqual(CONTAINED_PHOTO_WORD_GAP_PX + 1)
  })

  it('no clear spot: the photo keeps off the headline and the second block and takes the long body (staging 372b389d, slide 4)', async () => {
    const result = await composeSatoriCarouselSlide({
      ...(await params('The record resurfaced')),
      slide: {
        headline: 'The record resurfaced',
        secondaryBody: 'Now younger listeners can discover her work.',
        body: 'Years later, her son rediscovered the record in the trunk. Its record company eventually pitched the song for a game soundtrack, and new listeners found it.',
      },
      headlineSlot: slot({ box: { x: 0.08, y: 0.1, width: 0.84, height: 0.08 }, maxLines: 1, typography: { sizePx: 30, lineHeight: 1 } as never }),
      secondaryBodySlot: slot({ box: { x: 0.08, y: 0.33, width: 0.84, height: 0.1 }, maxLines: 2, typography: { sizePx: 28, lineHeight: 1.1 } as never }),
      bodySlot: slot({ box: { x: 0.08, y: 0.54, width: 0.6, height: 0.3 }, maxLines: 6, typography: { sizePx: 20, lineHeight: 1.3 } as never }),
    })
    expect(result.metrics.photoFit?.edits).toEqual(['text_safe_contain_on_blur'])
    const blocks = result.metrics.textBlocks ?? []
    const titlesBottom = Math.max(...blocks.filter((block) => block.slot !== 'body').map((block) => block.bottom))
    const body = blocks.find((block) => block.slot === 'body')!
    const top = await photoTop(result.background)
    // Nowhere is clear: 304 px of photo, 675 px of slide, the words spread down it.
    expect(top).toBeLessThan(body.bottom)
    expect(top).toBeGreaterThanOrEqual(titlesBottom + CONTAINED_PHOTO_WORD_GAP_PX - 1)
  })

  it('letters left on the photo are read where they lie on it: a slot that is mostly dark blur does not pass them', async () => {
    // A photo nearly the slide's shape (1000x1200, whole at 540x648): dark, but white under where the body's letters
    // land (a band about 65 px tall). The body's tall, wide slot is mostly dark, so read on its slot alone white passes
    // (the band is under a tenth of it); on the photo it does not.
    const photoOf = async (patch: boolean) => {
      const raw = Buffer.alloc(1000 * 1200 * 3)
      for (let y = 0; y < 1200; y++) for (let x = 0; x < 1000; x++) {
        raw.set(patch && x < 560 && y >= 330 && y < 450 ? [250, 250, 250] : [20, 20, 24], (y * 1000 + x) * 3)
      }
      return sharp(raw, { raw: { width: 1000, height: 1200, channels: 3 } }).png().toBuffer()
    }
    const input = async (patch: boolean): Promise<ComposeSatoriSlideParams> => ({
      ...(await params('Disco')),
      slide: { headline: '', body: 'Disco and jazz' },
      headlineSlot: slot({ presence: 'forbidden' }),
      bodySlot: slot({ box: { x: 0.05, y: 0.3, width: 0.9, height: 0.6 }, maxLines: 1, verticalAlign: 'top' }),
      background: await photoOf(patch),
      photoFit: { protect: [{ x: 0, y: 0.05, width: 1, height: 0.1 }] },
    })
    const light = await composeSatoriCarouselSlide(await input(true))
    expect(light.metrics.photoFit?.edits).toEqual(['text_safe_contain_on_blur'])
    expect(light.metrics.colorsUsed.bodyPanel).toBe(true)
    // The same slide with no light patch: the letters read on the photo, no panel.
    const dark = await composeSatoriCarouselSlide(await input(false))
    expect(dark.metrics.colorsUsed.bodyPanel).toBe(false)

    // ENG-2398 on the plain cover: a body panelled for its reading on the photo gives its headline a panel too, though
    // the headline itself reads on the dark top of the photo.
    const cover = async (patch: boolean) => composeSatoriCarouselSlide({
      ...(await input(patch)),
      slide: { headline: 'Disco Jazz', body: 'Disco and jazz' },
      headlineSlot: slot({ box: { x: 0.05, y: 0.03, width: 0.9, height: 0.1 }, maxLines: 1 }),
      plainCover: true,
    })
    const lightCover = await cover(true)
    expect(lightCover.metrics.colorsUsed.bodyPanel).toBe(true)
    expect(lightCover.metrics.colorsUsed.headlinePanel).toBe(true)
    const darkCover = await cover(false)
    expect(darkCover.metrics.colorsUsed.bodyPanel).toBe(false)
    expect(darkCover.metrics.colorsUsed.headlinePanel).toBe(false)
  })

  it('a photo on the right half with the words on the left stays in the middle of its area', async () => {
    const input = await params(long)
    const result = await composeSatoriCarouselSlide({
      ...input,
      referenceLayout: { mediaBox: { x: 0.5, y: 0, width: 0.5, height: 1 }, overlayTreatments: [] } as unknown as CarouselReferenceLayout,
      headlineSlot: slot({ box: { x: 0.04, y: 0.3, width: 0.42, height: 0.4 }, maxLines: 6, typography: { sizePx: 32, lineHeight: 0.95 } as never }),
      bodySlot: slot({ presence: 'forbidden' }),
      slide: { headline: long },
    })
    expect(result.metrics.photoFit?.edits).toEqual(['text_safe_contain_on_blur'])
    // 16:9 in 270x675: 152 px tall, from 261. The words' rows cross that, but beside it.
    const headline = (result.metrics.textBlocks ?? []).find((block) => block.slot === 'headline')!
    expect(headline.right).toBeLessThanOrEqual(W / 2)
    expect(headline.bottom).toBeGreaterThan(261)
    expect(Math.abs((await photoTop(result.background, Math.round(W * 0.75))) - 261)).toBeLessThanOrEqual(1)
  })

  it('a short headline clear of the photo leaves it in the middle, the slide as before', async () => {
    const input = await params('Disco Jazz')
    const result = await composeSatoriCarouselSlide({ ...input, bodySlot: slot({ presence: 'forbidden' }), slide: { headline: 'Disco Jazz' } })
    const headline = (result.metrics.textBlocks ?? []).find((block) => block.slot === 'headline')!
    const centred = Math.floor((H - 304) / 2)
    expect(headline.bottom).toBeLessThan(centred)
    expect(Math.abs((await photoTop(result.background)) - centred)).toBeLessThanOrEqual(1)
  })
})

describe('ENG-2392 — the brand\'s own product photo on the plain cover: whole, on its own colour', () => {
  const fade = { type: 'linear_fade', box: { x: 0, y: 0.45, width: 1, height: 0.55 }, color: '#000000', opacity: 0.86, direction: 'top_to_bottom', startPercent: 0, endPercent: 50, confidence: 1, source: 'pixel_measurement' }
  // A square studio photo: a light grey backdrop, a dark shoe reaching both side edges.
  const shoe = async (side = 800) => {
    const raw = Buffer.alloc(side * side * 3)
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
      const inShoe = y >= side * 0.4 && y < side * 0.7 && x >= side * 0.02 && x < side * 0.98
      raw.set(inShoe ? [20, 20, 24] : [236, 234, 230], (y * side + x) * 3)
    }
    return sharp(raw, { raw: { width: side, height: side, channels: 3 } }).png().toBuffer()
  }
  const params = async (extra: Partial<ComposeSatoriSlideParams> = {}): Promise<ComposeSatoriSlideParams> => ({
    slide: { headline: 'Take the original Tree Runner on a city walk', body: 'A light shoe for every day.' },
    archetype, headlineSlot: slot({ box: { x: 0.08, y: 0.7, width: 0.84, height: 0.14 } }), bodySlot: slot({ box: { x: 0.08, y: 0.86, width: 0.84, height: 0.08 } }),
    theme, width: W, height: H,
    referenceLayout: { mediaBox: { x: 0, y: 0, width: 1, height: 1 }, overlayTreatments: [fade] } as unknown as CarouselReferenceLayout,
    background: await shoe(),
    photoFit: { protect: [], whole: true },
    ...extra,
  })
  const pixels = async (png: Buffer) => sharp(png).removeAlpha().raw().toBuffer()
  const at = (raw: Buffer, x: number, y: number) => Array.from(raw.subarray((y * W + x) * 3, (y * W + x) * 3 + 3))

  it('the fill is the photo\'s own background colour, read off its edges', () => {
    const raw = Buffer.alloc(10 * 10 * 3)
    for (let i = 0; i < 100; i++) raw.set(i % 10 === 0 || i % 10 === 9 || i < 10 || i >= 90 ? [240, 238, 232] : [10, 10, 10], i * 3)
    expect(photoEdgeColor(raw, 10, 10)).toEqual([240, 238, 232])
  })

  it('a square product photo comes out whole above the words, the rest its own grey, with no fade under the words', async () => {
    const input = await params()
    const result = await composeSatoriCarouselSlide(input)
    expect(result.metrics.photoFit?.edits).toEqual(['whole_photo_on_eceae6'])
    const clean = await pixels(result.background)
    const words = Math.min(...underCopyGradientRegions(input).map(({ region }) => region.y0))
    // Both ends of the shoe are on the slide, in the free space above the words.
    let top = H, bottom = 0
    for (let y = 0; y < H; y++) if (at(clean, W / 2, y)[0] < 80) { top = Math.min(top, y); bottom = Math.max(bottom, y) }
    expect(bottom).toBeLessThan(words)
    const row = Math.round((top + bottom) / 2)
    const dark = Array.from({ length: W }, (_, x) => x).filter((x) => at(clean, x, row)[0] < 80)
    // The grey on both sides of it, and the shoe as long against its height as in the photo (0.96 to 0.3): nothing cut.
    expect(at(clean, 0, row)[0]).toBeGreaterThan(200)
    expect(at(clean, W - 1, row)[0]).toBeGreaterThan(200)
    expect((dark.at(-1)! - dark[0] + 1) / (bottom - top + 1)).toBeCloseTo(0.96 / 0.3, 1)
    // Under the words: the photo's grey, no fade.
    expect(at(clean, 10, H - 4)).toEqual([236, 234, 230])
    // The words read on it: dark type on the light grey.
    expect(result.metrics.colorsUsed.headlineContrast ?? 0).toBeGreaterThanOrEqual(4.5)
  })

  it('reads only the photo\'s edge pixels for its colour, and works it out once per photo', async () => {
    const width = 100, height = 80
    let reads = 0
    const raw = new Proxy(new Uint8Array(width * height * 3).fill(200), {
      get(target, key) {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads += 1
        return Reflect.get(target, key)
      },
    })
    expect(photoEdgeColor(raw, width, height)).toEqual([200, 200, 200])
    // Two pixels deep on every side, three channels each: never the inside.
    const edgePixels = width * height - (width - 4) * (height - 4)
    expect(reads).toBe(edgePixels * 3)

    const photo = await shoe(400)
    const first = wholePhotoSourceFor(photo, theme.background)
    expect(wholePhotoSourceFor(photo, theme.background)).toBe(first)
    // Laying the slide out again (each size the copy fit tries) reuses it.
    await composeSatoriCarouselSlide(await params({ background: photo }))
    await layoutSatoriSlideText(await params({ background: photo }))
    expect(wholePhotoSourceFor(photo, theme.background)).toBe(first)
    expect((await first).edge).toEqual([236, 234, 230])
  })

  it('a small photo is enlarged no more than a pasted photo is, and stands centred on its colour', async () => {
    // 40 px: light backdrop, a dark 32 px square in the middle.
    const raw = Buffer.alloc(40 * 40 * 3)
    for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x++) raw.set(x >= 4 && x < 36 && y >= 4 && y < 36 ? [20, 20, 24] : [236, 234, 230], (y * 40 + x) * 3)
    const small = await sharp(raw, { raw: { width: 40, height: 40, channels: 3 } }).png().toBuffer()
    const result = await composeSatoriCarouselSlide(await params({ background: small }))
    expect(result.metrics.photoFit?.scale).toBe(PHOTO_PASTE_MAX_UPSCALE.window)
    const clean = await pixels(result.background)
    let row = -1
    for (let y = 0; y < H && row < 0; y++) if (at(clean, W / 2, y)[0] < 80) row = y + 4
    const dark = Array.from({ length: W }, (_, x) => x).filter((x) => at(clean, x, row)[0] < 80)
    expect(dark.length).toBeGreaterThanOrEqual(32 * PHOTO_PASTE_MAX_UPSCALE.window - 2)
    expect(dark.length).toBeLessThanOrEqual(32 * PHOTO_PASTE_MAX_UPSCALE.window + 2)
    expect(Math.abs((dark[0] + dark.at(-1)!) / 2 - (W - 1) / 2)).toBeLessThanOrEqual(1)
  })

  it('on a mid-grey fill the headline and the body are one colour, and both read', async () => {
    const side = 400
    const raw = Buffer.alloc(side * side * 3)
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) raw.set(y >= 160 && y < 280 && x >= 40 && x < 360 ? [20, 20, 24] : [128, 128, 128], (y * side + x) * 3)
    const grey = await sharp(raw, { raw: { width: side, height: side, channels: 3 } }).png().toBuffer()
    const result = await composeSatoriCarouselSlide(await params({ background: grey }))
    expect(result.metrics.photoFit?.edits).toEqual(['whole_photo_on_808080'])
    expect(result.metrics.colorsUsed.headlineBase).toBe(result.metrics.colorsUsed.bodyBase)
    expect(result.metrics.colorsUsed.headlineContrast ?? 0).toBeGreaterThanOrEqual(4.5)
    expect(result.metrics.colorsUsed.bodyContrast ?? 0).toBeGreaterThanOrEqual(4.5)
  })

  it('with no words over the picture area, the photo has the whole area, no gap cut from it', async () => {
    const media = { x: 0, y: 0, width: 1, height: 0.6 }
    const input = await params({ referenceLayout: { mediaBox: media, overlayTreatments: [] } as unknown as CarouselReferenceLayout })
    const result = await composeSatoriCarouselSlide(input)
    expect(result.metrics.photoFit?.edits[0]).toMatch(/^whole_photo_on_/)
    expect(result.metrics.photoFit?.scale).toBe(Math.round((Math.round(0.6 * H) / 800) * 100) / 100)
  })

  it('ENG-2439 — a headline at the top and its body at the foot: the photo whole in the free space between them', async () => {
    const input = await params({ headlineSlot: slot({ box: { x: 0.08, y: 0.06, width: 0.84, height: 0.14 } }), bodySlot: slot({ box: { x: 0.08, y: 0.86, width: 0.84, height: 0.08 } }) })
    const result = await composeSatoriCarouselSlide(input)
    expect(result.metrics.photoFit?.edits[0]).toMatch(/^whole_photo_on_/)
    const clean = await pixels(result.background)
    const regions = underCopyGradientRegions(input).map(({ region }) => region).sort((a, b) => a.y0 - b.y0)
    let top = H, bottom = 0
    for (let y = 0; y < H; y++) if (at(clean, W / 2, y)[0] < 80) { top = Math.min(top, y); bottom = Math.max(bottom, y) }
    // The shoe lies between the headline's last line and the body's first: no word on it.
    expect(top).toBeGreaterThan(regions[0].y1)
    expect(bottom).toBeLessThan(regions.at(-1)!.y0)
  })

  it('with too little free space beside the words it is cropped as before, with its fade', async () => {
    const input = await params({ headlineSlot: slot({ box: { x: 0.08, y: 0.3, width: 0.84, height: 0.14 } }), bodySlot: slot({ box: { x: 0.08, y: 0.62, width: 0.84, height: 0.08 } }) })
    const result = await composeSatoriCarouselSlide(input)
    const cropped = await composeSatoriCarouselSlide({ ...input, photoFit: { protect: [] } })
    expect(Buffer.compare(result.background, cropped.background)).toBe(0)
    expect(result.metrics.photoFit?.edits.some((edit) => edit.startsWith('whole_photo'))).toBe(false)
  })

  it('any other photo is cropped exactly as before', async () => {
    const input = await params({ photoFit: { protect: [] } })
    const result = await composeSatoriCarouselSlide(input)
    const clean = await pixels(result.background)
    // The square photo fills the 4:5 slide: its sides are cut, so the shoe runs off both edges.
    let row = -1
    for (let y = 0; y < H && row < 0; y++) if (at(clean, W / 2, y)[0] < 80) row = y + 10
    expect(at(clean, 1, row)[0]).toBeLessThan(80)
    expect(result.metrics.photoFit?.edits.some((edit) => edit.startsWith('whole_photo'))).toBe(false)
  })
})

describe('ENG-2229 — a highlight phrase that wraps onto the next line keeps its accent', () => {
  it('gives each line the range of the phrase it carries', () => {
    const lines = ['Kohli retires from the', 'IPL after 18 seasons']
    expect(highlightSlicesByLine(lines, 'retires from the IPL')).toEqual([
      { start: 6, end: 22 },
      { start: 0, end: 3 },
    ])
    expect(highlightSlicesByLine(lines, 'IPL')).toEqual([null, { start: 0, end: 3 }])
    expect(highlightSlicesByLine(lines, 'world cup')).toEqual([null, null])
    expect(highlightSlicesByLine(lines, '  ')).toEqual([null, null])
  })

  it('marks the occurrence the phrase reaches, not an earlier copy of the same word on the line', () => {
    const lines = ['the vote and the', 'recount begin']
    expect(highlightSlicesByLine(lines, 'the recount')).toEqual([
      { start: 13, end: 16 },
      { start: 0, end: 7 },
    ])
  })

  it('draws the accent on both lines of a composed headline', async () => {
    const laid = await layoutSatoriSlideText({
      slide: { headline: 'Kohli retires from international cricket after eighteen seasons', highlightPhrase: 'international cricket after eighteen' },
      archetype, headlineSlot: slot({ box: { x: 0.08, y: 0.4, width: 0.84, height: 0.5 }, maxLines: 6 }),
      bodySlot: slot({ presence: 'forbidden' }),
      theme, width: W, height: H,
    })
    const accent = laid.metrics.colorsUsed.headlineEmphasis!.toLowerCase()
    expect(accent).not.toBe(laid.metrics.colorsUsed.headlineBase!.toLowerCase())
    const lines = laid.items.filter((item) => item.fontSize === laid.metrics.headline!.fontSizePx)
    const accented = lines.filter((item) => item.runs?.some((run) => run.color.toLowerCase() === accent))
    expect(laid.metrics.headline!.truncated).toBe(false)
    expect(lines.length).toBeGreaterThanOrEqual(2)
    expect(accented.length).toBeGreaterThanOrEqual(2)
    const drawn = accented.flatMap((item) => item.runs!.filter((run) => run.color.toLowerCase() === accent).map((run) => run.text.trim()))
    expect(drawn.join(' ').toLowerCase()).toBe('international cricket after eighteen')
    expect(laid.metrics.highlightRun).toBe('rendered')
  })
})

describe('ENG-2229 — strict legibility (the deck layout): every word reads on what is behind it', () => {
  const dark = () => sharp({ create: { width: W, height: H, channels: 3, background: '#14161a' } }).png().toBuffer()
  // An olive accent: it clears 3 against the dark ground and still reads dim (staging, "EURO 2016").
  const oliveTheme = { background: '#101418', foreground: '#ffffff', accent: '#7c7a3a' }
  const params = async (strict: boolean): Promise<ComposeSatoriSlideParams> => ({
    slide: { headline: 'Euro 2016 victory', highlightPhrase: 'Euro 2016', eyebrow: 'Football' },
    archetype, headlineSlot: slot(), bodySlot: slot({ presence: 'forbidden' }),
    theme: oliveTheme, width: W, height: H, background: await dark(),
    ...(strict ? { strictLegibility: true } : {}),
  })
  it('a highlight colour under 4.5 is drawn in the headline\'s own colour, and its contrast is recorded', async () => {
    const laid = await layoutSatoriSlideText(await params(true))
    const colours = laid.metrics.colorsUsed
    expect(colours.headlineEmphasis?.toLowerCase()).toBe(colours.headlineBase?.toLowerCase())
    expect(colours.headlineEmphasisContrast).toBeGreaterThanOrEqual(4.5)
  })
  it('the eyebrow is checked like body text: a dim accent becomes a colour that reads', async () => {
    const laid = await layoutSatoriSlideText(await params(true))
    const eyebrow = laid.items.find((_, index) => laid.itemSlots[index] === 'eyebrow')
    expect(eyebrow?.color.toLowerCase()).not.toBe('#7c7a3a')
    expect(laid.metrics.colorsUsed.eyebrowContrast).toBeGreaterThanOrEqual(4.5)
  })
  it('without it, every other renderer draws as before', async () => {
    const laid = await layoutSatoriSlideText(await params(false))
    expect(laid.metrics.colorsUsed.headlineEmphasis?.toLowerCase()).toBe('#7c7a3a')
    expect(laid.metrics.colorsUsed.headlineEmphasisContrast).toBeUndefined()
    expect(laid.items.find((_, index) => laid.itemSlots[index] === 'eyebrow')?.color).toBe('#7c7a3a')
  })
})

describe('ENG-2509 — a template slide\'s words over a busy photo', () => {
  // Low Light `fe65de1b` in miniature: a pattern whose stripes the slot's 8 × 8 reading averages into one mid tone that
  // black passes, while the letters lie over light and dark stripes alike.
  const stripes = (period: number, light = '#efe9e0', dark = '#4a3c30') => sharp(Buffer.from(
    `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg"><rect width="${W}" height="${H}" fill="${light}"/>` +
    Array.from({ length: Math.ceil(W / period) }, (_, index) => `<rect x="${index * period}" y="0" width="${Math.round(period / 2)}" height="${H}" fill="${dark}"/>`).join('') +
    '</svg>',
  )).png().toBuffer()
  const calm = () => sharp({ create: { width: W, height: H, channels: 3, background: '#1b2430' } }).png().toBuffer()
  const noScrim = { ...archetype, gradientOpacity: 0 } as unknown as CarouselSlideArchetype
  const darkWords = { background: '#f5f0e8', foreground: '#141414', accent: '#141414' }
  const compose = async (background: Buffer, extra: Partial<ComposeSatoriSlideParams> = {}, colours = darkWords) => layoutSatoriSlideText({
    slide: { headline: 'The last summer daylight lingered at the window.' },
    archetype: noScrim, headlineSlot: slot(), bodySlot: slot({ presence: 'forbidden' }),
    theme: colours, width: W, height: H, background, plainCover: true, ...extra,
  })

  it('reads a busy ground as unreadable for any colour, and a calm one by its weakest tenth', () => {
    const busy = Array.from({ length: 40 }, (_, index) => (index % 2 ? '#efe9e0' : '#4a3c30'))
    expect(inkGroundReading('#141414', busy)).toMatchObject({ contrast: 0 })
    expect(inkGroundReading('#ffffff', busy)).toMatchObject({ contrast: 0 })
    expect(inkGroundReading('#141414', busy).spread).toBeGreaterThan(3)
    const night = Array.from({ length: 40 }, (_, index) => (index % 5 ? '#141a22' : '#26303c'))
    const reading = inkGroundReading('#ffffff', night)
    expect(reading.spread).toBeLessThan(3)
    expect(reading.contrast).toBeGreaterThan(10)
  })

  it('before: the slot\'s reading passes black on the pattern and draws no panel', async () => {
    const laid = await compose(await stripes(40))
    expect(laid.metrics.colorsUsed.headlinePanel).toBe(false)
    expect(laid.metrics.colorsUsed.inkGround).toBeUndefined()
  })

  it('with the ground under the letters read, the words take a near-solid panel and read on it', async () => {
    const laid = await compose(await stripes(40), { inkGround: true })
    expect(laid.metrics.colorsUsed.inkGround?.headline?.spread).toBeGreaterThanOrEqual(3)
    expect(laid.metrics.colorsUsed.headlinePanel).toBe(true)
    const panel = laid.panels.find((entry) => entry.slot === 'headline')!
    expect(panel.opacity).toBe(INK_GROUND_PANEL_OPACITY)
    expect(panel.color).toBe('#f5f0e8')
    expect(laid.metrics.colorsUsed.headlineContrast!).toBeGreaterThanOrEqual(3)
  })

  it('white words on a calm dark photo are left as they are', async () => {
    const laid = await compose(await calm(), { inkGround: true }, { background: '#101418', foreground: '#ffffff', accent: '#ffffff' })
    expect(laid.metrics.colorsUsed.headlinePanel).toBe(false)
    expect(laid.metrics.colorsUsed.inkGround?.headline?.spread).toBeLessThan(3)
  })

  it('the one automatic fix puts every block over the photo on a solid panel, even a calm one', async () => {
    const laid = await compose(await calm(), { solidTextPanels: true }, { background: '#101418', foreground: '#ffffff', accent: '#ffffff' })
    expect(laid.metrics.colorsUsed.headlinePanel).toBe(true)
    expect(laid.panels.find((entry) => entry.slot === 'headline')!.opacity).toBe(1)
    expect(laid.metrics.colorsUsed.solidTextPanels).toBe(true)
  })

  it('no photo: no reading, no panel', async () => {
    const laid = await layoutSatoriSlideText({
      slide: { headline: 'The last summer daylight lingered at the window.' },
      archetype: noScrim, headlineSlot: slot(), bodySlot: slot({ presence: 'forbidden' }),
      theme: darkWords, width: W, height: H, inkGround: true, solidTextPanels: true,
    })
    expect(laid.metrics.colorsUsed.headlinePanel).toBe(false)
    expect(laid.metrics.colorsUsed.inkGround).toBeUndefined()
  })
})
