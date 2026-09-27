// @vitest-environment node
// jsdom is a separate realm: the typed array @vercel/og hands to sharp fails sharp's input check.
/**
 * ENG-847 — a stamped logo never sits on the text.
 *
 * Staging, 26 Sept 2026, variant `92dcbdd4` (Torchlight 10, logo placement unset = "Follow the
 * style"): the Rest of World cover has no measured logo slot, so the logo fell to the top-right
 * default box (0.82, 0.04, 0.14 x 0.12). The four-line headline runs across that box
 * (0.10–0.90 x 0.08–0.33), the pink T10 mark sat on the word "named", and QA held the piece with
 * `text_overlaps_protected_region`. The fixtures carry those measured boxes.
 */
import { describe, expect, it } from 'vitest'
import sharp from 'sharp'
import {
  DEFAULT_CAROUSEL_LOGO_BOX,
  carouselBoxesOverlap,
  resolveCarouselSafeAreaContract,
  resolveStampedLogoBox,
  withStampedLogoRegion,
} from '@/lib/content/carousel-safe-areas'
import {
  DEFAULT_CAROUSEL_STYLE_PROFILE,
  RECOVERED_COVER_HEADLINE_WARNING,
  carouselStyleProfileSchema,
  type CarouselReferenceLayout,
  type CarouselStyleProfile,
  type CarouselTextSlotContract,
} from '@/lib/content/carousel-style-profile'
import { resolveCarouselCopySlots } from '@/lib/content/carousel-copy-fit'
import { composeSatoriCarouselSlide, layoutSatoriSlideText } from '@/lib/content/carousel-satori-compositor'
import { logoPlacementBox } from '@/lib/brand/logo-placement'
import { paintedTextBoxes } from '@/lib/content/carousel-painted-text'

type Box = { x: number; y: number; width: number; height: number }

const WIDTH = 1080
const HEIGHT = 1350
const T10_COVER_HEADLINE_BOX: Box = { x: 0.1, y: 0.08, width: 0.8, height: 0.25 }
const T10_TEXT_CARD_LOGO: Box = { x: 0.755, y: 0.941, width: 0.208, height: 0.03 }

const overlaps = (left: Box, right: Box): boolean => carouselBoxesOverlap(left, right, 0.0005)

const FORBIDDEN: CarouselTextSlotContract = {
  presence: 'forbidden', box: { x: 0, y: 0, width: 0.02, height: 0.02 }, align: 'left', verticalAlign: 'top',
  targetLines: 0, minLines: 0, maxLines: 0, minWords: 0, maxWords: 0, overflow: 'fit',
}

const layout = (fields: Partial<CarouselReferenceLayout>): CarouselReferenceLayout => ({
  source: 'reconciled_component_analysis', confidence: 0.95, warnings: [], overlayTreatments: [], ...fields,
})

/** Torchlight 10's cover and a text card, boxes as stored on staging brand kit 551c8c27. */
function torchlightSet(): CarouselStyleProfile {
  return carouselStyleProfileSchema.parse({
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    referenceKind: 'reference_set',
    referenceCount: 2,
    referenceSequence: [
      {
        position: 1, archetypeId: 'cover', slideClass: 'cover', layout: layout({
          headlineSlot: {
            ...FORBIDDEN, presence: 'required', box: T10_COVER_HEADLINE_BOX,
            minWords: 6, maxWords: 15, minLines: 2, targetLines: 3, maxLines: 4,
            typography: { family: 'sans', sizePx: 68, weight: 700, lineHeight: 1.1, letterSpacingEm: 0, color: '#ffffff' },
          },
          bodySlot: { ...FORBIDDEN, presence: 'required', box: { x: 0.10166, y: 0.09466, width: 0.71833, height: 0.16666 }, observedWords: 11 },
          warnings: ['invalid_components_dropped:2', RECOVERED_COVER_HEADLINE_WARNING],
        }),
      },
      {
        position: 2, archetypeId: 'text-editorial', slideClass: 'content', layout: layout({
          headlineSlot: FORBIDDEN,
          bodySlot: {
            ...FORBIDDEN, presence: 'required', box: { x: 0.10166, y: 0.324, width: 0.72, height: 0.13266 },
            minWords: 25, maxWords: 80, minLines: 2, targetLines: 4, maxLines: 12,
            typography: { family: 'sans', sizePx: 38, weight: 400, lineHeight: 1.35, letterSpacingEm: 0, color: '#ffffff' },
          },
          logoSlot: { box: T10_TEXT_CARD_LOGO, confidence: 0.95 },
        }),
      },
    ],
  })
}

const HEADLINE = 'Safaricom CEO Peter Ndegwa named chair of the GSMA Africa board for 2027'

async function pinkLogo(): Promise<Buffer> {
  return sharp({ create: { width: 200, height: 200, channels: 4, background: '#ff2da0' } }).png().toBuffer()
}

function coverParams(logo: Buffer | undefined, logoPlacement: { position: 'top-right' | 'bottom-left'; size: 'small' | 'medium' } | null = null) {
  const profile = torchlightSet()
  const slide = { position: 1, kind: 'cover' }
  const copy = resolveCarouselCopySlots(profile, slide, {
    hasBrandMark: true, logoPlacement, canvas: { width: WIDTH, height: HEIGHT },
  })
  return {
    slide: { headline: HEADLINE },
    archetype: { ...copy.archetype, gradientOpacity: 0 },
    headlineSlot: copy.headline,
    bodySlot: copy.body,
    theme: { background: '#e5007e', foreground: '#ffffff', accent: '#ffffff', logoPlacement },
    width: WIDTH,
    height: HEIGHT,
    logo,
    referenceLayout: profile.referenceSequence[0].layout,
    safeArea: copy.safeArea,
  }
}

describe('ENG-847 — resolveStampedLogoBox', () => {
  it('reproduces the bug: with no logo slot the cover logo falls on the headline box', () => {
    const first = resolveStampedLogoBox({})
    expect(first.box).toEqual({ ...DEFAULT_CAROUSEL_LOGO_BOX })
    expect(overlaps(first.box, T10_COVER_HEADLINE_BOX)).toBe(true)
  })

  it('moves the default logo to the nearest free position, same size, clear of the headline', () => {
    const stamped = resolveStampedLogoBox({ avoid: [T10_COVER_HEADLINE_BOX] })
    expect(stamped.movedOffText).toBe(true)
    expect(stamped.source).toBe('workspace_logo_default')
    expect(overlaps(stamped.box, T10_COVER_HEADLINE_BOX)).toBe(false)
    expect(stamped.box.width).toBeCloseTo(DEFAULT_CAROUSEL_LOGO_BOX.width)
    expect(stamped.box.height).toBeCloseTo(DEFAULT_CAROUSEL_LOGO_BOX.height)
    // Top-left and top-centre also cross the headline, so the nearest free spot is bottom right.
    expect(stamped).toMatchObject({ alignX: 'right', alignY: 'bottom' })
    expect(stamped.box.x).toBeCloseTo(0.82)
    expect(stamped.box.y).toBeCloseTo(0.84)
  })

  it("keeps the operator's explicit placement exactly when it covers no text", () => {
    const placement = { position: 'bottom-left' as const, size: 'small' as const }
    const stamped = resolveStampedLogoBox({ logoPlacement: placement, avoid: [T10_COVER_HEADLINE_BOX] })
    const placed = logoPlacementBox(placement)
    expect(stamped).toEqual({ box: placed.box, alignX: 'left', alignY: 'bottom', source: 'workspace_logo_setting', movedOffText: false })
  })

  it("moves an explicit placement only when it would cover text, and keeps its size", () => {
    const placement = { position: 'top-right' as const, size: 'small' as const }
    const stamped = resolveStampedLogoBox({ logoPlacement: placement, avoid: [T10_COVER_HEADLINE_BOX] })
    expect(stamped.movedOffText).toBe(true)
    expect(stamped.source).toBe('workspace_logo_setting')
    expect(overlaps(stamped.box, T10_COVER_HEADLINE_BOX)).toBe(false)
    expect(stamped.box.width).toBeCloseTo(logoPlacementBox(placement).box.width)
  })

  it("keeps a reference's measured logo slot that covers no text (Torchlight 10's text cards)", () => {
    const stamped = resolveStampedLogoBox({ detectedBox: T10_TEXT_CARD_LOGO, avoid: [{ x: 0.10166, y: 0.324, width: 0.72, height: 0.2 }] })
    expect(stamped).toEqual({ box: T10_TEXT_CARD_LOGO, alignX: 'center', alignY: 'center', source: 'reference_layout', movedOffText: false })
  })

  it('stays put (and the audit still reports it) when every position covers text', () => {
    const everywhere = [{ x: 0, y: 0, width: 1, height: 1 }]
    const stamped = resolveStampedLogoBox({ avoid: everywhere })
    expect(stamped.movedOffText).toBe(false)
    expect(stamped.box).toEqual({ ...DEFAULT_CAROUSEL_LOGO_BOX })
  })

  it('withStampedLogoRegion puts the audit\'s logo region where the logo is stamped', () => {
    const contract = resolveCarouselSafeAreaContract({
      profile: torchlightSet(), slide: { position: 1, kind: 'cover' }, hasBrandMark: true,
    })
    const stamped = resolveStampedLogoBox({ avoid: [T10_COVER_HEADLINE_BOX] })
    const moved = withStampedLogoRegion(contract, stamped)
    expect(moved.protectedRegions.find((region) => region.kind === 'logo')?.box).toEqual(stamped.box)
    const noMark = resolveCarouselSafeAreaContract({ profile: torchlightSet(), slide: { position: 1, kind: 'cover' }, hasBrandMark: false })
    expect(withStampedLogoRegion(noMark, stamped)).toBe(noMark)
  })
})

describe('ENG-847 — the template compositor keeps the cover headline off the logo', () => {
  it('Torchlight 10 cover: the logo is stamped clear of the headline and QA sees no overlap', async () => {
    const laidOut = await layoutSatoriSlideText(coverParams(await pinkLogo()))
    const logo = laidOut.metrics.logo!
    expect(logo.movedOffText).toBe(true)
    const headlinePlaced = laidOut.metrics.safeArea!.slots.find((candidate) => candidate.name === 'headline')!
    expect(headlinePlaced.lines).toBeGreaterThan(1)
    expect(laidOut.metrics.safeArea!.violations.map((violation) => violation.code)).not.toContain('text_overlaps_protected_region')
    expect(laidOut.metrics.safeArea!.protectedRegions.find((region) => region.kind === 'logo')?.box).toEqual(logo.box)
    expect(overlaps(logo.box, T10_COVER_HEADLINE_BOX)).toBe(false)
  })

  it('the composed cover has the pink logo bottom-right and none on the headline', async () => {
    const result = await composeSatoriCarouselSlide(coverParams(await pinkLogo()))
    const raw = await sharp(result.composite).raw().toBuffer({ resolveWithObject: true })
    const pixel = (x: number, y: number) => {
      const index = (Math.round(y * raw.info.height) * raw.info.width + Math.round(x * raw.info.width)) * raw.info.channels
      return [raw.data[index], raw.data[index + 1], raw.data[index + 2]]
    }
    // Bottom-right corner box (0.82–0.96 x 0.84–0.96): the logo.
    expect(pixel(0.89, 0.9)).toEqual([0xff, 0x2d, 0xa0])
    // The old default spot, over the headline's right end: not the logo.
    expect(pixel(0.89, 0.1)).not.toEqual([0xff, 0x2d, 0xa0])
    expect(result.metrics.logo?.movedOffText).toBe(true)
  })

  it('an explicit placement clear of the text is untouched (bottom-left, small)', async () => {
    const laidOut = await layoutSatoriSlideText(coverParams(await pinkLogo(), { position: 'bottom-left', size: 'small' }))
    expect(laidOut.metrics.logo).toEqual({
      ...logoPlacementBox({ position: 'bottom-left', size: 'small' }),
      source: 'workspace_logo_setting',
      movedOffText: false,
    })
    expect(laidOut.metrics.safeArea!.violations.map((violation) => violation.code)).not.toContain('text_overlaps_protected_region')
  })

  it('no logo buffer → no logo decision and the contract is audited as before', async () => {
    const laidOut = await layoutSatoriSlideText(coverParams(undefined))
    expect(laidOut.metrics.logo).toBeNull()
  })
})

describe('ENG-847 — painted slides: the OCR words a stamp must avoid', () => {
  it('keeps every word on the canvas except the brand name, normalized', () => {
    const boxes = paintedTextBoxes({
      words: [
        { text: 'named', confidence: 90, x0: 900, y0: 120, x1: 1000, y1: 190 },
        { text: 'Torchlight', confidence: 90, x0: 40, y0: 1250, x1: 200, y1: 1300 },
        { text: 'offcanvas', confidence: 90, x0: 1100, y0: 10, x1: 1200, y1: 60 },
      ],
      canvas: { width: WIDTH, height: HEIGHT },
      brandTokens: new Set(['torchlight']),
    })
    expect(boxes).toHaveLength(1)
    expect(boxes[0].x).toBeCloseTo(900 / WIDTH)
    expect(boxes[0].height).toBeCloseTo(70 / HEIGHT)
    // A painted word under the chosen corner moves the stamp.
    const stamped = resolveStampedLogoBox({ logoPlacement: { position: 'top-right', size: 'medium' }, avoid: boxes })
    expect(stamped.movedOffText).toBe(true)
    expect(boxes.some((box) => overlaps(box, stamped.box))).toBe(false)
  })
})
