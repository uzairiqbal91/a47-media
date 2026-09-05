import { describe, expect, it } from 'vitest'
import { DEFAULT_CAROUSEL_LOGO_BOX } from '@/lib/content/carousel-safe-areas'
import type { CarouselRenderInput } from './carousel-render-contract'
import type { ReferenceSlideAnalysis } from './eval/carousel-reference-analysis'
import {
  bindDetectedCarouselComponents,
  compilePostRenderEditableManifest,
  ensureEditableManifestContrast,
} from './reconstruct-ai-carousel-slide'
import sharp from 'sharp'

const slide = {
  position: 1,
  kind: 'cover' as const,
  headline: 'Ranking Differential Shapes Match',
  body: 'The Malaysian pair won in 34 minutes.',
  sourceLine: 'Source: FMT',
  asset: { assetType: 'real_photo' as const, reasonCode: 'operator_source_primary_image' as const },
}

const analysis: ReferenceSlideAnalysis = {
  version: 1,
  position: 1,
  status: 'analysed',
  slideClass: 'cover',
  slideType: 'image_text_split',
  warnings: [],
  components: [{
    role: 'headline',
    box: { x: 0.08, y: 0.2, width: 0.7, height: 0.14 },
    evidence: { source: 'reconciled', confidence: 0.94 },
    text: 'Ranking Differential Shapes Match',
    typography: { family: 'sans', sizePx: 62, weight: 800, lineHeight: 1.02, letterSpacingEm: 0, color: '#112244' },
    colorSemantics: { baseColor: '#112244', emphasisColor: '#2468ee', emphasisMode: 'word', confidence: 0.9,
      observedRuns: [{ text: 'Differential', color: '#2468ee', role: 'emphasis' }] },
  }, {
    role: 'body',
    box: { x: 0.08, y: 0.38, width: 0.7, height: 0.09 },
    evidence: { source: 'ocr_geometry', confidence: 0.9 },
    text: 'The Malaysian pair won in 34 minutes.',
    typography: { family: 'sans', sizePx: 28, weight: 500, lineHeight: 1.2, letterSpacingEm: 0, color: '#111111' },
  }, {
    role: 'logo', semantic: 'brand_mark',
    box: { x: 0.91, y: 0.03, width: 0.02, height: 0.02 },
    evidence: { source: 'vision_classification', confidence: 0.55 },
  }, {
    role: 'progress',
    box: { x: 0.82, y: 0.04, width: 0.12, height: 0.03 },
    evidence: { source: 'ocr_geometry', confidence: 0.88 },
    text: '01 / 07',
  }],
}

function input(): CarouselRenderInput {
  return {
    runId: 'run-1', contentOutputId: 'output-1', width: 1080, height: 1350,
    theme: {
      background: '#f7f2e8', surface: '#ffffff', foreground: '#111111', muted: '#777777', accent: '#2468ee',
      headingFont: 'Montserrat', headingFontWeight: 800, bodyFont: 'Inter', accentFont: 'Inter',
      brandName: 'Daman Markets', brandMarkUrl: 'https://assets.example/logo.png',
    },
    styleProfile: { version: 17, source: 'fallback', confidence: 1, warnings: [], referenceAssetIds: [], referenceSequence: [], slideArchetypes: [] } as unknown as CarouselRenderInput['styleProfile'],
    slides: [slide],
  }
}

describe('post-render editable reconstruction', () => {
  it('binds detected words to canonical fields and never reuses OCR as final copy', () => {
    const bindings = bindDetectedCarouselComponents(analysis, slide)
    expect(bindings).toEqual(expect.arrayContaining([
      expect.objectContaining({ sourceField: 'headline' }),
      expect.objectContaining({ sourceField: 'body' }),
      expect.objectContaining({ sourceField: 'logo' }),
      expect.objectContaining({ sourceField: 'progress' }),
    ]))
    const result = compilePostRenderEditableManifest({
      input: input(), slide, total: 7, analysis,
      cleanBackgroundUrl: 'https://assets.example/clean.png', sourceVariantId: 'variant-1',
    })
    const headline = result.manifest.elements.find((element) => element.id === 'slide-1-headline')
    expect(headline).toMatchObject({ text: slide.headline, color: '#112244', fontFamily: 'Montserrat' })
    expect(headline?.type === 'text' && headline.spans).toEqual([
      { text: 'Ranking ' }, { text: 'Differential', color: '#2468ee' }, { text: ' Shapes Match' },
    ])
  })

  it('derives a slide counter and rejects a tiny low-confidence detected logo slot', () => {
    const result = compilePostRenderEditableManifest({
      input: input(), slide, total: 7, analysis,
      cleanBackgroundUrl: 'https://assets.example/clean.png', sourceVariantId: 'variant-1',
    })
    const progress = result.manifest.elements.find((element) => element.id === 'slide-1-progress')
    expect(progress).toMatchObject({ text: '01 / 07' })
    expect(progress?.box.x).toBeCloseTo(analysis.components[3].box.x)
    expect(progress?.box.y).toBeCloseTo(analysis.components[3].box.y)
    expect(progress?.box.width).toBeCloseTo(analysis.components[3].box.width)
    expect(progress?.box.height).toBeCloseTo(analysis.components[3].box.height)
    expect(result.manifest.elements.find((element) => element.id === 'slide-1-logo'))
      // The ONE fallback logo box, shared with the layered compositor and the editable document.
      .toMatchObject({ src: 'https://assets.example/logo.png', box: DEFAULT_CAROUSEL_LOGO_BOX })
  })

  it('does not invent a slide counter when the final slide contains none', () => {
    const withoutProgress = {
      ...analysis,
      components: analysis.components.filter((component) => component.role !== 'progress'),
    }
    const result = compilePostRenderEditableManifest({
      input: input(), slide, total: 7, analysis: withoutProgress,
      cleanBackgroundUrl: 'https://assets.example/clean.png', sourceVariantId: 'variant-1',
    })
    expect(result.manifest.elements.some((element) => element.id === 'slide-1-progress')).toBe(false)
  })

  it('reconstructs an outlined pill and divider as native shapes', () => {
    const decorated: ReferenceSlideAnalysis = {
      ...analysis,
      components: [
        ...analysis.components,
        {
          role: 'pill', semantic: 'date_badge', text: '29 JUL 2026', textPresent: true,
          box: { x: 0.08, y: 0.08, width: 0.28, height: 0.055 },
          evidence: { source: 'vision_classification', confidence: 0.94 },
          fillMode: 'outline', strokeColor: '#e6bd32', strokeWidthPx: 3, cornerRadiusPx: 28,
          typography: { family: 'sans', sizePx: 22, weight: 700, lineHeight: 1, letterSpacingEm: 0, color: '#ffffff' },
        },
        {
          role: 'divider', box: { x: 0.08, y: 0.5, width: 0.12, height: 0.004 }, fillColor: '#e6bd32',
          evidence: { source: 'vision_classification', confidence: 0.9 },
        },
      ],
    }
    const decoratedSlide = { ...slide, dateLabel: '29 JUL 2026' }
    const result = compilePostRenderEditableManifest({
      input: input(), slide: decoratedSlide, total: 7, analysis: decorated,
      cleanBackgroundUrl: 'https://assets.example/clean.png', sourceVariantId: 'variant-1',
    })
    expect(result.manifest.elements).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Detected pill container', type: 'rectangle', strokeColor: '#e6bd32', strokeWidthPx: 3, borderRadiusPx: 28 }),
      expect.objectContaining({ name: 'Detected divider', type: 'rectangle', fill: '#e6bd32' }),
    ]))
  })

  it('does not invent a numeric counter when progress dots have no text', () => {
    const dots = {
      ...analysis,
      components: [
        ...analysis.components.filter((component) => component.role !== 'progress'),
        {
          role: 'progress' as const,
          box: { x: 0.82, y: 0.04, width: 0.12, height: 0.03 },
          evidence: { source: 'vision_classification' as const, confidence: 0.9 },
        },
      ],
    }
    const result = compilePostRenderEditableManifest({
      input: input(), slide, total: 7, analysis: dots,
      cleanBackgroundUrl: 'https://assets.example/clean.png', sourceVariantId: 'variant-1',
    })
    expect(result.manifest.elements.some((element) => element.id === 'slide-1-progress')).toBe(false)
  })

  it('persists a durable private logo reference instead of an expiring signed URL', () => {
    const durableInput = input()
    durableInput.theme.brandMarkStoragePath = 'workspace-1/brand-kit-1/logo.png'
    const result = compilePostRenderEditableManifest({
      input: durableInput, slide, total: 7, analysis,
      cleanBackgroundUrl: 'https://assets.example/clean.png', sourceVariantId: 'variant-1',
    })
    expect(result.manifest.elements.find((element) => element.id === 'slide-1-logo'))
      .toMatchObject({ src: 'a47-brand-asset:workspace-1%2Fbrand-kit-1%2Flogo.png' })
  })

  it('places recovered primary media between the base background and editable copy', () => {
    const result = compilePostRenderEditableManifest({
      input: input(), slide, total: 7, analysis,
      cleanBackgroundUrl: 'https://assets.example/base.png',
      primaryMedia: {
        url: 'https://assets.example/media.png',
        box: { x: 0.12, y: 0.55, width: 0.76, height: 0.32 },
        fit: 'contain',
        confidence: 0.92,
      },
      sourceVariantId: 'variant-1',
    })
    const media = result.manifest.elements.find((element) => element.name === 'Primary media')
    expect(media).toMatchObject({
      type: 'image',
      zIndex: 10,
      locked: false,
      src: 'https://assets.example/media.png',
      box: { x: 0.12, y: 0.55, width: 0.76, height: 0.32 },
    })
    const headline = result.manifest.elements.find((element) => element.id === 'slide-1-headline')
    expect(headline?.zIndex).toBeGreaterThan(media?.zIndex ?? 0)
  })

  it('uses an inferred editable box when Gemini and OCR miss required copy geometry', () => {
    const missed = { ...analysis, components: analysis.components.filter((component) => component.role !== 'headline') }
    const result = compilePostRenderEditableManifest({
      input: input(), slide, total: 7, analysis: missed,
      cleanBackgroundUrl: 'https://assets.example/clean.png', sourceVariantId: 'variant-1',
    })
    expect(result.reasonCodes).toContain('required_headline_geometry_missing')
    expect(result.manifest.elements.find((element) => element.id === 'slide-1-headline'))
      .toMatchObject({ text: slide.headline, origin: 'inferred' })
  })

  it('replaces an unreadable detected text colour using the actual clean background', async () => {
    const result = compilePostRenderEditableManifest({
      input: input(), slide, total: 7, analysis,
      cleanBackgroundUrl: 'https://assets.example/clean.png', sourceVariantId: 'variant-1',
    })
    const cleanBackground = await sharp({
      create: { width: 1080, height: 1350, channels: 3, background: '#112244' },
    }).png().toBuffer()
    const contrasted = await ensureEditableManifestContrast({ manifest: result.manifest, cleanBackground, input: input() })
    const headline = contrasted.elements.find((element) => element.id === 'slide-1-headline')
    expect(headline?.type === 'text' && headline.color).toBe('#ffffff')
    expect(headline?.warnings.join(' ')).toContain('adjusted for contrast')
  })
})
