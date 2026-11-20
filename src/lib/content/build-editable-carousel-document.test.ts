import { describe, expect, it } from 'vitest'
import { buildEditableCarouselDocument, withCurrentChatLogo } from './build-editable-carousel-document'
import type { CarouselRenderInput } from './carousel-render-contract'
import { carouselBoxesOverlap, resolveCarouselSafeAreaContract } from './carousel-safe-areas'

function input(photo = 'https://assets.example/photo.webp', logo = 'https://assets.example/logo.png'): CarouselRenderInput {
  return {
    runId: 'run-1', contentOutputId: 'output-1', width: 1080, height: 1440,
    theme: {
      background: '#09080a', surface: '#111111', foreground: '#ffffff', muted: '#999999', accent: '#c33436',
      headingFont: 'Montserrat', headingFontWeight: 700, bodyFont: 'Montserrat', accentFont: 'Montserrat',
      brandName: 'A47', brandMarkUrl: logo,
    },
    styleProfile: {
      version: 17, source: 'fallback', confidence: 1, warnings: [], referenceAssetIds: [],
      referenceSequence: [], semanticPalette: undefined,
      slideArchetypes: [{
        id: 'cover', role: 'cover', confidence: 1, mediaMode: 'full_bleed',
        slots: {
          headline: { presence: 'required', box: { x: .08, y: .7, width: .84, height: .2 }, align: 'left', verticalAlign: 'top', targetLines: 3, minLines: 1, maxLines: 4, minWords: 1, maxWords: 20, overflow: 'rewrite', typography: { family: 'sans', sizePx: 64, weight: 700, lineHeight: 1.05, letterSpacingEm: 0 } },
          body: { presence: 'optional', box: { x: .08, y: .9, width: .84, height: .05 }, align: 'left', verticalAlign: 'top', targetLines: 1, minLines: 0, maxLines: 2, minWords: 0, maxWords: 20, overflow: 'hide_optional' },
        },
      }],
    } as unknown as CarouselRenderInput['styleProfile'],
    slides: [{ position: 1, kind: 'cover', headline: 'After 22 Years, Loke Steps Down', highlightPhrase: 'Steps Down', resolvedImageUrl: photo, asset: { assetType: 'real_photo', reasonCode: 'operator_source_primary_image' } }],
  }
}

const variant = { id: 'variant-1', method: 'ai_reference' as const, imageUrls: ['https://assets.example/seedream.png'] }

describe('buildEditableCarouselDocument', () => {
  it('uses a persisted post-render reconstruction instead of rebuilding from the selected reference', () => {
    const reconstructedManifest = {
      manifestVersion: 1 as const,
      revision: 1,
      canvas: { width: 1080, height: 1350, background: '#09080a' },
      provenance: { fixture: 'post_render_reconstruction_v1', sourceVariantId: 'variant-1', sourceMethod: 'ai_reference' },
      elements: [{
        id: 'slide-1-clean-background', name: 'Clean generated background', type: 'image' as const,
        src: 'https://assets.example/clean.png', box: { x: 0, y: 0, width: 1, height: 1 },
        zIndex: 0, locked: false, origin: 'detected' as const, warnings: [], fit: 'fill' as const,
        objectPosition: '50% 50%', alt: 'clean',
      }, {
        id: 'slide-1-headline', name: 'headline', type: 'text' as const,
        box: { x: 0.1, y: 0.2, width: 0.8, height: 0.12 }, zIndex: 30, locked: false,
        origin: 'detected' as const, warnings: [], text: 'After 22 Years, Loke Steps Down', spans: [],
        color: '#ffffff', fontFamily: 'Montserrat', fontSizePx: 64, fontWeight: 700,
        lineHeight: 1.05, align: 'left' as const, paddingPx: 0, borderRadiusPx: 0,
      }],
    }
    const document = buildEditableCarouselDocument({
      input: input(),
      variant: {
        ...variant,
        renderMetadata: {
          editable_reconstruction: {
            version: 2, status: 'ready', requestedAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z', completedSlides: 1, expectedSlides: 1,
            slides: [{ position: 1, status: 'ready', sourceImageUrl: variant.imageUrls[0],
              cleanBackgroundUrl: 'https://assets.example/clean.png', sourceBindings: [], reasonCodes: [],
              manifest: reconstructedManifest }],
          },
        },
      },
    })
    expect(document.classification).toBe('layered')
    expect(document.slides[0]).toEqual(reconstructedManifest)
    expect(document.slides[0].elements.some((element) => element.name === 'Text panel')).toBe(false)
  })

  it('keeps a partial post-render reconstruction downloadable', () => {
    const reconstructedManifest = buildEditableCarouselDocument({ input: input(), variant }).slides[0]
    const document = buildEditableCarouselDocument({
      input: input(),
      variant: {
        ...variant,
        renderMetadata: {
          editable_reconstruction: {
            version: 2, status: 'partial', requestedAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z', completedSlides: 1, expectedSlides: 1,
            slides: [{
              position: 1, status: 'partial', sourceImageUrl: variant.imageUrls[0],
              cleanBackgroundUrl: null, sourceBindings: [],
              reasonCodes: ['editable_reconstruction_slide_fallback'], manifest: reconstructedManifest,
            }],
          },
        },
      },
    })
    expect(document.classification).toBe('partial')
    expect(document.reasonCodes).toContain('post_render_reconstruction_partial')
    expect(document.warnings).toContain('editable_reconstruction_slide_fallback')
  })

  it('repairs overlapping text in an already persisted reconstruction', () => {
    const value = input()
    value.slides[0].body = 'The party will elect a new leader.'
    const textElement = (field: 'headline' | 'body', text: string, box: { x: number; y: number; width: number; height: number }) => ({
      id: `slide-1-${field}`, name: field, type: 'text' as const, box,
      zIndex: field === 'headline' ? 30 : 31, locked: false, origin: 'detected' as const,
      warnings: [], text, spans: [], color: '#ffffff', fontFamily: 'Montserrat',
      fontSizePx: field === 'headline' ? 56 : 21, fontWeight: 700, lineHeight: 1.1,
      align: 'left' as const, paddingPx: 0, borderRadiusPx: 0,
    })
    const manifest = {
      manifestVersion: 1 as const, revision: 1,
      canvas: { width: 1080, height: 1350, background: '#09080a' },
      provenance: { fixture: 'post_render_reconstruction_v1', sourceVariantId: 'variant-1', sourceMethod: 'ai_reference' },
      elements: [
        textElement('headline', value.slides[0].headline, { x: 0.07, y: 0.72, width: 0.86, height: 0.11 }),
        textElement('body', value.slides[0].body, { x: 0.062, y: 0.725, width: 0.41, height: 0.205 }),
      ],
    }
    const document = buildEditableCarouselDocument({
      input: value,
      variant: {
        ...variant,
        renderMetadata: {
          editable_reconstruction: {
            version: 2, status: 'ready', requestedAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z', completedSlides: 1, expectedSlides: 1,
            slides: [{ position: 1, status: 'ready', sourceImageUrl: variant.imageUrls[0],
              cleanBackgroundUrl: 'https://assets.example/clean.png', sourceBindings: [], reasonCodes: [], manifest }],
          },
        },
      },
    })
    const headline = document.slides[0].elements.find((element) => element.id === 'slide-1-headline')!
    const body = document.slides[0].elements.find((element) => element.id === 'slide-1-body')!

    expect(carouselBoxesOverlap(headline.box, body.box, 0.0005)).toBe(false)
    expect(document.classification).toBe('partial')
    expect(document.reasonCodes).toEqual(expect.arrayContaining([
      'headline_geometry_repaired', 'body_geometry_repaired', 'text_overlap_repaired',
    ]))
  })

  it('U4: prefers the persisted clean background over the flattened fallback for layered variants', () => {
    const base = input('', '')
    base.slides[0].resolvedImageUrl = undefined
    const layered = {
      id: 'variant-2', method: 'html_css' as const, imageUrls: ['https://assets.example/composite.png'],
      renderMetadata: { layout_metrics: [{ position: 1, backgroundUrl: 'https://assets.example/slide-1-bg.png' }] },
    }
    const doc = buildEditableCarouselDocument({ input: base, variant: layered })
    const bg = doc.slides[0].elements.find((el) => el.id === 'slide-1-background')
    expect(bg?.type).toBe('image')
    expect(bg && 'src' in bg ? bg.src : undefined).toBe('https://assets.example/slide-1-bg.png')
    expect(bg?.box).toEqual({ x: 0, y: 0, width: 1, height: 1 })
    expect(doc.warnings).not.toContain('flattened_ai_artwork_used_as_export_fallback')
    expect(doc.reasonCodes ?? []).not.toContain('clean_source_photo_missing')
  })

  it('ENG-2064: lays no text panel over a template background whose fade is already painted in', () => {
    const base = input('', '')
    base.slides[0].resolvedImageUrl = undefined
    base.styleProfile.referenceSequence = [{
      position: 1, archetypeId: 'cover',
      layout: {
        source: 'reconciled_component_analysis', confidence: 0.9, warnings: [],
        mediaBox: { x: 0, y: 0, width: 1, height: 0.688 },
        backgroundTreatment: { type: 'solid_panel', box: { x: 0, y: 0.688, width: 1, height: 0.312 }, color: '#332a28', opacity: 1, confidence: 0.77, source: 'pixel_measurement' },
      },
    }] as unknown as CarouselRenderInput['styleProfile']['referenceSequence']
    const metric = { position: 1, backgroundUrl: 'https://assets.example/slide-1-bg.png' }
    const exportWith = (extra: Record<string, unknown>) => buildEditableCarouselDocument({
      input: base,
      variant: { id: 'variant-3', method: 'ai_reference' as const, imageUrls: ['https://assets.example/composite.png'], renderMetadata: { layout_metrics: [{ ...metric, ...extra }] } },
    })
    const faded = exportWith({ textBackdropPainted: true })
    expect(faded.slides[0].elements.map((element) => element.name)).not.toContain('Text panel')
    expect(faded.slides[0].elements[0]).toMatchObject({ name: 'Clean background', box: { x: 0, y: 0, width: 1, height: 1 } })
    // Without the flag (older renders, or a style with a real panel) the panel stays, as before.
    expect(exportWith({}).slides[0].elements.find((element) => element.name === 'Text panel')).toMatchObject({ fill: '#332a28' })
  })

  it('ENG-2133: a template slide whose headline was matched to the painted slides asks for that size', () => {
    const base = input('', '')
    base.slides[0].resolvedImageUrl = undefined
    const exportWith = (extra: Record<string, unknown>) => buildEditableCarouselDocument({
      input: base,
      variant: { id: 'variant-4', method: 'ai_reference' as const, imageUrls: ['https://assets.example/composite.png'], renderMetadata: { layout_metrics: [{ position: 1, backgroundUrl: 'https://assets.example/slide-1-bg.png', ...extra }] } },
    })
    const headlineOf = (doc: ReturnType<typeof exportWith>) => doc.slides[0].elements.find((element) => element.name === 'Headline') as { requestedFontSizePx?: number } | undefined
    expect(headlineOf(exportWith({ headlineFontPx: 97 }))?.requestedFontSizePx).toBe(97)
    expect(headlineOf(exportWith({}))?.requestedFontSizePx).not.toBe(97)
  })

  it('ENG-2208: a template slide whose body was matched to the painted slides asks for that size', () => {
    const base = input('', '')
    base.slides[0].resolvedImageUrl = undefined
    base.slides[0].body = 'The appeal was dismissed on Monday.'
    const exportWith = (extra: Record<string, unknown>) => buildEditableCarouselDocument({
      input: base,
      variant: { id: 'variant-5', method: 'ai_reference' as const, imageUrls: ['https://assets.example/composite.png'], renderMetadata: { layout_metrics: [{ position: 1, backgroundUrl: 'https://assets.example/slide-1-bg.png', ...extra }] } },
    })
    const bodyOf = (doc: ReturnType<typeof exportWith>) => doc.slides[0].elements.find((element) => element.name === 'Body') as { requestedFontSizePx?: number } | undefined
    expect(bodyOf(exportWith({ bodyFontPx: 41 }))?.requestedFontSizePx).toBe(41)
    expect(bodyOf(exportWith({}))?.requestedFontSizePx).not.toBe(41)
  })

  it('ENG-2064: a template slide keeps the STYLE reference it was drawn from', () => {
    const base = input('', '')
    base.slides[0].resolvedImageUrl = undefined
    const layoutWithPanelAt = (y: number) => ({
      source: 'reconciled_component_analysis', confidence: 0.9, warnings: [],
      backgroundTreatment: { type: 'solid_panel', box: { x: 0, y, width: 1, height: 1 - y }, color: '#111111', opacity: 1, confidence: 0.9, source: 'pixel_measurement' },
    })
    base.styleProfile.referenceSequence = [
      { position: 1, archetypeId: 'cover', layout: layoutWithPanelAt(0.5) },
      { position: 2, archetypeId: 'cover', layout: layoutWithPanelAt(0.7) },
    ] as unknown as CarouselRenderInput['styleProfile']['referenceSequence']
    const panelY = (metric: Record<string, unknown>) => {
      const document = buildEditableCarouselDocument({
        input: base,
        variant: { id: 'variant-4', method: 'ai_reference' as const, imageUrls: ['https://assets.example/composite.png'], renderMetadata: { layout_metrics: [metric] } },
      })
      const panel = document.slides[0].elements.find((element) => element.name === 'Text panel')
      return panel?.box.y
    }
    const metric = { position: 1, backgroundUrl: 'https://assets.example/slide-1-bg.png' }
    expect(panelY({ ...metric, referencePosition: 2 })).toBeCloseTo(0.7, 3)
    expect(panelY(metric)).toBeCloseTo(0.5, 3)
  })

  it('builds a layered document from structured copy and clean brand assets', () => {
    const document = buildEditableCarouselDocument({ input: input(), variant })
    expect(document.classification).toBe('layered')
    expect(document.slides[0].elements.map((element) => element.name)).toEqual([
      'Content photo', 'Text panel', 'Headline', 'Workspace primary logo',
    ])
    const headline = document.slides[0].elements.find((element) => element.type === 'text')
    expect(headline?.type === 'text' && headline.spans).toEqual([])
    expect(document.slides[0].elements.some((element) => element.type === 'image' && element.src === variant.imageUrls[0])).toBe(false)
    expect(document.slides[0].elements.some((element) => element.type === 'image' && element.src === 'https://assets.example/photo.webp')).toBe(true)
    expect(document.slides[0].elements.find((element) => element.name === 'Text panel')).toMatchObject({
      box: { y: 0.62, height: 0.38 },
    })
  })

  it('does not invent a text panel when the selected reference explicitly has none', () => {
    const value = input('', '')
    value.styleProfile.referenceSequence = [{
      position: 1,
      archetypeId: 'cover',
      layout: {
        source: 'reconciled_component_analysis', confidence: 0.98, warnings: [],
        backgroundTreatment: { type: 'none', confidence: 0.9, source: 'pixel_measurement' },
      },
    }]
    const document = buildEditableCarouselDocument({ input: value, variant })
    expect(document.slides[0].elements.some((element) => element.name === 'Text panel')).toBe(false)
    expect(document.slides[0].elements[0]).toMatchObject({ name: 'Flattened AI artwork fallback' })
  })

  it('keeps the default panel when no analysed reference layout exists', () => {
    const document = buildEditableCarouselDocument({ input: input(), variant })
    expect(document.slides[0].elements.find((element) => element.name === 'Text panel')).toMatchObject({
      box: { y: 0.62, height: 0.38 },
    })
  })

  it('exports the resolved native font when the detected font is unavailable', () => {
    const value = input()
    value.theme.headingFont = 'Arial Black, Impact, Arial, sans-serif'
    value.theme.headingFontResolvedName = 'Saira SemiCondensed'
    value.theme.headingFontMatched = false
    const document = buildEditableCarouselDocument({ input: value, variant })
    expect(document.classification).toBe('layered')
    expect(document.warnings).toContain('heading_font_substitution')
    expect(document.slides[0].elements.find((element) => element.name === 'Headline')).toMatchObject({
      detectedFontFamily: 'Arial Black',
      fontFamily: 'Saira SemiCondensed',
      fontSelection: 'substituted',
      requestedFontSizePx: 64,
    })
  })

  it('reuses the selected AI variant typography instead of current brand setup', () => {
    const value = input()
    value.theme.headingFont = 'Bitcount Prop Single Cursive'
    const document = buildEditableCarouselDocument({
      input: value,
      variant: {
        ...variant,
        renderMetadata: {
          typography_mode: 'adapt_brand_to_reference',
          slides: [{
            typography_resolution: {
              mode: 'adapt_brand_to_reference', role: 'heading',
              detected: { familyCategory: 'condensed_sans', sizePx: 60, weight: 700, style: 'normal', lineHeight: 1.2, letterSpacingEm: 0 },
              selected: { family: 'Saira SemiCondensed', source: 'system_catalog', weight: 700, style: 'normal' },
              compatibility: 'exact', score: 100, enforcement: 'strong',
            },
          }],
        },
      },
    })
    expect(document.slides[0].elements.find((element) => element.name === 'Headline')).toMatchObject({
      detectedFontFamily: 'condensed_sans',
      fontFamily: 'Saira SemiCondensed',
      requestedFontSizePx: 60,
      fontWeight: 700,
      lineHeight: 1.2,
    })
  })

  it('colours a headline phrase only with explicit headline-local accent evidence', () => {
    const value = input()
    value.styleProfile.referenceSequence = [{
      position: 1,
      archetypeId: 'cover',
      layout: {
        source: 'reconciled_component_analysis', confidence: 1, warnings: [],
        headlineHighlightMode: 'accent_text',
      },
    }]
    const document = buildEditableCarouselDocument({ input: value, variant })
    const headline = document.slides[0].elements.find((element) => element.name === 'Headline')
    expect(headline?.type === 'text' && headline.spans.some((span) => span.color === '#c33436')).toBe(true)
  })

  it('reduces the selected font size when editable copy would exceed its box', () => {
    const value = input()
    value.slides[0].headline = 'A much longer editable headline that must remain inside a deliberately shallow text box'
    const document = buildEditableCarouselDocument({ input: value, variant })
    const headline = document.slides[0].elements.find((element) => element.name === 'Headline')
    expect(headline?.type === 'text' && headline.fontSizePx).toBeLessThan(64)
  })

  it('uses flattened Seedream artwork only as a partial fallback and does not duplicate its baked logo', () => {
    const document = buildEditableCarouselDocument({ input: input('', 'https://assets.example/logo.png'), variant })
    expect(document.classification).toBe('partial')
    expect(document.reasonCodes).toContain('clean_source_photo_missing')
    expect(document.slides[0].elements[0]).toMatchObject({ name: 'Flattened AI artwork fallback', locked: false })
    expect(document.slides[0].elements.some((element) => element.name === 'Workspace primary logo')).toBe(false)
  })

  it('a missing workspace logo downgrades to partial — reported, never blocking (2026-08-17)', () => {
    const document = buildEditableCarouselDocument({ input: input('https://assets.example/photo.webp', ''), variant })
    expect(document.classification).toBe('partial')
    expect(document.reasonCodes).toContain('workspace_logo_missing')
  })

  it('preserves body, eyebrow, attribution, and source copy as editable text', () => {
    const value = input()
    Object.assign(value.slides[0], {
      eyebrow: 'Leadership',
      body: 'The party will elect a new leader.',
      attribution: 'According to party officials',
      sourceLine: 'Source: The Straits Times',
    })
    const document = buildEditableCarouselDocument({ input: value, variant })
    expect(document.slides[0].elements.filter((element) => element.type === 'text').map((element) => element.name))
      .toEqual(['Headline', 'Eyebrow', 'Body', 'Attribution', 'Source footer'])
  })

  it('marks a slide unavailable when neither a clean photo nor flattened fallback exists', () => {
    const document = buildEditableCarouselDocument({
      input: input('', 'https://assets.example/logo.png'),
      variant: { ...variant, imageUrls: [] },
    })
    expect(document.classification).toBe('unavailable')
    expect(document.reasonCodes).toContain('slide_asset_missing')
  })
})

describe('safe-area parity with the renderer (ENG-416)', () => {
  const canvas = { width: 1080, height: 1350 }
  const inside = (box: { x: number; y: number; width: number; height: number }, bounds: typeof box) =>
    box.x >= bounds.x - 1e-6 &&
    box.y >= bounds.y - 1e-6 &&
    box.x + box.width <= bounds.x + bounds.width + 1e-6 &&
    box.y + box.height <= bounds.y + bounds.height + 1e-6

  const textElements = (renderInput: CarouselRenderInput) =>
    buildEditableCarouselDocument({
      input: renderInput,
      variant: { ...variant, method: 'stored_only' as never, renderMetadata: {} },
    }).slides[0].elements.filter((element) => element.type === 'text')

  it('keeps every editable text box inside the resolved safe area', () => {
    const renderInput = input()
    renderInput.slides[0] = {
      ...renderInput.slides[0],
      body: 'The transport minister leaves after two decades in the portfolio.',
      sourceLine: 'Source: Bernama',
      attribution: 'Reported by the newsroom desk',
      eyebrow: 'Politics',
    }
    const contract = resolveCarouselSafeAreaContract({
      profile: renderInput.styleProfile,
      slide: renderInput.slides[0],
      canvas,
      hasBrandMark: true,
    })

    const elements = textElements(renderInput)
    expect(elements.length).toBeGreaterThan(2)
    for (const element of elements) {
      expect(inside(element.box, contract.safeArea)).toBe(true)
    }
  })

  it('exports the same headline and body geometry the renderer resolved', () => {
    const renderInput = input()
    renderInput.slides[0] = { ...renderInput.slides[0], body: 'Two decades in the portfolio.' }
    const contract = resolveCarouselSafeAreaContract({
      profile: renderInput.styleProfile,
      slide: renderInput.slides[0],
      canvas,
      hasBrandMark: true,
    })

    const elements = textElements(renderInput)
    expect(elements.find((element) => element.name === 'Headline')?.box)
      .toEqual(contract.slots.headline.box)
    expect(elements.find((element) => element.name === 'Body')?.box)
      .toEqual(contract.slots.body.box)
  })

  it('places the source footer inside the safe area, not below it', () => {
    const renderInput = input()
    renderInput.slides[0] = { ...renderInput.slides[0], sourceLine: 'Source: Bernama' }

    const source = textElements(renderInput).find((element) => element.name === 'Source footer')
    expect(source).toBeDefined()
    expect(source!.box.y + source!.box.height).toBeLessThanOrEqual(0.95 + 1e-6)
  })
})

describe('buildEditableCarouselDocument — per-slide Seedream preparation (ENG-698)', () => {
  const seedreamManifest = {
    manifestVersion: 1 as const,
    revision: 1,
    canvas: { width: 1080, height: 1350, background: '#ffffff' },
    provenance: { fixture: 'seedream_layers_v1', sourceVariantId: 'variant-1', sourceMethod: 'ai_reference' },
    elements: [{
      id: 'slide-1-seedream-background', name: 'Background', type: 'image' as const,
      src: 'https://assets.example/base.jpg', box: { x: 0, y: 0, width: 1, height: 1 },
      zIndex: 0, locked: false, origin: 'detected' as const, warnings: [], fit: 'fill' as const,
      objectPosition: '50% 50%', alt: 'Background',
    }],
  }
  const metadata = {
    seedream_canva: {
      version: 1,
      slides: [{
        position: 1, status: 'ready', runToken: 'token', updatedAt: '2026-09-16T00:00:00.000Z',
        sourceImageUrl: variant.imageUrls[0], method: 'seedream', manifest: seedreamManifest,
      }],
    },
  }

  it('exports the ready Seedream manifest instead of the safe-area rebuild', () => {
    const document = buildEditableCarouselDocument({ input: input(), variant: { ...variant, renderMetadata: metadata } })
    expect(document.slides[0].provenance.fixture).toBe('seedream_layers_v1')
    expect(document.slides[0].elements.map((element) => element.id)).toEqual(['slide-1-seedream-background'])
    expect(document.classification).toBe('layered')
  })

  it('ignores a Seedream slide that is not ready yet', () => {
    const pending = {
      seedream_canva: { version: 1, slides: [{ ...metadata.seedream_canva.slides[0], status: 'layering' }] },
    }
    const document = buildEditableCarouselDocument({ input: input(), variant: { ...variant, renderMetadata: pending } })
    expect(document.slides[0].provenance.fixture).not.toBe('seedream_layers_v1')
  })

  it('exports only the requested slide positions', () => {
    const twoSlides = input()
    twoSlides.slides = [...twoSlides.slides, { ...twoSlides.slides[0], position: 2 }]
    const document = buildEditableCarouselDocument({
      input: twoSlides,
      variant: { ...variant, imageUrls: [...variant.imageUrls, variant.imageUrls[0]], renderMetadata: metadata },
      positions: [1],
    })
    expect(document.slides).toHaveLength(1)
    expect(document.slides[0].provenance.fixture).toBe('seedream_layers_v1')
  })

  // ENG-847 — the template renderer moved the logo off the cover headline; the Canva layer follows.
  it('puts the logo layer where the template renderer stamped it, hugging the same corner', () => {
    const logoOf = (renderMetadata?: Record<string, unknown>) => buildEditableCarouselDocument({
      input: input(),
      variant: { id: 'variant-2', method: 'html_css' as const, imageUrls: ['https://assets.example/slide.png'], renderMetadata },
    }).slides[0].elements.find((element) => element.name === 'Workspace primary logo')
    const moved = logoOf({
      layout_metrics: [{
        position: 1,
        logoStamp: { box: { x: 0.82, y: 0.84, width: 0.14, height: 0.12 }, alignX: 'right', alignY: 'bottom', movedOffText: true },
      }],
    })
    expect(moved?.box).toEqual({ x: 0.82, y: 0.84, width: 0.14, height: 0.12 })
    expect(moved && 'objectPosition' in moved ? moved.objectPosition : null).toBe('100% 100%')
    // A variant rendered before the box was recorded keeps today's placement.
    expect(logoOf({ layout_metrics: [{ position: 1 }] })?.box).toEqual({ x: 0.82, y: 0.04, width: 0.14, height: 0.12 })
  })
})

describe('ENG-979 review, round 2 — a stored layer of a logo attached in chat', () => {
  const chat = 'https://project.supabase.co/storage/v1/object/sign/agent-chat-attachments/ws-1/logo.png?token=old'
  const manifest = {
    manifestVersion: 1 as const, revision: 1,
    canvas: { width: 1080, height: 1350, background: '#000000' },
    provenance: { fixture: 'post_render_reconstruction_v1', sourceVariantId: 'variant-1', sourceMethod: 'ai_reference' },
    elements: [
      { id: 'slide-1-clean-background', name: 'bg', type: 'image' as const, src: 'https://assets.example/clean.png', box: { x: 0, y: 0, width: 1, height: 1 }, zIndex: 0, locked: false, origin: 'detected' as const, warnings: [], fit: 'fill' as const, objectPosition: '50% 50%', alt: 'bg' },
      { id: 'slide-1-logo', name: 'Workspace primary logo', type: 'image' as const, src: chat, box: { x: 0.8, y: 0.04, width: 0.14, height: 0.12 }, zIndex: 40, locked: false, origin: 'inferred' as const, warnings: [], fit: 'contain' as const, objectPosition: '50% 50%', alt: 'logo' },
    ],
  }

  it('takes this export\'s freshly signed copy, or is left out once the upload is gone; any other layer is untouched', () => {
    const fresh = 'https://project.supabase.co/storage/v1/object/sign/agent-chat-attachments/ws-1/logo.png?token=new'
    expect((withCurrentChatLogo(manifest, { brandMarkUrl: fresh, operatorLogo: true }).elements[1] as { src: string }).src).toBe(fresh)
    expect(withCurrentChatLogo(manifest, { brandMarkUrl: 'https://kit/brand.png' }).elements.map((element) => element.id))
      .toEqual(['slide-1-clean-background'])
    const brandKit = { ...manifest, elements: [manifest.elements[0], { ...manifest.elements[1], src: 'a47-brand-asset:ws-1%2Fkit%2Flogo.png' }] }
    expect(withCurrentChatLogo(brandKit, {})).toBe(brandKit)
  })
})
