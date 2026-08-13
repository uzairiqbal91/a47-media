import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CAROUSEL_STYLE_PROFILE,
  carouselStyleProfileSchema,
  measureCarouselCoverBuffer,
  normalizeCarouselReferenceSequence,
  sanitizeCarouselStyleVisionOutput,
} from '@/lib/content/carousel-style-profile'
import sharp from 'sharp'

describe('carouselStyleProfileSchema', () => {
  it('preserves the full selected carousel count when vision returns a sampled sequence', () => {
    const profile = normalizeCarouselReferenceSequence({
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 2,
      referenceSequence: [
        { position: 1, archetypeId: 'cover' },
        { position: 2, archetypeId: 'text-editorial' },
      ],
    }, 16)

    expect(profile.referenceCount).toBe(16)
    expect(profile.referenceSequence).toHaveLength(16)
    expect(profile.referenceSequence[15]).toEqual({
      position: 16,
      archetypeId: 'text-editorial',
    })
  })

  it('clamps vision measurements instead of discarding an otherwise valid profile', () => {
    const sanitized = sanitizeCarouselStyleVisionOutput({
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      middle: {
        ...DEFAULT_CAROUSEL_STYLE_PROFILE.middle,
        copyCapacity: {
          ...DEFAULT_CAROUSEL_STYLE_PROFILE.middle.copyCapacity,
          bodyTargetLines: 0,
          bodyMinWords: 0,
          bodyMaxWords: 4,
        },
      },
      frame: {
        ...DEFAULT_CAROUSEL_STYLE_PROFILE.frame,
        signatureDivider: {
          ...DEFAULT_CAROUSEL_STYLE_PROFILE.frame.signatureDivider,
          lineWidthPercent: 60,
          markSizePx: 0,
        },
      },
      referenceSequence: [
        ...DEFAULT_CAROUSEL_STYLE_PROFILE.referenceSequence,
        {},
      ],
    })
    const parsed = carouselStyleProfileSchema.parse(sanitized)

    expect(parsed.middle.copyCapacity.bodyTargetLines).toBe(2)
    expect(parsed.middle.copyCapacity.bodyMinWords).toBe(8)
    expect(parsed.middle.copyCapacity.bodyMaxWords).toBe(12)
    expect(parsed.frame.signatureDivider.lineWidthPercent).toBe(44)
    expect(parsed.frame.signatureDivider.markSizePx).toBe(28)
    expect(parsed.referenceSequence).toEqual(DEFAULT_CAROUSEL_STYLE_PROFILE.referenceSequence)
  })

  it('invalidates cached version-15 profiles', () => {
    expect(carouselStyleProfileSchema.safeParse({
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      version: 15,
    }).success).toBe(false)
  })

  it('keeps measured layout values inside safe render bounds', () => {
    const parsed = carouselStyleProfileSchema.parse({
      version: 16,
      paletteAnalysisVersion: 2,
      colors: { background: '#050505', foreground: '#ffffff', accent: '#00b889' },
      cover: {
        imageMode: 'top_panel',
        imageHeightPercent: 72,
        imagePosition: 'faces',
        textPanelPosition: 'bottom',
        textAlign: 'center',
        copyBlockAnchor: 'center',
        fadeHeightPercent: 8,
        copyTopOffsetPx: 16,
        showEyebrow: false,
      },
      heading: {
        family: 'condensed_sans',
        uppercase: true,
        sizePx: 84,
        lineHeight: 0.9,
        horizontalScale: 0.86,
        maxLines: 3,
        highlightMode: 'accent_text',
        highlightPosition: 'key_phrase',
      },
      supportingText: { uppercase: true, align: 'center', sizePx: 25 },
      frame: { insetPx: 0, panelPaddingPx: 52, showProgress: true, showBrand: true },
      slideArchetypes: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes,
    })
    expect(parsed.cover.imageHeightPercent).toBe(72)
    expect(parsed.cover.copyBlockAnchor).toBe('center')
    expect(parsed.cover.textAlign).toBe('center')
    expect(parsed.heading.family).toBe('condensed_sans')
    expect(parsed.heading.highlightMode).toBe('accent_text')
    expect(parsed.middle.textAlign).toBe('left')
    expect(parsed.slideArchetypes.map((archetype) => archetype.role)).toContain('photo_explainer')
  })

  it('converts a flattened cover into deterministic HTML layout measurements', async () => {
    const reference = await sharp(Buffer.from(`
      <svg width="1080" height="1350" xmlns="http://www.w3.org/2000/svg">
        <rect width="1080" height="900" fill="#9aa4af"/>
        <rect y="900" width="1080" height="450" fill="#050505"/>
        <rect x="62" y="946" width="780" height="74" fill="#ffffff"/>
        <rect x="62" y="1034" width="650" height="74" fill="#00b889"/>
        <rect x="126" y="1142" width="800" height="28" fill="#ffffff"/>
      </svg>
    `)).png().toBuffer()

    const measured = await measureCarouselCoverBuffer(reference)

    expect(measured).not.toBeNull()
    expect(measured?.hasBottomPanel).toBe(true)
    expect(measured?.imageHeightPercent).toBeGreaterThanOrEqual(65)
    expect(measured?.imageHeightPercent).toBeLessThanOrEqual(69)
    expect(measured?.panelPaddingPx).toBeGreaterThanOrEqual(52)
    expect(measured?.panelPaddingPx).toBeLessThanOrEqual(72)
    expect(measured?.colors.accent).toBe('#00b889')
    expect(measured?.semanticPalette.graphic.accent.source).toBe('graphic_region')
    expect(measured?.semanticPalette.photo.some((color) => color.value === '#9aa4af')).toBe(true)
  })

  it('detects a divider that fades toward both outer edges', async () => {
    const reference = await sharp(Buffer.from(`
      <svg width="1080" height="1350" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="left" x1="0" x2="1"><stop stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity=".72"/></linearGradient>
          <linearGradient id="right" x1="0" x2="1"><stop stop-color="#fff" stop-opacity=".72"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
        </defs>
        <rect width="1080" height="900" fill="#8793a0"/>
        <rect y="900" width="1080" height="450" fill="#050505"/>
        <rect x="120" y="910" width="360" height="4" fill="url(#left)"/>
        <rect x="600" y="910" width="360" height="4" fill="url(#right)"/>
        <circle cx="540" cy="912" r="22" fill="#fff"/>
        <rect x="80" y="980" width="920" height="70" fill="#fff"/>
      </svg>
    `)).png().toBuffer()

    const measured = await measureCarouselCoverBuffer(reference)

    expect(measured?.signatureDivider.fadeMode).toBe('outer_edges')
    expect(measured?.signatureDivider.lineOpacity).toBeGreaterThan(0.25)
    expect(measured?.signatureDivider.fadePercent).toBeGreaterThanOrEqual(35)
  })

  it('provides a deterministic selected-carousel fallback', () => {
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.cover.imageMode).toBe('top_panel')
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.cover.copyBlockAnchor).toBe('center')
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.cover.textAlign).toBe('center')
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.heading.highlightMode).toBe('accent_text')
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.middle.backgroundTreatment).toBe('soft_gradient')
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.middle.headingFamily).toBe('body_sans')
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.middle.gradientAnchorXPercent).toBe(58)
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.middle.copyCapacity.headlineTargetLines).toBe(2)
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.middle.copyCapacity.bodyTargetLines).toBe(4)
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.version).toBe(16)
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.paletteAnalysisVersion).toBe(2)
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.map((archetype) => archetype.role)).toEqual([
      'cover',
      'photo_explainer',
      'text_editorial',
      'screenshot_card',
      'close_cta',
    ])
  })

  it('measures centered cover copy independently from an incorrect vision alignment', async () => {
    const reference = await sharp(Buffer.from(`
      <svg width="1080" height="1350" xmlns="http://www.w3.org/2000/svg">
        <rect width="1080" height="760" fill="#58637a"/>
        <rect y="760" width="1080" height="590" fill="#050505"/>
        <rect x="120" y="774" width="350" height="3" fill="#aaa"/>
        <circle cx="540" cy="775" r="20" fill="#fff"/>
        <rect x="610" y="774" width="350" height="3" fill="#aaa"/>
        <rect x="170" y="835" width="740" height="62" fill="#fff"/>
        <rect x="90" y="915" width="900" height="62" fill="#fff"/>
        <rect x="180" y="995" width="720" height="62" fill="#fff"/>
        <rect x="270" y="1260" width="540" height="30" fill="#fff"/>
      </svg>
    `)).png().toBuffer()

    const measured = await measureCarouselCoverBuffer(reference)

    expect(measured?.copyAlignment).toBe('center')
    expect(measured?.signatureDivider.detected).toBe(true)
    expect(measured?.bottomCta.detected).toBe(true)
    expect(measured?.headingTargetLines).toBeGreaterThanOrEqual(3)
    expect(measured?.headingSizePx).toBeGreaterThanOrEqual(70)
    expect(measured?.headingUppercaseLikely).toBe(true)
  })
})
