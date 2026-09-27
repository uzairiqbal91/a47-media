import { describe, expect, it } from 'vitest'
import {
  buildCarouselAiGuidanceContract,
  buildCarouselAiRawReferencePrompt,
  buildCarouselAiReferencePrompt,
  CAROUSEL_AI_RAW_REFERENCE_PROMPT_VERSION,
  CAROUSEL_AI_REFERENCE_PROMPT_VERSION,
  NO_ILLUSTRATIONS_TEXT_ONLY_RULE,
} from '@/lib/content/carousel-ai-reference-prompt'
import type { CarouselReferenceManifest } from '@/lib/content/carousel-reference-manifest'
import { GPT_IMAGE_PROVIDER_ASPECT } from '@/lib/content/carousel-safe-areas'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'

describe('AI-reference carousel prompt', () => {
  it('builds a raw prompt that separates style facts from article content without scan geometry', () => {
    const prompt = buildCarouselAiRawReferencePrompt({
      input: {
        runId: 'run-raw',
        contentOutputId: 'output-raw',
        width: 1080,
        height: 1350,
        slides: [{ position: 1 }, { position: 2 }, { position: 3 }],
        theme: {
          brandName: 'Daman Markets',
          background: '#0a2768',
          foreground: '#ffffff',
          accent: '#e6bd32',
          headingFont: 'sans',
          bodyFont: 'sans',
        },
      } as never,
      slide: {
        position: 1,
        kind: 'cover',
        headline: 'A new verified headline',
        body: 'The current article summary.',
        asset: { assetType: 'real_photo', reasonCode: 'matched' },
      } as never,
      manifest: {
        version: 1,
        slidePosition: 1,
        entries: [
          { role: 'style', url: 'https://storage.example/style.png' },
          { role: 'content', url: 'https://news.example/photo.jpg' },
          { role: 'logo', url: 'https://storage.example/logo.png' },
        ],
      },
    })

    expect(prompt).toContain('Reference 1: STYLE')
    expect(prompt).toContain('Reference 2: CONTENT')
    expect(prompt).toContain('Reference 3: LOGO')
    expect(prompt).toContain('CONTENT always wins over people or scenes visible in STYLE')
    expect(prompt).toContain('Treat every word and person visible in STYLE as disposable template material')
    expect(prompt).toContain('Headline: A new verified headline')
    expect(prompt).not.toContain('STRUCTURED GUIDANCE')
    expect(prompt).not.toContain('normalized from 0 to 1')
    expect(prompt).not.toContain('NO CONTENT REFERENCE IS AVAILABLE')
    expect(CAROUSEL_AI_RAW_REFERENCE_PROMPT_VERSION).toBe('carousel-ai-raw-reference-v3')
  })

  it('forbids invented people, products, and logos when no content reference exists', () => {
    const prompt = buildCarouselAiRawReferencePrompt({
      input: {
        runId: 'run-no-content',
        contentOutputId: 'output-no-content',
        width: 1080,
        height: 1350,
        slides: [{ position: 1 }],
        theme: {
          brandName: 'Daman Markets',
          background: '#0a2768',
          foreground: '#ffffff',
          accent: '#e6bd32',
          headingFont: 'sans',
          bodyFont: 'sans',
        },
      } as never,
      slide: {
        position: 1,
        kind: 'content',
        headline: 'A verified market update',
        body: 'The current article summary.',
      } as never,
      manifest: {
        version: 1,
        slidePosition: 1,
        entries: [{ role: 'style', url: 'https://storage.example/style.png' }],
      },
    })

    expect(prompt).toContain('NO CONTENT REFERENCE IS AVAILABLE')
    expect(prompt).toContain('do not generate any identifiable person, face, product, product design, or logo')
    expect(prompt).toContain('Do not infer a spokesperson, executive, device, or branded object')
    expect(prompt).toContain('Use only abstract, typographic, data-led, architectural, landscape, or non-identifying environmental imagery')
    // An ordinary no-content slide keeps the ordinary wording: the figure ban is for named-person slides.
    expect(prompt).not.toContain('NAMED-PERSON SLIDE')
  })

  describe('ENG-720 — a named-person slide with no verified photograph bans figures on the whole slide', () => {
    // The content step was told not to draw a figure; the whole-slide painter must not add the same
    // silhouette one stage later from the STYLE pictures of politicians. Keyed on the CONDITION —
    // the slide's subject requirement — not on one outcome of it.
    const input = {
      runId: 'run-named', contentOutputId: 'output-named', width: 1080, height: 1350,
      slides: [{ position: 1 }],
      theme: { brandName: 'Berita KS', background: '#000000', foreground: '#ffffff', accent: '#f97316', headingFont: 'sans', bodyFont: 'sans' },
    } as never
    const slideWith = (asset: Record<string, unknown>) => ({
      position: 1, kind: 'content', headline: 'Mahkamah Rayuan tangguh rakaman keterangan', body: 'Ditangguhkan ke tarikh baharu.', asset,
    }) as never
    const styleOnly = { version: 1, slidePosition: 1, entries: [{ role: 'style', url: 'https://storage.example/style.png' }] }
    const withContent = { version: 1, slidePosition: 1, entries: [{ role: 'style', url: 'https://storage.example/style.png' }, { role: 'content', url: 'https://storage.example/content.png' }] }

    it('when the generated picture was refused for a figure (no CONTENT arrives)', () => {
      const prompt = buildCarouselAiRawReferencePrompt({ input, manifest: styleOnly, slide: slideWith({ assetType: 'typographic_fallback', reasonCode: 'exact_person_photo_unavailable', reasonCodes: ['generated_figure_refused'] }) })
      expect(prompt).toContain('NO CONTENT REFERENCE IS AVAILABLE')
      expect(prompt).toContain('NAMED-PERSON SLIDE, NO VERIFIED PHOTOGRAPH: do not draw any human figure at all')
      expect(prompt).toContain('A faceless figure is still a figure')
    })

    it('when generation failed on a named-person slide (the kind says so, no outcome code does)', () => {
      const prompt = buildCarouselAiRawReferencePrompt({ input, manifest: styleOnly, slide: slideWith({ assetType: 'typographic_fallback', reasonCode: 'ai_generation_failed', subjectKind: 'named_person' }) })
      expect(prompt).toContain('NAMED-PERSON SLIDE, NO VERIFIED PHOTOGRAPH')
    })

    it('when the generated picture passed as clear — the painter must not add a figure from STYLE', () => {
      const prompt = buildCarouselAiRawReferencePrompt({ input, manifest: withContent, slide: slideWith({ assetType: 'ai_fallback', reasonCode: 'vision_matcher_unavailable', subjectKind: 'named_person', figureCheck: { status: 'clear', confidence: 0.8 } }) })
      expect(prompt).not.toContain('NO CONTENT REFERENCE IS AVAILABLE')
      expect(prompt).toContain('NAMED-PERSON SLIDE, NO VERIFIED PHOTOGRAPH')
    })

    it('never on a real photograph of the person', () => {
      const prompt = buildCarouselAiRawReferencePrompt({ input, manifest: withContent, slide: slideWith({ assetType: 'real_photo', reasonCode: 'verified_source_relevant_image', subjectGate: { kind: 'named_person', passed: true, reasonCodes: [] } }) })
      expect(prompt).not.toContain('NAMED-PERSON SLIDE')
    })

    it('ENG-723: on a generic slide whose PIECE names a person (figureBan: piece), raw and structured', () => {
      const raw = buildCarouselAiRawReferencePrompt({ input, manifest: styleOnly, slide: slideWith({ assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match', subjectKind: 'generic', figureBan: 'piece', figureCheck: { status: 'clear', confidence: 0.8 } }) })
      expect(raw).toContain('NAMED-PERSON SLIDE, NO VERIFIED PHOTOGRAPH')
      const structured = buildCarouselAiReferencePrompt({ input, manifest: styleOnly, slide: slideWith({ assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match', subjectKind: 'generic', figureBan: 'piece' }) })
      expect(structured).toContain('NAMED-PERSON SLIDE, NO VERIFIED PHOTOGRAPH')
      const plain = buildCarouselAiRawReferencePrompt({ input, manifest: styleOnly, slide: slideWith({ assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match', subjectKind: 'generic' }) })
      expect(plain).not.toContain('NAMED-PERSON SLIDE')
    })

    it('in structured mode too', () => {
      const prompt = buildCarouselAiReferencePrompt({ input, manifest: styleOnly, slide: slideWith({ assetType: 'typographic_fallback', reasonCode: 'exact_person_photo_unavailable', subjectKind: 'named_person' }) })
      expect(prompt).toContain('NAMED-PERSON SLIDE, NO VERIFIED PHOTOGRAPH')
    })

    // ENG-856 — a real-photos deck re-rendered on the painted path (the panel's "Render all" sends
    // ai_reference). A slide text-only by "no illustrations" must not be handed the no-content rule,
    // which asks the painter for "landscape or environmental imagery" — an AI picture by another name.
    it('ENG-856: a text-only-by-request slide is told to paint no picture at all, raw and structured', () => {
      const textOnly = slideWith({ assetType: 'typographic_fallback', reasonCode: 'no_semantic_image_match', reasonCodes: ['no_real_photo_text_only'] })
      const manifest = styleOnly as unknown as CarouselReferenceManifest
      const raw = buildCarouselAiRawReferencePrompt({ input, manifest, slide: textOnly })
      expect(raw).toContain(NO_ILLUSTRATIONS_TEXT_ONLY_RULE)
      expect(raw).not.toContain('NO CONTENT REFERENCE IS AVAILABLE')
      expect(raw).not.toContain('environmental imagery')
      expect(raw).toContain('This is a TEXT-ONLY slide')
      const structured = buildCarouselAiReferencePrompt({ input, manifest, slide: textOnly })
      expect(structured).toContain(NO_ILLUSTRATIONS_TEXT_ONLY_RULE)
      // Any other no-content slide reads exactly as before.
      const ordinary = buildCarouselAiRawReferencePrompt({ input, manifest, slide: slideWith({ assetType: 'typographic_fallback', reasonCode: 'no_semantic_image_match' }) })
      expect(ordinary).toContain('NO CONTENT REFERENCE IS AVAILABLE')
      expect(ordinary).not.toContain('TEXT-ONLY SLIDE')
    })
  })

  it('uses the shared fitted copy and forbids absent fields from being invented', () => {
    const prompt = buildCarouselAiReferencePrompt({
      input: {
        runId: 'run-1',
        contentOutputId: 'output-1',
        width: 1080,
        height: 1350,
        slides: [],
        theme: {
          brandName: 'A47 News',
          background: '#000000',
          foreground: '#ffffff',
          accent: '#ff5500',
          headingFont: 'heavy_sans',
          headingFontResolvedName: 'Bebas Neue',
          bodyFont: 'Montserrat',
        },
      } as never,
      slide: {
        position: 1,
        kind: 'cover',
        headline: 'Exact headline',
        body: '',
        eyebrow: 'News briefing',
        dateLabel: '',
        highlightPhrase: '',
        attribution: '',
        sourceLine: '',
        asset: { assetType: 'real_photo', reasonCode: 'matched' },
      } as never,
      manifest: {
        version: 1,
        slidePosition: 1,
        entries: [
          { role: 'layout', url: 'https://storage.example/layout.png' },
          { role: 'content', url: 'https://news.example/photo.jpg' },
        ],
      },
    })

    expect(prompt).toContain('Reference 1: layout')
    expect(prompt).toContain('Reference 2: content')
    expect(prompt).toContain('Headline: Exact headline')
    expect(prompt).toContain('Eyebrow: News briefing')
    expect(prompt).not.toContain('Body:')
    expect(prompt).not.toContain('Date badge:')
    expect(prompt).toContain('do not add captions, labels, footers, dates, swipe prompts, or decorative words')
    expect(prompt).toContain('REFERENCE-LED AUTHORITY POLICY')
    expect(prompt).toContain('The selected LAYOUT reference image is the primary visual source of truth.')
    expect(prompt).toContain('BRAND ISOLATION — HARD CONSTRAINT')
    expect(prompt).toContain('A logo visible inside a LAYOUT or STYLE reference defines placement only')
    expect(prompt).toContain('If no LOGO reference exists, leave the logo slot empty')
    expect(prompt).toContain('CONTENT IMAGE FIDELITY — HARD CONSTRAINT')
    expect(prompt).toContain('Do not mirror the person, change which hand is raised')
    expect(prompt).toContain('CONTENT always wins')
    expect(CAROUSEL_AI_REFERENCE_PROMPT_VERSION).toBe('carousel-ai-reference-v8')
  })

  it('makes user locks hard while keeping high-confidence reference geometry strong', () => {
    const cover = DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.find(
      (candidate) => candidate.role === 'cover',
    )!
    const input = {
      runId: 'run-2',
      contentOutputId: 'output-2',
      width: 1080,
      height: 1350,
      slides: [{ position: 1 }],
      theme: {
        brandName: 'A47 News',
        background: '#000000',
        foreground: '#ffffff',
        accent: '#ff5500',
        colorProvenance: { background: 'manual', text: 'selected_style', accent: 'detected' },
        headingFont: 'heavy_sans',
        headingFontResolvedName: 'Client Display',
        headingFontWeight: 800,
        bodyFont: 'Montserrat',
        fontProvenance: {
          heading: {
            family: 'Client Display',
            file: 'private/client-display.ttf',
            weight: 800,
            style: 'normal',
            source: 'workspace_upload',
            selectionSource: 'manual',
            confidence: 1,
            exact: true,
          },
        },
      },
      styleProfile: {
        ...DEFAULT_CAROUSEL_STYLE_PROFILE,
        referenceSequence: [{
          position: 1,
          archetypeId: cover.id,
          layout: {
            mediaBox: { x: 0, y: 0, width: 1, height: 0.64 },
            headlineSlot: {
              ...cover.slots.headline,
              box: { x: 0.08, y: 0.72, width: 0.84, height: 0.17 },
              align: 'center',
              targetLines: 3,
              maxLines: 4,
            },
            bodySlot: { ...cover.slots.body, presence: 'forbidden' },
            source: 'reconciled_component_analysis',
            confidence: 0.91,
            warnings: [],
            overlayTreatments: [],
            logoSlot: {
              box: { x: 0.84, y: 0.035, width: 0.11, height: 0.1 },
              confidence: 0.93,
            },
            semanticElements: [{
              componentId: 'speaker_name',
              role: 'headline',
              box: { x: 0.08, y: 0.72, width: 0.84, height: 0.17 },
              kind: 'person_name',
              intent: 'identify',
              entityType: 'person',
              observedText: 'Reference Person',
              canonicalValue: 'Reference Person',
              relations: [],
              confidence: 0.91,
            }],
          },
        }],
      },
    }
    const slide = {
      position: 1,
      kind: 'cover',
      headline: 'Exact headline',
      body: '',
      asset: { assetType: 'real_photo', reasonCode: 'matched' },
    } as never

    const guidance = buildCarouselAiGuidanceContract({ input: input as never, slide })

    expect(guidance.policy).toBe('reference_led')
    expect(guidance.copy.enforcement).toBe('hard')
    expect(guidance.layout.source).toBe('reference_layout')
    expect(guidance.layout.media?.enforcement).toBe('strong')
    expect(guidance.layout.headline.value.box).toEqual({
      x: 0.08, y: 0.72, width: 0.84, height: 0.17,
    })
    expect(guidance.layout.headline.value.align).toBe('center')
    expect(guidance.layout.body.value.presence).toBe('forbidden')
    expect(guidance.layout.logo).toMatchObject({
      value: { box: { x: 0.84, y: 0.035, width: 0.11, height: 0.1 } },
      source: 'reference_layout.logo_slot',
      enforcement: 'strong',
    })
    expect(guidance.layout.semanticElements?.value).toEqual([expect.objectContaining({
      componentId: 'speaker_name',
      kind: 'person_name',
      entityType: 'person',
    })])
    expect(JSON.stringify(guidance)).not.toContain('Reference Person')
    expect(guidance.fonts.heading.enforcement).toBe('hard')
    expect(guidance.fonts.heading.value).toMatchObject({
      family: 'Client Display', weight: 800, exact: true,
    })
    expect(JSON.stringify(guidance)).not.toContain('client-display.ttf')
    expect(guidance.colors.background.enforcement).toBe('hard')
    expect(guidance.colors.foreground.enforcement).toBe('strong')
    expect(guidance.colors.accent.enforcement).toBe('soft')
  })

  it('downgrades uncertain detections and generic archetypes instead of locking them', () => {
    const cover = DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.find(
      (candidate) => candidate.role === 'cover',
    )!
    const baseInput = {
      runId: 'run-3',
      contentOutputId: 'output-3',
      width: 1080,
      height: 1350,
      slides: [{ position: 1 }],
      theme: {
        brandName: 'A47 News',
        background: '#000000',
        foreground: '#ffffff',
        accent: '#ff5500',
        headingFont: 'heavy_sans',
        bodyFont: 'Montserrat',
      },
      styleProfile: {
        ...DEFAULT_CAROUSEL_STYLE_PROFILE,
        referenceSequence: [{
          position: 1,
          archetypeId: cover.id,
          layout: {
            headlineSlot: cover.slots.headline,
            bodySlot: cover.slots.body,
            source: 'reconciled_component_analysis',
            confidence: 0.67,
            warnings: [],
            overlayTreatments: [],
          },
        }],
      },
    }
    const slide = {
      position: 1,
      kind: 'cover',
      headline: 'Exact headline',
      asset: { assetType: 'real_photo', reasonCode: 'matched' },
    } as never

    const detected = buildCarouselAiGuidanceContract({ input: baseInput as never, slide })
    expect(detected.layout.headline.enforcement).toBe('soft')

    const fallback = buildCarouselAiGuidanceContract({
      input: {
        ...baseInput,
        styleProfile: { ...DEFAULT_CAROUSEL_STYLE_PROFILE, referenceSequence: [] },
      } as never,
      slide,
    })
    expect(fallback.layout.source).toBe('archetype_fallback')
    expect(fallback.layout.headline.enforcement).toBe('visual_only')
    expect(fallback.layout.body.enforcement).toBe('visual_only')
  })

  it('does not promote an archetype slot just because another component was detected confidently', () => {
    const cover = DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.find(
      (candidate) => candidate.role === 'cover',
    )!
    const guidance = buildCarouselAiGuidanceContract({
      input: {
        runId: 'run-4',
        contentOutputId: 'output-4',
        width: 1080,
        height: 1350,
        slides: [{ position: 1 }],
        theme: {
          brandName: 'A47 News',
          background: '#000000',
          foreground: '#ffffff',
          accent: '#ff5500',
          headingFont: 'heavy_sans',
          bodyFont: 'Montserrat',
        },
        styleProfile: {
          ...DEFAULT_CAROUSEL_STYLE_PROFILE,
          referenceSequence: [{
            position: 1,
            archetypeId: cover.id,
            layout: {
              mediaBox: { x: 0, y: 0, width: 1, height: 0.64 },
              source: 'reconciled_component_analysis',
              confidence: 0.94,
              warnings: [],
              overlayTreatments: [],
            },
          }],
        },
      } as never,
      slide: {
        position: 1,
        kind: 'cover',
        headline: 'Exact headline',
        asset: { assetType: 'real_photo', reasonCode: 'matched' },
      } as never,
    })

    expect(guidance.layout.media?.enforcement).toBe('strong')
    expect(guidance.layout.headline.source).toBe('archetype_fallback.headline')
    expect(guidance.layout.headline.enforcement).toBe('visual_only')
    expect(guidance.layout.body.enforcement).toBe('visual_only')
  })

  it('uses one resolved upright font authority and suppresses unsupported highlight copy', () => {
    const cover = DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.find((candidate) => candidate.role === 'cover')!
    const input = {
      runId: 'run-5', contentOutputId: 'output-5', width: 1080, height: 1350,
      slides: [{ position: 1 }],
      theme: { brandName: 'A47', background: '#000000', foreground: '#ffffff', accent: '#cc3333', headingFont: 'Bitcount Prop Single Cursive', bodyFont: 'Montserrat' },
      styleProfile: {
        ...DEFAULT_CAROUSEL_STYLE_PROFILE,
        referenceSequence: [{ position: 1, archetypeId: cover.id, layout: {
          headlineSlot: { ...cover.slots.headline, typography: { family: 'condensed_sans', sizePx: 60, weight: 700, lineHeight: 1.2, letterSpacingEm: 0 } },
          headlineHighlightMode: 'none', source: 'reconciled_component_analysis', confidence: 1, warnings: [], overlayTreatments: [],
        } }],
      },
    } as never
    const slide = { position: 1, kind: 'cover', headline: 'He lost by 688 votes', highlightPhrase: '688 votes', asset: { assetType: 'real_photo', reasonCode: 'matched' } } as never
    const typographyResolution = {
      mode: 'adapt_brand_to_reference', role: 'heading',
      detected: { familyCategory: 'condensed_sans', sizePx: 60, weight: 700, style: 'normal', lineHeight: 1.2, letterSpacingEm: 0 },
      selected: { family: 'Saira SemiCondensed', source: 'system_catalog', weight: 700, style: 'normal' },
      compatibility: 'exact', score: 100, enforcement: 'strong',
    } as const
    const guidance = buildCarouselAiGuidanceContract({ input, slide, typographyResolution })
    const prompt = buildCarouselAiReferencePrompt({ input, slide, manifest: { version: 1, slidePosition: 1, entries: [] }, guidance })

    expect(guidance.fonts.heading.value).toMatchObject({ family: 'Saira SemiCondensed', style: 'normal', sizePx: 60, weight: 700 })
    expect(guidance.copy.fields).not.toHaveProperty('highlightedPhrase')
    expect(prompt).toContain('fonts.heading is the only font-family authority')
    expect(prompt).toContain('do not invent italic styling')
  })
})

const baseInput = () => ({
  runId: 'run-safe',
  contentOutputId: 'output-safe',
  width: 1080,
  height: 1350,
  styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE,
  slides: [{ position: 1 }, { position: 2 }, { position: 3 }],
  theme: {
    brandName: 'Daman Markets',
    background: '#0a2768',
    foreground: '#ffffff',
    accent: '#e6bd32',
    headingFont: 'sans',
    bodyFont: 'sans',
    brandMarkUrl: 'https://storage.example/logo.png',
  },
}) as never

const baseSlide = () => ({
  position: 3,
  kind: 'receipt',
  styleArchetypeRole: 'text_editorial',
  headline: 'Bahrain pays the hosting fee',
  body: 'Malaysia funds track preparation and resurfacing.',
  asset: { assetType: 'real_photo', reasonCode: 'matched' },
}) as never

describe('a blank end card reaches the picture model blank (ENG-685 / ENG-686)', () => {
  // Saqib 2026-09-16, variant e649f230: the stored slide 5 was `{ headline: '', body: '' }` under
  // a `closing-minimal-brand` layout that forbids both. The loader used to hand this path
  // `headline: 'Update 5'` and the raw prompt listed it as visible copy — so gpt-image-2 painted
  // "UPDATE 5" on a logo-only card. Both prompt shapes must list nothing for a blank field.
  const blankEndCard = () => ({
    position: 5,
    kind: 'close',
    styleArchetypeRole: 'close_cta',
    headline: '',
    body: '',
    eyebrow: undefined,
    highlightPhrase: undefined,
    dateLabel: undefined,
    attribution: undefined,
    sourceLine: undefined,
    asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' },
  }) as never
  const logoOnlyManifest: CarouselReferenceManifest = {
    version: 1,
    slidePosition: 5,
    entries: [{ role: 'style', url: 'https://storage.example/closer.png' }, { role: 'logo', url: 'https://storage.example/logo.png' }],
  }

  it('the raw whole-slide prompt lists no headline and no eyebrow', () => {
    const prompt = buildCarouselAiRawReferencePrompt({ input: baseInput(), slide: blankEndCard(), manifest: logoOnlyManifest })
    expect(prompt).not.toContain('Headline:')
    expect(prompt).not.toContain('Eyebrow:')
    expect(prompt).not.toContain('Update 5')
  })

  it('the structured prompt lists no headline and no eyebrow', () => {
    const prompt = buildCarouselAiReferencePrompt({ input: baseInput(), slide: blankEndCard(), manifest: logoOnlyManifest })
    expect(prompt).not.toContain('Headline:')
    expect(prompt).not.toContain('Eyebrow:')
    expect(prompt).not.toContain('Update 5')
  })
})

describe('the safe area is stated for the canvas the provider really paints (ENG-711)', () => {
  // GPT Image paints 3:4; the renderer centre-crops it to 4:5, 45 rows off the top and the bottom.
  // The prompt used to promise a 1080x1350 canvas with 54 px margins that the model never had —
  // measured 2026-09-10 → 16: 35% of slides with text inside the bottom margin, 15% cut through.
  const providerCanvas = { aspect: GPT_IMAGE_PROVIDER_ASPECT }
  const noRefs: CarouselReferenceManifest = { version: 1, slidePosition: 1, entries: [] }

  it('the raw prompt names the 3:4 canvas, the trim, and margins that survive the crop', () => {
    const prompt = buildCarouselAiRawReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest: noRefs, providerCanvas })
    expect(prompt).toContain('3:4 portrait, 1080 x 1440 pixels')
    expect(prompt).toContain('the top 45px and the bottom 45px of your canvas are trimmed after you paint')
    expect(prompt).toContain('will be TRIMMED after you paint; the margins below already include those rows')
    // 1/32 + 0.05 × 15/16 = 0.078125 of 1440 = 112.5 → ceil 113; the sides stay 54.
    expect(prompt).toContain('at least 113px from the top, 54px from the right, 113px from the bottom and 54px from the left edge')
    expect(prompt).not.toContain('1080 x 1350 pixels (4:5 portrait)')
  })

  it('the structured prompt says the same thing and keeps STRUCTURED GUIDANCE on the delivered canvas', () => {
    const prompt = buildCarouselAiReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest: noRefs, providerCanvas })
    expect(prompt).toContain('Your canvas is 1080 x 1440 pixels (3:4). The top 45px and the bottom 45px are TRIMMED after you paint')
    expect(prompt).toContain('STRUCTURED GUIDANCE below is stated on that delivered canvas')
    expect(prompt).toContain('113px top, 54px right, 113px bottom and 54px left on YOUR canvas, the trimmed rows included')
    expect(prompt).toContain('in normalized coordinates of the delivered canvas')
  })

  it('without a provider canvas both prompts are exactly what they were', () => {
    const raw = buildCarouselAiRawReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest: noRefs })
    expect(raw).toContain('at 1080 x 1350 pixels (4:5 portrait).')
    expect(raw).not.toContain('TRIMMED')
    const structured = buildCarouselAiReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest: noRefs })
    expect(structured).toContain('- The canvas is 1080 x 1350 pixels.')
    expect(structured).not.toContain('TRIMMED')
  })

  it('a provider that paints 4:5 exactly gets the unchanged wording too', () => {
    const raw = buildCarouselAiRawReferencePrompt({
      input: baseInput(), slide: baseSlide(), manifest: noRefs, providerCanvas: { aspect: { width: 4, height: 5 } },
    })
    expect(raw).toContain('at 1080 x 1350 pixels (4:5 portrait).')
    expect(raw).not.toContain('TRIMMED')
  })
})

describe('text safe area in the generation prompt (ENG-416)', () => {
  it('states the safe area in pixels as a hard constraint on the structured prompt', () => {
    const prompt = buildCarouselAiReferencePrompt({
      input: baseInput(),
      slide: baseSlide(),
      manifest: { version: 1, slidePosition: 1, entries: [] },
    })

    expect(prompt).toContain('TEXT SAFE AREA — HARD CONSTRAINT')
    expect(prompt).toContain('The canvas is 1080 x 1350 pixels.')
    expect(prompt).toContain('54px right')
    expect(prompt).toContain('68px bottom')
    expect(prompt).toContain('The TEXT SAFE AREA above outranks every layout, style and detection cue.')
    expect(prompt).toContain('Decorative rules, pills, underlines, gradients and the brand mark may extend past the text safe area. Text may not.')
  })

  it('states the same margins on the raw whole-slide prompt', () => {
    const prompt = buildCarouselAiRawReferencePrompt({
      input: baseInput(),
      slide: baseSlide(),
      manifest: { version: 1, slidePosition: 1, entries: [] },
    })

    expect(prompt).toContain('TEXT SAFE AREA — HARD CONSTRAINT')
    expect(prompt).toContain('54px from the left edge')
    expect(prompt).toContain('The TEXT SAFE AREA outranks STYLE.')
  })

  it('carries the safe area and the protected regions in the structured guidance', () => {
    const guidance = buildCarouselAiGuidanceContract({
      input: baseInput(),
      slide: baseSlide(),
    })

    expect(guidance.safeArea.enforcement).toBe('hard')
    expect(guidance.safeArea.canvasPx).toEqual({ width: 1080, height: 1350 })
    expect(guidance.safeArea.marginsPx.left).toBe(54)
    expect(guidance.layout.headline.value.maxCharacters).toBeGreaterThan(0)
    expect(Array.isArray(guidance.layout.protectedRegions)).toBe(true)
  })
})

describe("an attachment strips the brand palette's AUTHORITY, not just its images", () => {
  /**
   * The last channel. Even with the brand's reference images gone and its style profile
   * neutralised, the guidance contract still handed the model three hexes at full strength — and a
   * prescribed colour outranks any instruction to follow a picture. On staging 2026-08-30 that is
   * what kept repainting the operator's bright reference in the house palette.
   *
   * The shape is unchanged so the contract holds; what drops is authority — sourced to the
   * attachment, zero confidence, `visual_only`, the same level the layout reference already uses
   * for "look at this, do not obey it as a spec".
   */
  const baseInput = {
    runId: 'run-ref-led',
    contentOutputId: 'output-ref-led',
    width: 1080,
    height: 1350,
    slides: [{ position: 1 }],
    styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE,
    theme: {
      background: '#586435',
      surface: '#586435',
      foreground: '#ffffff',
      muted: '#888888',
      accent: '#00b889',
      headingFont: 'Inter',
      bodyFont: 'Inter',
      brandName: 'Example',
    },
  }
  const slide = {
    position: 1,
    kind: 'cover',
    headline: 'Headline',
    body: '',
    asset: { assetType: 'real_photo', reasonCode: 'matched' },
  } as never

  it('a reference-led render marks every colour visual_only and sources it to the attachment', () => {
    const guidance = buildCarouselAiGuidanceContract({
      input: { ...baseInput, referenceLed: true } as never,
      slide,
    })
    for (const role of ['background', 'foreground', 'accent'] as const) {
      expect(guidance.colors[role].enforcement).toBe('visual_only')
      expect(guidance.colors[role].source).toBe('attached_style_reference')
      expect(guidance.colors[role].confidence).toBe(0)
    }
  })

  it('without an attachment a SELECTED-STYLE palette keeps its full authority', () => {
    // The control carries `colorProvenance`, so it exercises a colour that genuinely has authority.
    // A theme with no provenance is already `visual_only` on both branches, and asserting against
    // that would have passed no matter what this change did.
    const guidance = buildCarouselAiGuidanceContract({
      input: {
        ...baseInput,
        theme: { ...baseInput.theme, colorProvenance: { background: 'selected_style' } },
      } as never,
      slide,
    })
    expect(guidance.colors.background.source).toBe('selected_style')
    expect(guidance.colors.background.enforcement).toBe('strong')
    expect(guidance.colors.background.value).toBe('#586435')
  })

  it('and the SAME selected-style palette loses that authority once a reference is attached', () => {
    const guidance = buildCarouselAiGuidanceContract({
      input: {
        ...baseInput,
        referenceLed: true,
        theme: { ...baseInput.theme, colorProvenance: { background: 'selected_style' } },
      } as never,
      slide,
    })
    expect(guidance.colors.background.enforcement).toBe('visual_only')
    expect(guidance.colors.background.source).toBe('attached_style_reference')
  })
})

describe('ENG-803 — a stamped logo is not painted: the painter leaves its corner clear', () => {
  const input = (logoPlacement: unknown) => ({
    runId: 'run-803', contentOutputId: 'output-803', width: 1080, height: 1350,
    slides: [{ position: 1 }],
    theme: {
      brandName: 'A47', background: '#000000', foreground: '#ffffff', accent: '#ff5500',
      headingFont: 'sans', bodyFont: 'sans', brandMarkUrl: 'https://cdn.example/logo.png', logoPlacement,
    },
  }) as never
  const slide = {
    position: 1, kind: 'cover', headline: 'A headline', body: 'A body.',
    asset: { assetType: 'real_photo', reasonCode: 'matched' },
  } as never

  it('names the corner and forbids painting any logo when the manifest is stamped', () => {
    const manifest: CarouselReferenceManifest = {
      version: 1, slidePosition: 1, logoStamped: true,
      entries: [{ role: 'style', url: 'https://cdn.example/style.png' }],
    }
    const placed = input({ position: 'bottom-left', size: 'small' })
    for (const prompt of [
      buildCarouselAiRawReferencePrompt({ input: placed, slide, manifest }),
      buildCarouselAiReferencePrompt({ input: placed, slide, manifest }),
    ]) {
      expect(prompt).toContain('LOGO AREA — HARD CONSTRAINT')
      expect(prompt).toContain('bottom-left corner')
      expect(prompt).toContain('Do not paint any logo')
    }
  })

  it('reads exactly as before when the logo is not stamped', () => {
    const manifest: CarouselReferenceManifest = {
      version: 1, slidePosition: 1,
      entries: [{ role: 'style', url: 'https://cdn.example/style.png' }, { role: 'logo', url: 'https://cdn.example/logo.png' }],
    }
    const prompt = buildCarouselAiRawReferencePrompt({ input: input(null), slide, manifest })
    expect(prompt).not.toContain('LOGO AREA')
  })
})
