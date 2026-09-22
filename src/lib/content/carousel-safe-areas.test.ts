import { describe, expect, it } from 'vitest'
import {
  CAROUSEL_SAFE_AREA_CONTRACT_VERSION,
  DEFAULT_CAROUSEL_LOGO_BOX,
  DEFAULT_CAROUSEL_SAFE_MARGINS,
  GPT_IMAGE_PROVIDER_ASPECT,
  clampBoxToCarouselSafeArea,
  deriveCarouselCopyBudget,
  planCarouselSlotFit,
  projectSafeMarginsOntoProviderCanvas,
  resolveCarouselCopyLanguage,
  resolveCarouselSafeAreaContract,
} from '@/lib/content/carousel-safe-areas'
import {
  carouselSafeAreaReasonCodes,
  evaluateCarouselSafeAreaFit,
} from '@/lib/content/carousel-safe-area-audit'
import {
  CAROUSEL_RENDER_HEIGHT,
  CAROUSEL_RENDER_WIDTH,
} from '@/lib/content/carousel-render-contract'
import {
  DEFAULT_CAROUSEL_STYLE_PROFILE,
  type CarouselStyleProfile,
} from '@/lib/content/carousel-style-profile'

const canvas = { width: CAROUSEL_RENDER_WIDTH, height: CAROUSEL_RENDER_HEIGHT }

const editorialSlide = { position: 3, kind: 'receipt', styleArchetypeRole: 'text_editorial' as const }
const coverSlide = { position: 1, kind: 'cover', styleArchetypeRole: 'cover' as const }

function withReferenceLayout(
  layout: Record<string, unknown>,
  archetypeId = 'text-editorial',
): CarouselStyleProfile {
  return {
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    referenceKind: 'multi_seed_set',
    referenceSequence: [
      {
        position: 1,
        archetypeId,
        slideClass: 'content',
        layout: {
          source: 'reconciled_component_analysis',
          confidence: 0.9,
          warnings: [],
          ...layout,
        },
      },
    ],
  } as unknown as CarouselStyleProfile
}

const inside = (
  box: { x: number; y: number; width: number; height: number },
  bounds: { x: number; y: number; width: number; height: number },
): boolean =>
  box.x >= bounds.x - 1e-6 &&
  box.y >= bounds.y - 1e-6 &&
  box.x + box.width <= bounds.x + bounds.width + 1e-6 &&
  box.y + box.height <= bounds.y + bounds.height + 1e-6

const overlaps = (
  left: { x: number; y: number; width: number; height: number },
  right: { x: number; y: number; width: number; height: number },
): boolean =>
  left.x < right.x + right.width &&
  right.x < left.x + left.width &&
  left.y < right.y + right.height &&
  right.y < left.y + left.height

describe('resolveCarouselSafeAreaContract', () => {
  it('uses deterministic default margins when no style reference exists', () => {
    const contract = resolveCarouselSafeAreaContract({
      profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      slide: editorialSlide,
      canvas,
    })

    expect(contract.version).toBe(CAROUSEL_SAFE_AREA_CONTRACT_VERSION)
    expect(contract.source).toBe('archetype')
    expect(contract.margins).toEqual(DEFAULT_CAROUSEL_SAFE_MARGINS)
    expect(contract.safeArea).toEqual({ x: 0.05, y: 0.05, width: 0.9, height: 0.9 })
  })

  it('keeps every default archetype slot inside the default safe area without shrinking it', () => {
    for (const slide of [coverSlide, editorialSlide, { position: 2, kind: 'news' }]) {
      const contract = resolveCarouselSafeAreaContract({
        profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
        slide,
        canvas,
      })
      for (const name of ['headline', 'body'] as const) {
        const slot = contract.slots[name]
        expect(inside(slot.box, contract.safeArea)).toBe(true)
        expect(slot.box).toEqual(slot.requestedBox)
        expect(slot.adjustments).toEqual([])
      }
    }
  })

  it('preserves stricter geometry extracted from the selected style reference', () => {
    const narrow = { x: 0.18, y: 0.30, width: 0.40, height: 0.12 }
    const contract = resolveCarouselSafeAreaContract({
      profile: withReferenceLayout({
        headlineSlot: {
          presence: 'required',
          box: narrow,
          align: 'left',
          verticalAlign: 'top',
          targetLines: 2,
          minLines: 1,
          maxLines: 3,
          minWords: 3,
          maxWords: 12,
          overflow: 'rewrite',
        },
      }),
      slide: { position: 1, kind: 'news' },
      canvas,
    })

    expect(contract.source).toBe('reference_layout')
    expect(contract.slots.headline.box).toEqual(narrow)
    // The reference is stricter than the 5% default on the left, so the safe area tightens too.
    expect(contract.margins.left).toBeGreaterThan(DEFAULT_CAROUSEL_SAFE_MARGINS.left)
  })

  it('clamps a slot that crosses the safe margin back inside it', () => {
    const contract = resolveCarouselSafeAreaContract({
      profile: withReferenceLayout({
        headlineSlot: {
          presence: 'required',
          box: { x: 0.0, y: 0.0, width: 1, height: 0.3 },
          align: 'left',
          verticalAlign: 'top',
          targetLines: 2,
          minLines: 1,
          maxLines: 3,
          minWords: 3,
          maxWords: 12,
          overflow: 'rewrite',
        },
      }),
      slide: { position: 1, kind: 'news' },
      canvas,
    })

    const headline = contract.slots.headline
    expect(inside(headline.box, contract.safeArea)).toBe(true)
    expect(headline.adjustments).toContain('clamped_to_safe_area')
  })
})

describe('protected logo and header regions', () => {
  // ENG-803 — the brand's own setting wins: the logo is drawn THERE, so that is what copy avoids.
  it('uses the brand logo setting as the logo region, over the default and over a reference slot', () => {
    const contract = resolveCarouselSafeAreaContract({
      profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      slide: editorialSlide,
      canvas,
      hasBrandMark: true,
      logoPlacement: { position: 'bottom-left', size: 'small' },
    })
    const logo = contract.protectedRegions.find((region) => region.kind === 'logo')
    expect(logo?.source).toBe('workspace_logo_setting')
    expect(logo?.box.x).toBeCloseTo(0.04)
    expect((logo?.box.y ?? 0) + (logo?.box.height ?? 0)).toBeCloseTo(0.96)
    // A setting with no logo to place protects nothing.
    const noMark = resolveCarouselSafeAreaContract({
      profile: DEFAULT_CAROUSEL_STYLE_PROFILE, slide: editorialSlide, canvas, hasBrandMark: false,
      logoPlacement: { position: 'bottom-left', size: 'small' },
    })
    expect(noMark.protectedRegions.some((region) => region.kind === 'logo')).toBe(false)
  })

  it('registers a workspace logo as a protected region even with no detected slot', () => {
    const contract = resolveCarouselSafeAreaContract({
      profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      slide: editorialSlide,
      canvas,
      hasBrandMark: true,
    })

    const logo = contract.protectedRegions.find((region) => region.kind === 'logo')
    expect(logo?.box).toEqual(DEFAULT_CAROUSEL_LOGO_BOX)
    expect(logo?.source).toBe('workspace_logo_default')
    expect(contract.headerZone).not.toBeNull()
  })

  it('registers no logo region when the workspace has no brand mark', () => {
    const contract = resolveCarouselSafeAreaContract({
      profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      slide: editorialSlide,
      canvas,
      hasBrandMark: false,
    })

    expect(contract.protectedRegions.some((region) => region.kind === 'logo')).toBe(false)
    expect(contract.slots.headline.adjustments).toEqual([])
  })

  it('records a logo overlap without reshaping the text slot around it', () => {
    const withLogo = resolveCarouselSafeAreaContract({
      profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      slide: editorialSlide,
      canvas,
      hasBrandMark: true,
    })
    const logo = withLogo.protectedRegions.find((region) => region.kind === 'logo')!

    // The selected reference decides where a mark sits. Narrowing the headline to dodge it would
    // fight a composition the reference already made; the overlap is reported instead.
    expect(overlaps(withLogo.slots.headline.requestedBox, logo.box)).toBe(true)
    expect(withLogo.slots.headline.box).toEqual(withLogo.slots.headline.requestedBox)
    expect(withLogo.slots.headline.adjustments).toEqual([])
  })

  it('treats a detected date pill and top-left logo as one header zone', () => {
    const contract = resolveCarouselSafeAreaContract({
      profile: withReferenceLayout({
        logoSlot: { box: { x: 0.06, y: 0.05, width: 0.16, height: 0.08 }, confidence: 0.9 },
        dateBadge: {
          box: { x: 0.62, y: 0.05, width: 0.3, height: 0.06 },
          align: 'center',
          fillColor: '#111111',
          textColor: '#ffffff',
          opacity: 1,
          cornerRadiusPx: 12,
          locale: 'en-GB',
          format: 'day_month_year',
          confidence: 0.8,
        },
      }),
      slide: { position: 1, kind: 'news' },
      canvas,
    })

    expect(contract.protectedRegions.map((region) => region.kind).sort())
      .toEqual(['date_pill', 'logo'])
    expect(contract.headerZone).toEqual({ x: 0.06, y: 0.05, width: 0.86, height: 0.08 })
  })

  it('does not protect a full-bleed media field, only inset figures', () => {
    const fullBleed = resolveCarouselSafeAreaContract({
      profile: withReferenceLayout({ mediaBox: { x: 0, y: 0, width: 1, height: 1 } }),
      slide: { position: 1, kind: 'news' },
      canvas,
    })
    expect(fullBleed.protectedRegions.some((region) => region.kind === 'media')).toBe(false)

    const insetCard = resolveCarouselSafeAreaContract({
      profile: withReferenceLayout({ mediaBox: { x: 0.08, y: 0.08, width: 0.84, height: 0.34 } }),
      slide: { position: 1, kind: 'news' },
      canvas,
    })
    expect(insetCard.protectedRegions.some((region) => region.kind === 'media')).toBe(true)
  })

  it('protects a detected person portrait so copy cannot land on the face', () => {
    const contract = resolveCarouselSafeAreaContract({
      profile: withReferenceLayout({
        semanticElements: [{
          componentId: 'portrait_a',
          role: 'figure',
          box: { x: 0.55, y: 0.10, width: 0.38, height: 0.42 },
          kind: 'person_portrait',
          relations: [],
          confidence: 0.9,
        }],
      }),
      slide: { position: 1, kind: 'news' },
      canvas,
    })

    expect(contract.protectedRegions.some((region) => region.kind === 'portrait')).toBe(true)
  })
})

describe('deriveCarouselCopyBudget', () => {
  const typography = { sizePx: 54, weight: 700, lineHeight: 1.05, letterSpacingEm: 0 }

  it('derives more capacity from a larger slot', () => {
    const small = deriveCarouselCopyBudget({
      box: { x: 0.07, y: 0.2, width: 0.30, height: 0.10 },
      canvas,
      typography,
    })
    const large = deriveCarouselCopyBudget({
      box: { x: 0.07, y: 0.2, width: 0.86, height: 0.30 },
      canvas,
      typography,
    })

    expect(large.maxLines).toBeGreaterThan(small.maxLines)
    expect(large.maxWords).toBeGreaterThan(small.maxWords)
    expect(large.maxCharacters).toBeGreaterThan(small.maxCharacters)
  })

  it('never promises more lines than the slot height can show', () => {
    const budget = deriveCarouselCopyBudget({
      box: { x: 0.07, y: 0.2, width: 0.86, height: 0.11 },
      canvas,
      typography,
      contractMaxLines: 9,
    })

    const lineHeightPx = typography.sizePx * typography.lineHeight
    expect(budget.maxLines).toBeLessThanOrEqual(
      Math.floor((0.11 * canvas.height) / lineHeightPx),
    )
    expect(budget.maxLines).toBeGreaterThanOrEqual(1)
  })

  it('gives a spaceless script a smaller character budget than Latin at the same size', () => {
    const box = { x: 0.07, y: 0.2, width: 0.86, height: 0.2 }
    const latin = deriveCarouselCopyBudget({ box, canvas, typography, language: 'latin' })
    const cjk = deriveCarouselCopyBudget({ box, canvas, typography, language: 'cjk' })

    expect(cjk.maxCharacters).toBeLessThan(latin.maxCharacters)
  })

  it('detects the copy language from the supplied sample', () => {
    expect(resolveCarouselCopyLanguage('Bahrain pays the hosting fee')).toBe('latin')
    expect(resolveCarouselCopyLanguage('巴林支付主办费用')).toBe('cjk')
    expect(resolveCarouselCopyLanguage('')).toBe('latin')
  })
})

describe('planCarouselSlotFit', () => {
  const contract = resolveCarouselSafeAreaContract({
    profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
    slide: editorialSlide,
    canvas,
  })

  it('accepts copy that already fits at the contract size', () => {
    const plan = planCarouselSlotFit({
      text: 'Bahrain pays the fee',
      slot: contract.slots.headline,
      canvas,
    })

    expect(plan.action).toBe('fit')
    expect(plan.fontSizePx).toBe(contract.slots.headline.typography.sizePx)
    expect(plan.truncated).toBe(false)
  })

  it('asks for a rewrite when required copy cannot fit above the readable minimum', () => {
    const plan = planCarouselSlotFit({
      text: 'Bahrain pays the hosting fee while Malaysia funds every stage of track preparation, resurfacing and the safety barriers demanded by the sanctioning body before any race weekend can be approved',
      slot: contract.slots.headline,
      canvas,
    })

    expect(plan.action).toBe('rewrite')
    expect(plan.fontSizePx).toBeGreaterThanOrEqual(contract.slots.headline.budget.minFontSizePx)
  })

  it('drops optional copy rather than shrinking it below the readable minimum', () => {
    const footer = contract.slots.footer
    const plan = planCarouselSlotFit({
      text: 'Source: an unusually long attribution line that names four separate publications, each of their datelines, the wire service that syndicated the original report, the analyst note it quoted, and the regulatory filing that the analyst note itself was drawing every one of its figures from',
      slot: footer,
      canvas,
    })

    expect(footer.presence).toBe('optional')
    expect(plan.action).toBe('drop_optional')
  })

  it('reports a degenerate slot as unfittable instead of silently clipping', () => {
    const plan = planCarouselSlotFit({
      text: 'Bahrain pays the hosting fee',
      slot: {
        ...contract.slots.headline,
        box: { x: 0.07, y: 0.2, width: 0.01, height: 0.004 },
        budget: deriveCarouselCopyBudget({
          box: { x: 0.07, y: 0.2, width: 0.01, height: 0.004 },
          canvas,
          typography: contract.slots.headline.typography,
        }),
      },
      canvas,
    })

    expect(plan.action).toBe('unfittable')
  })
})

describe('evaluateCarouselSafeAreaFit', () => {
  const contract = resolveCarouselSafeAreaContract({
    profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
    slide: editorialSlide,
    canvas,
    hasBrandMark: true,
  })
  const noLogoContract = resolveCarouselSafeAreaContract({
    profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
    slide: editorialSlide,
    canvas,
  })

  it('passes when every placement sits inside its resolved slot', () => {
    const audit = evaluateCarouselSafeAreaFit({
      contract: noLogoContract,
      placements: [
        { slot: 'headline', box: noLogoContract.slots.headline.box, lines: 2, fontSizePx: 54 },
        { slot: 'body', box: noLogoContract.slots.body.box, lines: 3, fontSizePx: 34 },
      ],
    })

    expect(audit.status).toBe('pass')
    expect(audit.violations).toEqual([])
    expect(carouselSafeAreaReasonCodes(audit)).toEqual([])
  })

  it('fails a required placement that crosses the safe area', () => {
    const audit = evaluateCarouselSafeAreaFit({
      contract,
      placements: [
        { slot: 'headline', box: { x: 0.02, y: 0.06, width: 0.5, height: 0.1 }, lines: 2 },
      ],
    })

    expect(audit.status).toBe('fail')
    expect(audit.violations.map((violation) => violation.code)).toContain('text_outside_safe_area')
    expect(carouselSafeAreaReasonCodes(audit)).toContain('required_copy_outside_safe_area')
  })

  it('flags text that covers a protected logo, without failing the render', () => {
    // Deliberately inside the safe area, so the only violation on trial is the logo overlap.
    const audit = evaluateCarouselSafeAreaFit({
      contract,
      placements: [{ slot: 'headline', box: { x: 0.82, y: 0.06, width: 0.12, height: 0.08 }, lines: 1 }],
    })

    expect(audit.violations.map((violation) => violation.code))
      .toContain('text_overlaps_protected_region')
    expect(carouselSafeAreaReasonCodes(audit)).toContain('text_overlaps_protected_region')
    // Advisory only: the reference owns logo placement, so this must not fail the render.
    expect(audit.status).toBe('needs_review')
  })

  it('flags clipped copy and copy that overruns its measured box after font fallback', () => {
    const audit = evaluateCarouselSafeAreaFit({
      contract,
      placements: [
        { slot: 'headline', box: contract.slots.headline.box, lines: 2, truncated: true },
        {
          slot: 'body',
          box: contract.slots.body.box,
          lines: 2,
          fontFallback: true,
          measuredWidthPx: contract.slots.body.box.width * canvas.width + 24,
        },
      ],
    })

    const codes = audit.violations.map((violation) => violation.code)
    expect(codes).toContain('text_clipped')
    expect(codes).toContain('font_fallback_overflow')
  })

  it('flags two text placements that overlap each other', () => {
    const audit = evaluateCarouselSafeAreaFit({
      contract,
      placements: [
        { slot: 'headline', box: { x: 0.08, y: 0.30, width: 0.8, height: 0.2 }, lines: 2 },
        { slot: 'body', box: { x: 0.08, y: 0.40, width: 0.8, height: 0.2 }, lines: 3 },
      ],
    })

    expect(audit.violations.map((violation) => violation.code)).toContain('text_overlaps_text')
  })

  it('flags copy that exceeds the geometric word budget', () => {
    const audit = evaluateCarouselSafeAreaFit({
      contract,
      placements: [{
        slot: 'headline',
        box: contract.slots.headline.box,
        lines: 2,
        wordCount: contract.slots.headline.budget.maxWords + 5,
      }],
    })

    expect(audit.violations.map((violation) => violation.code)).toContain('copy_over_budget')
  })
})

describe('clampBoxToCarouselSafeArea', () => {
  it('gives an exporter the identical geometry the renderer resolved', () => {
    const contract = resolveCarouselSafeAreaContract({
      profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      slide: editorialSlide,
      canvas,
      hasBrandMark: true,
    })

    expect(clampBoxToCarouselSafeArea(contract.slots.headline.requestedBox, contract, 'headline'))
      .toEqual(contract.slots.headline.box)
  })

  it('shrinks a broad detection rectangle back onto the intended text region', () => {
    const contract = resolveCarouselSafeAreaContract({
      profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      slide: editorialSlide,
      canvas,
      hasBrandMark: true,
    })
    const broad = { x: 0.0, y: 0.0, width: 1, height: 1 }

    const clamped = clampBoxToCarouselSafeArea(broad, contract, 'headline')
    expect(inside(clamped, contract.safeArea)).toBe(true)
    // A whole-canvas OCR rectangle must not survive as an editable text box.
    expect(clamped).toEqual(contract.slots.headline.box)
  })
})

describe('language and long-copy budgets end to end', () => {
  it('measures budgets in the script the copy is actually written in', () => {
    const latin = resolveCarouselSafeAreaContract({
      profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      slide: editorialSlide,
      canvas,
      copySample: 'Bahrain pays the hosting fee while Malaysia funds track preparation',
    })
    const cjk = resolveCarouselSafeAreaContract({
      profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      slide: editorialSlide,
      canvas,
      copySample: '巴林支付主办费用，马来西亚承担赛道整备开销',
    })

    expect(latin.slots.body.budget.language).toBe('latin')
    expect(cjk.slots.body.budget.language).toBe('cjk')
    expect(cjk.slots.body.budget.maxCharacters).toBeLessThan(latin.slots.body.budget.maxCharacters)
  })

  it('asks for a rewrite when body copy runs well past its measured slot', () => {
    const contract = resolveCarouselSafeAreaContract({
      profile: DEFAULT_CAROUSEL_STYLE_PROFILE,
      slide: editorialSlide,
      canvas,
    })
    const long = Array.from({ length: 14 }, () =>
      'Bahrain pays the hosting fee while Malaysia funds every stage of track preparation.',
    ).join(' ')

    const plan = planCarouselSlotFit({ text: long, slot: contract.slots.body, canvas })

    expect(contract.slots.body.presence).toBe('required')
    expect(plan.action).toBe('rewrite')
    expect(plan.truncated).toBe(true)
  })
})

describe('projectSafeMarginsOntoProviderCanvas (ENG-711)', () => {
  const canvas = { width: 1080, height: 1350 }

  it('a 3:4 provider canvas is 1440 tall at 1080 wide and loses 45 px top and bottom to the crop', () => {
    const projected = projectSafeMarginsOntoProviderCanvas({
      margins: DEFAULT_CAROUSEL_SAFE_MARGINS,
      canvas,
      providerAspect: GPT_IMAGE_PROVIDER_ASPECT,
    })
    expect(projected.canvasPx).toEqual({ width: 1080, height: 1440 })
    expect(projected.cropPx).toBe(45)
    expect(projected.cropShare).toBe(0.03125)
  })

  it('the vertical margins carry the crop plus the contract margin scaled to the kept height', () => {
    const projected = projectSafeMarginsOntoProviderCanvas({
      margins: DEFAULT_CAROUSEL_SAFE_MARGINS,
      canvas,
      providerAspect: GPT_IMAGE_PROVIDER_ASPECT,
    })
    // 1/32 (crop) + 0.05 × 15/16 (the 4:5 margin, on the taller canvas) = 0.078125 → 112.5 px of 1440.
    expect(projected.margins.top).toBe(0.078125)
    expect(projected.margins.bottom).toBe(0.078125)
    // After the crop: 112.5 − 45 = 67.5 px of the delivered 1350 — the 5% the contract promised.
    expect(projected.margins.top * 1440 - projected.cropPx).toBeCloseTo(0.05 * 1350, 5)
    // Width is unchanged, so are the side margins.
    expect(projected.margins.left).toBe(DEFAULT_CAROUSEL_SAFE_MARGINS.left)
    expect(projected.margins.right).toBe(DEFAULT_CAROUSEL_SAFE_MARGINS.right)
  })

  it('a reference-measured margin is inflated additively, never replaced', () => {
    const projected = projectSafeMarginsOntoProviderCanvas({
      margins: { top: 0.025, right: 0.03, bottom: 0.12, left: 0.03 },
      canvas,
      providerAspect: GPT_IMAGE_PROVIDER_ASPECT,
    })
    expect(projected.margins.top).toBe(0.054688)
    expect(projected.margins.bottom).toBe(0.14375)
    expect(projected.margins.right).toBe(0.03)
  })

  it('a provider that paints 4:5 exactly gets the contract back unchanged with no crop', () => {
    const projected = projectSafeMarginsOntoProviderCanvas({
      margins: DEFAULT_CAROUSEL_SAFE_MARGINS,
      canvas,
      providerAspect: { width: 4, height: 5 },
    })
    expect(projected).toEqual({ canvasPx: canvas, margins: DEFAULT_CAROUSEL_SAFE_MARGINS, cropPx: 0, cropShare: 0 })
  })
})
