import { describe, expect, it } from 'vitest'
import {
  buildCarouselAiGuidanceContract,
  buildCarouselAiRawReferencePrompt,
  buildCarouselAiReferencePrompt,
  CAROUSEL_AI_RAW_REFERENCE_PROMPT_VERSION,
  CAROUSEL_AI_REFERENCE_PROMPT_VERSION,
  CAROUSEL_AI_GUIDANCE_CONTRACT_VERSION,
  BODY_TYPE_RULE,
  DECK_ANCHOR_RULE,
  NO_DECORATION_RULE,
  styleShowsNoDecoration,
  END_CARD_ONCE_RULE,
  referenceTypeSizes,
  NAMED_PERSON_FIGURE_BAN,
  NO_CONTENT_PICTURE_RULE,
  NO_ILLUSTRATIONS_TEXT_ONLY_RULE,
  NO_PHOTO_PHOTOGRAPHIC_PICTURE_RULE,
  pictureSubjectRule,
  buildCarouselDeckConstants,
  noContentPictureRule,
  hasCopyCorrections,
  paintedCopyCorrections,
  carouselPaintedCopyFields,
  formatCarouselDeckConstants,
  logoPlacementRule,
  slidePictureSubject,
  typeSizeRepaintClosingNote,
} from '@/lib/content/carousel-ai-reference-prompt'
import { isDeckReference, withBodyTypeReference, withDeckAnchor } from '@/lib/content/carousel-reference-manifest'
import { PAINTED_PLACEHOLDER_WORDS } from '@/lib/content/carousel-painted-text'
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
    expect(CAROUSEL_AI_RAW_REFERENCE_PROMPT_VERSION).toBe('carousel-ai-raw-reference-v8')
  })

  it('ENG-1581 — a highlighted phrase is words OF the headline, painted once, never a second line', () => {
    const prompt = buildCarouselAiRawReferencePrompt({
      input: { runId: 'run-raw', contentOutputId: 'output-raw', width: 1080, height: 1350, slides: [{ position: 1 }], theme: { brandName: 'T', background: '#000', foreground: '#fff', accent: '#e6bd32', headingFont: 'sans', bodyFont: 'sans' } } as never,
      slide: { position: 1, kind: 'body', headline: 'Test headline here', highlightPhrase: 'headline here', body: 'Body.', asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match' } } as never,
      manifest: { version: 1, slidePosition: 1, entries: [{ role: 'style', url: 'https://storage.example/style.png' }] },
    })
    expect(prompt).toContain('Headline: Test headline here')
    expect(prompt).toContain('Highlighted phrase (words of the headline above, not a separate line: paint the headline\'s words once, with these in the accent treatment): headline here')
    expect(prompt).toContain('every headline word appears once, so never paint the phrase again as a second line')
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
    expect(prompt).toContain('do not generate any identifiable person or face')
    expect(prompt).toContain('Do not infer a spokesperson or executive from the story topic')
    // An ordinary no-content slide keeps the ordinary wording: the figure ban is for named-person slides.
    expect(prompt).not.toContain('NAMED-PERSON SLIDE')
  })

  // ENG-889 — 63% of painted slides since 20 Sep had no CONTENT picture, and this line told the
  // painter to go "typographic, data-led": text on flat fields and icon clusters on photo-led sets.
  it('ENG-889: a slide with no CONTENT picture keeps STYLE\'s picture, never steered to type or data', () => {
    const prompt = buildCarouselAiRawReferencePrompt({
      input: {
        runId: 'run', contentOutputId: 'output', width: 1080, height: 1350, slides: [{ position: 1 }, { position: 2 }],
        theme: { brandName: 'A47', background: '#111111', foreground: '#ffffff', accent: '#ff5a1f', headingFont: 'Fraunces', bodyFont: 'Inter' },
      } as never,
      slide: {
        position: 2, kind: 'content', headline: 'What pupils will learn',
        body: 'The curriculum builds from kindergarten through Grade 12.',
        asset: { assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture' },
      } as never,
      manifest: { version: 1, slidePosition: 2, entries: [{ role: 'style', url: 'https://storage.example/style.png' }] },
    })
    expect(prompt).toContain(NO_CONTENT_PICTURE_RULE)
    expect(prompt).not.toContain('typographic')
    expect(prompt).not.toContain('data-led')
    expect(prompt).toContain('in the same place, at the same scale and framing, in STYLE\'s colours and treatment')
    // ENG-2233 PR B — real things may be drawn: the named product, vehicle, building or place, as artwork.
    expect(prompt).toContain('a new subject drawn from the VISIBLE COPY: the real product, vehicle, building or place it names, drawn as it really looks, or the setting, objects or activity it describes')
    expect(prompt).toContain('Never swap it for a flat colour field, type alone, icons, charts or an infographic card')
    // The identity rules are as strong as before, and name a real logo too.
    expect(prompt).toContain('never a recognisable real person')
    expect(prompt).toContain('No invented logos, signage or readable words in it; only the drawn subject\'s own real logo or name')
    // The owner's decision: never a fake photo. A photographic STYLE is matched as artwork.
    expect(prompt).toContain('When STYLE\'s picture is a photograph, match its composition, colour, light and treatment as clearly illustrated or painted artwork')
    expect(prompt).not.toContain('A photographic treatment may show')
  })

  it('ENG-889: on a named-person slide the figure ban still rides beside the kept picture', () => {
    const prompt = buildCarouselAiRawReferencePrompt({
      input: { runId: 'r', contentOutputId: 'o', width: 1080, height: 1350, slides: [{ position: 1 }], theme: { brandName: 'B', background: '#000000', foreground: '#ffffff', accent: '#f97316', headingFont: 'sans', bodyFont: 'sans' } } as never,
      slide: { position: 1, kind: 'cover', headline: 'Hisham Farouk grows the firm', asset: { assetType: 'typographic_fallback', reasonCode: 'exact_person_photo_unavailable', subjectKind: 'named_person', figureBan: 'slide' } } as never,
      manifest: { version: 1, slidePosition: 1, entries: [{ role: 'style', url: 'https://storage.example/style.png' }] },
    })
    // The kept picture has no people at all where the figure ban holds — not "anonymous people".
    expect(prompt).toContain(noContentPictureRule({ figureBan: true }))
    expect(prompt).toContain('- NO PEOPLE AT ALL in that picture: setting and objects only.')
    expect(prompt).not.toContain('Any people in that picture are anonymous')
    expect(prompt).toContain(NAMED_PERSON_FIGURE_BAN)
  })

  it('ENG-889: a slide the photo gate calls a named person but no one CONFIRMED gets no figure ban', () => {
    const prompt = buildCarouselAiRawReferencePrompt({
      input: { runId: 'r', contentOutputId: 'o', width: 1080, height: 1350, slides: [{ position: 1 }], theme: { brandName: 'B', background: '#000000', foreground: '#ffffff', accent: '#f97316', headingFont: 'sans', bodyFont: 'sans' } } as never,
      slide: { position: 1, kind: 'cover', headline: 'Traffic slows near Al Yalayis', asset: { assetType: 'typographic_fallback', reasonCode: 'exact_person_photo_unavailable', subjectKind: 'named_person' } } as never,
      manifest: { version: 1, slidePosition: 1, entries: [{ role: 'style', url: 'https://storage.example/style.png' }] },
    })
    expect(prompt).not.toContain('NAMED-PERSON SLIDE')
    expect(prompt).toContain(NO_CONTENT_PICTURE_RULE)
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
    const styleOnly: CarouselReferenceManifest = { version: 1, slidePosition: 1, entries: [{ role: 'style', url: 'https://storage.example/style.png' }] }
    const withContent: CarouselReferenceManifest = { version: 1, slidePosition: 1, entries: [{ role: 'style', url: 'https://storage.example/style.png' }, { role: 'content', url: 'https://storage.example/content.png' }] }

    it('when the generated picture was refused for a figure (no CONTENT arrives)', () => {
      const prompt = buildCarouselAiRawReferencePrompt({ input, manifest: styleOnly, slide: slideWith({ assetType: 'typographic_fallback', reasonCode: 'exact_person_photo_unavailable', reasonCodes: ['generated_figure_refused'], figureBan: 'slide' }) })
      expect(prompt).toContain('NO CONTENT REFERENCE IS AVAILABLE')
      expect(prompt).toContain('NAMED-PERSON SLIDE, NO VERIFIED PHOTOGRAPH: do not draw any human figure at all')
      expect(prompt).toContain('A faceless figure is still a figure')
    })

    it('when generation failed on a named-person slide (the kind says so, no outcome code does)', () => {
      const prompt = buildCarouselAiRawReferencePrompt({ input, manifest: styleOnly, slide: slideWith({ assetType: 'typographic_fallback', reasonCode: 'ai_generation_failed', subjectKind: 'named_person', figureBan: 'slide' }) })
      expect(prompt).toContain('NAMED-PERSON SLIDE, NO VERIFIED PHOTOGRAPH')
    })

    it('when the generated picture passed as clear — the painter must not add a figure from STYLE', () => {
      const prompt = buildCarouselAiRawReferencePrompt({ input, manifest: withContent, slide: slideWith({ assetType: 'ai_fallback', reasonCode: 'vision_matcher_unavailable', subjectKind: 'named_person', figureBan: 'slide', figureCheck: { status: 'clear', confidence: 0.8 } }) })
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
      const prompt = buildCarouselAiReferencePrompt({ input, manifest: styleOnly, slide: slideWith({ assetType: 'typographic_fallback', reasonCode: 'exact_person_photo_unavailable', subjectKind: 'named_person', figureBan: 'slide' }) })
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

    it('ENG-981: a layout text card on a "no illustrations" deck is told to paint no picture, not to keep STYLE\'s', () => {
      const textCard = slideWith({ assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture', reasonCodes: ['no_illustrations_text_card'] })
      const manifest = styleOnly as unknown as CarouselReferenceManifest
      const raw = buildCarouselAiRawReferencePrompt({ input, manifest, slide: textCard })
      expect(raw).toContain(NO_ILLUSTRATIONS_TEXT_ONLY_RULE)
      expect(raw).not.toContain("KEEP STYLE'S PICTURE")
      expect(raw).toContain('This is a TEXT-ONLY slide')
      expect(buildCarouselAiReferencePrompt({ input, manifest, slide: textCard })).toContain(NO_ILLUSTRATIONS_TEXT_ONLY_RULE)
      // The same text card on any other deck keeps STYLE's picture, as ENG-889 asks.
      const ordinary = buildCarouselAiRawReferencePrompt({ input, manifest, slide: slideWith({ assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture' }) })
      expect(ordinary).toContain("KEEP STYLE'S PICTURE")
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
    expect(CAROUSEL_AI_REFERENCE_PROMPT_VERSION).toBe('carousel-ai-reference-v12')
    expect(CAROUSEL_AI_GUIDANCE_CONTRACT_VERSION).toBe(6)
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
    // ENG-1581 — with no phrase, no second banner filled from the body.
    expect(prompt).toContain('When copy.fields.highlightedPhrase is absent, the headline itself is one block')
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

describe('ENG-995 — the end card paints its words once', () => {
  const card = (endCard: boolean) => ({
    position: 5,
    kind: 'close',
    styleArchetypeRole: 'close_cta',
    ...(endCard ? { endCard: true } : {}),
    headline: 'Follow A47 for more',
    highlightPhrase: 'A47',
    body: '',
    asset: { assetType: 'typographic_fallback', reasonCode: 'no_eligible_real_image' },
  }) as never
  const manifest: CarouselReferenceManifest = { version: 1, slidePosition: 5, entries: [{ role: 'style', url: 'https://storage.example/ending.png', position: 7 }] }

  it('tells the painter to leave extra cards out rather than repeat the line (prod dca6e9d0)', () => {
    const prompt = buildCarouselAiRawReferencePrompt({ input: baseInput(), slide: card(true), manifest })
    expect(prompt).toContain(END_CARD_ONCE_RULE)
    expect(prompt.indexOf(END_CARD_ONCE_RULE)).toBeLessThan(prompt.indexOf('OUTPUT RULES:'))
  })

  it('says nothing of it on a story slide drawn on a closer\'s layout', () => {
    expect(buildCarouselAiRawReferencePrompt({ input: baseInput(), slide: card(false), manifest })).not.toContain(END_CARD_ONCE_RULE)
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
    expect(guidance.safeArea.instagram.enforcement).toBe('advisory')
    expect(guidance.safeArea.instagram.framePx.margins).toEqual({ top: 80, right: 64, bottom: 64, left: 64 })
    expect(guidance.layout.headline.value.maxCharacters).toBeGreaterThan(0)
    expect(Array.isArray(guidance.layout.protectedRegions)).toBe(true)
  })
})

describe('ENG-1539 Instagram safe zone in the painter prompt', () => {
  const manifest = { version: 1 as const, slidePosition: 1, entries: [] }

  it('an existing set is told the zone as advisory and keeps the 5% text safe area', () => {
    const raw = buildCarouselAiRawReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest })
    const structured = buildCarouselAiReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest })

    for (const prompt of [raw, structured]) {
      expect(prompt).toContain('INSTAGRAM SAFE ZONE — ADVISORY')
      expect(prompt).toContain('80px clear at the top, 64px on the right, 64px at the bottom and 64px on the left')
      expect(prompt).toContain('160×90px at x 920, y 0')
      expect(prompt).toContain('these zones are advisory')
    }
    expect(raw).toContain('54px from the left edge')
    expect(structured).toContain('54px right')
    expect(structured).toContain('Decorative rules, pills, underlines, gradients and the brand mark may extend past the text safe area. Text may not.')
  })

  it('a generated video slide treats the zone as a hard limit, with the bottom 120 px clear', () => {
    const input = {
      ...(baseInput() as object),
      styleProfile: { ...DEFAULT_CAROUSEL_STYLE_PROFILE, safeZoneEnforcement: 'hard' as const },
    } as never
    const slide = { ...(baseSlide() as object), videoSlide: true } as never
    const raw = buildCarouselAiRawReferencePrompt({ input, slide, manifest })
    const guidance = buildCarouselAiGuidanceContract({ input, slide })

    expect(raw).toContain('INSTAGRAM SAFE ZONE — HARD LIMIT')
    expect(raw).toContain('keep the bottom 120px clear')
    expect(raw).toContain('at least 80px from the top, 64px from the right, 120px from the bottom and 64px from the left edge')
    expect(raw).toContain('Text and the brand mark may not')
    expect(guidance.safeArea.instagram.enforcement).toBe('hard')
    expect(guidance.safeArea.instagram.videoSlide).toBe(true)
    expect(guidance.safeArea.instagram.framePx.margins.bottom).toBe(120)
    expect(guidance.safeArea.marginsPx).toEqual({ top: 80, right: 64, bottom: 120, left: 64 })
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

  it('ENG-1890 — a reference-led render with a brand kit palette makes the brand colours strong', () => {
    const guidance = buildCarouselAiGuidanceContract({
      input: { ...baseInput, referenceLed: true, referenceBrandPalette: ['#1b3b82'] } as never,
      slide,
    })
    for (const role of ['background', 'foreground', 'accent'] as const) {
      expect(guidance.colors[role].enforcement).toBe('strong')
      expect(guidance.colors[role].source).toBe('brand_kit')
    }
    expect(guidance.colors.background.value).toBe(baseInput.theme.background)
  })

  it('ENG-1893 — a look copied in chat (not reference-led) with a brand kit palette makes the brand colours strong too', () => {
    const guidance = buildCarouselAiGuidanceContract({
      input: { ...baseInput, referenceBrandPalette: ['#1b3b82'] } as never,
      slide,
    })
    for (const role of ['background', 'foreground', 'accent'] as const) {
      expect(guidance.colors[role].enforcement).toBe('strong')
      expect(guidance.colors[role].source).toBe('brand_kit')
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

  it('ENG-1796: a font picked in the finder is hard on its own, and gives way to an attachment', () => {
    const picked = { family: 'Archivo', file: 'a.ttf', weight: 500, style: 'normal', source: 'system_catalog', selectionSource: 'detector', confidence: 0.33, exact: false, chosen: true }
    const theme = { ...baseInput.theme, fontProvenance: { body: picked } }
    const own = buildCarouselAiGuidanceContract({ input: { ...baseInput, theme } as never, slide })
    expect(own.fonts.body.enforcement).toBe('hard')
    const attached = buildCarouselAiGuidanceContract({ input: { ...baseInput, referenceLed: true, theme } as never, slide })
    expect(attached.fonts.body.enforcement).toBe('visual_only')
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

  it('ENG-979 — an attached logo stamped in the style\'s mark box: the box is named in the painter\'s pixels and left clear', () => {
    const manifest: CarouselReferenceManifest = {
      version: 1, slidePosition: 1, logoStamped: true, operatorLogo: true,
      logo: { placement: 'style_mark', box: { x: 0.1, y: 0.05, width: 0.3, height: 0.06 } },
      entries: [{ role: 'style', url: 'https://cdn.example/style.png' }],
    }
    const providerCanvas = { width: 1080, height: 1440, aspect: { width: 3, height: 4 } } as never
    const raw = buildCarouselAiRawReferencePrompt({ input: input(null), slide, manifest, providerCanvas })
    expect(raw).toContain('LOGO AREA — HARD CONSTRAINT')
    expect(raw).toMatch(/added to this slide AFTER you paint, inside x 108 to 432 px and y \d+ to \d+ px of your 1080 x 1440 canvas, where STYLE shows a publisher's mark/)
    expect(raw).toContain('Leave that area clear')
    // No LOGO reference is sent, so the painted-logo placement line is not there to contradict it.
    expect(raw).not.toContain('- LOGO PLACEMENT:')
    expect(buildCarouselAiReferencePrompt({ input: input(null), slide, manifest })).toMatch(/inside x 108 to 432 px and y 68 to 149 px of your 1080 x 1350 canvas/)
    // A slide whose style shows no mark gets no logo area.
    expect(buildCarouselAiRawReferencePrompt({ input: input(null), slide, manifest: { ...manifest, logo: { placement: 'none' } } })).not.toContain('LOGO AREA')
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

describe('ENG-889 — the secondary text is visible copy on both prompts', () => {
  // Aurum n=8: every fact list the copy stage stored in `secondary_body` was missing from the
  // painted slides — the painter was never handed it.
  const slide = {
    position: 2, kind: 'content', headline: 'Its roots are in refinery engineering',
    body: 'Founded in 1980 and based in Shah Alam, Oiltek built its business engineering plants.',
    secondaryBody: 'Founded: 1980\nBase: Shah Alam, Malaysia\nCore work: Plant engineering',
    asset: { assetType: 'typographic_fallback', reasonCode: 'no_semantic_image_match' },
  } as never
  const manifest: CarouselReferenceManifest = { version: 1, slidePosition: 2, entries: [{ role: 'style', url: 'https://cdn.example/style.png' }] }

  it('lists the fact rows, one per line, in the painter\'s VISIBLE COPY', () => {
    for (const prompt of [
      buildCarouselAiRawReferencePrompt({ input: baseInput(), slide, manifest }),
      buildCarouselAiReferencePrompt({ input: baseInput(), slide, manifest }),
    ]) {
      expect(prompt).toContain('Secondary text (3 lines, each on its own line, in this order):\nFounded: 1980\nBase: Shah Alam, Malaysia\nCore work: Plant engineering')
    }
    expect(buildCarouselAiRawReferencePrompt({ input: baseInput(), slide, manifest })).toContain('and every one of them, complete')
  })

  it('the painted-words check expects exactly the fields the painter is handed', () => {
    expect(carouselPaintedCopyFields(slide).map((field) => field.field)).toEqual(['headline', 'body', 'secondaryBody'])
    // A single-line secondary text reads as one field line.
    const oneLine = { ...(slide as object), secondaryBody: 'Save this for later' } as never
    expect(buildCarouselAiRawReferencePrompt({ input: baseInput(), slide: oneLine, manifest })).toContain('Secondary text: Save this for later')
  })
})

describe('ENG-889 — deck constants: one type, case and palette on every slide', () => {
  const analysedSlide = (position: number, components: unknown[], background?: string) => ({
    version: 1, position, status: 'analysed', slideType: 'full_bleed_overlay', components, warnings: [],
    ...(background ? { backgroundTreatment: { type: 'solid_panel', color: background, confidence: 0.9, source: 'pixel_measurement' } } : {}),
  })
  const headline = (uppercase: boolean) => ({ role: 'headline', box: { x: 0.1, y: 0.1, width: 0.8, height: 0.2 }, evidence: { confidence: 0.9 }, uppercase })
  const divider = { role: 'divider', box: { x: 0.1, y: 0.5, width: 0.8, height: 0.01 }, evidence: { confidence: 0.9 }, fillColor: '#FF5A1F' }
  const input = (overrides: Record<string, unknown> = {}, backgrounds: Array<string | undefined> = []) => ({
    runId: 'run-deck', contentOutputId: 'output-deck', width: 1080, height: 1350,
    styleProfile: {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceKind: 'reference_set',
      referenceAnalysis: {
        version: 1, accountId: 'a', analysedAt: '2026-09-28T00:00:00.000Z',
        slides: [
          analysedSlide(1, [headline(true), divider], backgrounds[0]),
          analysedSlide(2, [headline(true), divider], backgrounds[1]),
          analysedSlide(3, [headline(false)], backgrounds[2]),
        ],
      },
    },
    slides: [
      { position: 1, kind: 'cover', headline: 'Etihad Rail opens', asset: { assetType: 'real_photo', reasonCode: 'matched' } },
      { position: 2, kind: 'news', headline: 'Network expands', asset: { assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture' } },
      { position: 3, kind: 'news', headline: 'Before booking', asset: { assetType: 'typographic_fallback', reasonCode: 'layout_has_no_picture' } },
    ],
    theme: {
      brandName: 'A47', background: '#111111', foreground: '#FFFFFF', accent: '#FF5A1F',
      colorProvenance: { background: 'selected_style', text: 'theme_fallback', accent: 'manual' },
      headingFont: 'Fraunces', headingFontResolvedName: 'Fraunces', headingFontWeight: 700, bodyFont: 'Inter',
      fontProvenance: {
        heading: { family: 'Fraunces', file: 'fraunces.ttf', weight: 700, style: 'normal', source: 'system_catalog', selectionSource: 'detector', confidence: 0.7, exact: false },
        body: { family: 'Inter', file: 'inter.ttf', weight: 400, style: 'normal', source: 'system_catalog', selectionSource: 'manual', confidence: 1, exact: true },
      },
    },
    ...overrides,
  }) as never

  it('ENG-2011 — body text is set as written unless the set’s own body text is measured upper case', () => {
    const body = (uppercase: boolean) => ({ role: 'body', box: { x: 0.1, y: 0.4, width: 0.8, height: 0.1 }, evidence: { confidence: 0.9 }, uppercase })
    const withBodies = (cases: boolean[]) => {
      const base = input() as unknown as { styleProfile: { referenceAnalysis: { slides: Array<{ components: unknown[] }> } } }
      base.styleProfile.referenceAnalysis.slides.forEach((slide, index) => {
        if (index < cases.length) slide.components = [...slide.components, body(cases[index])]
      })
      return base as never
    }
    // No measured body text (the house default says capitals): as written.
    const plain = buildCarouselDeckConstants(input())
    expect(plain.body.case).toBe('as_written')
    expect(formatCarouselDeckConstants(plain)).toContain('Body text is set exactly in the case the copy is written in (normal sentence case): never ALL CAPS')
    // The set's own body text is mostly capitals: capitals.
    const caps = buildCarouselDeckConstants(withBodies([true, true, false]))
    expect(caps.body.case).toBe('uppercase')
    expect(formatCarouselDeckConstants(caps)).toContain('Body text is set in ALL CAPS, as the style set shows.')
    // Mostly sentence case: as written.
    expect(buildCarouselDeckConstants(withBodies([true, false, false])).body.case).toBe('as_written')
  })

  it('imposes only what the brand set by hand; a guessed font or a house colour is never named', () => {
    const constants = buildCarouselDeckConstants(input())
    expect(constants.heading).toEqual({ case: 'uppercase' })
    expect(constants.body).toEqual({ family: 'Inter', case: 'as_written' })
    expect(constants.brandColors).toEqual([{ role: 'accent', hex: '#ff5a1f' }])
    expect(constants.recurringDetails).toEqual(['thin divider rules in #ff5a1f'])
    const block = formatCarouselDeckConstants(constants)
    expect(block).toContain('- Headline typeface: the headline typeface the style set shows, set in ALL CAPS.')
    expect(block).not.toContain('Fraunces')
    expect(block).toContain('- Body typeface: Inter (the brand\'s own font — use it exactly), the same on every slide.')
    expect(block).toContain('- Brand colours, set by the brand — use them exactly: accent #ff5a1f.')
    // The detected background and the house text colour are not imposed.
    expect(block).not.toContain('#111111')
    expect(block).not.toContain('#ffffff')
    expect(block).toContain('- Palette: the style set\'s own palette. Keep each colour role the same on every slide, where compatible with STYLE.')
    expect(block).toContain('Recurring details of this set: thin divider rules in #ff5a1f')
  })

  it('reads the palette from every set slide, and lets the background alternate where the set does', () => {
    const alternating = buildCarouselDeckConstants(input({}, ['#1A1A1A', '#F5EFE6', '#1A1A1A']))
    expect(alternating.setPalette).toEqual(['#1a1a1a', '#f5efe6'])
    expect(alternating.backgroundAlternates).toBe(true)
    const block = formatCarouselDeckConstants(alternating)
    expect(block).toContain('- Palette: the style set\'s own palette (#1a1a1a, #f5efe6).')
    expect(block).toContain('- Background: it may change from slide to slide the way the style set\'s slides do')
    const steady = buildCarouselDeckConstants(input({}, ['#1a1a1a', '#1a1a1a']))
    expect(steady.backgroundAlternates).toBe(false)
    expect(formatCarouselDeckConstants(steady)).not.toContain('- Background:')
  })

  it('a heading font the brand set by hand is named with its weight', () => {
    const manual = buildCarouselDeckConstants(input({
      theme: {
        brandName: 'A47', background: '#111111', foreground: '#ffffff', accent: '#ff5a1f', headingFont: 'Fraunces', bodyFont: 'Inter',
        fontProvenance: { heading: { family: 'Fraunces', file: 'f.ttf', weight: 800, style: 'normal', source: 'workspace_upload', selectionSource: 'manual', confidence: 1, exact: true } },
      },
    }))
    expect(manual.heading).toEqual({ family: 'Fraunces', weight: 800, case: 'uppercase' })
    expect(formatCarouselDeckConstants(manual)).toContain('- Headline typeface: Fraunces, weight 800 (the brand\'s own font — use it exactly), set in ALL CAPS.')
  })

  it('ENG-1796: fonts the brand picked in the font finder are named, despite the finder\'s low score', () => {
    const picked = buildCarouselDeckConstants(input({
      theme: {
        brandName: 'A47', background: '#111111', foreground: '#ffffff', accent: '#ff5a1f', headingFont: 'Fraunces', bodyFont: 'Archivo',
        fontProvenance: {
          heading: { family: 'Fraunces', file: 'f.ttf', weight: 800, style: 'normal', source: 'system_catalog', selectionSource: 'detector', confidence: 0.33, exact: false, chosen: true },
          body: { family: 'Archivo', file: 'a.ttf', weight: 500, style: 'normal', source: 'system_catalog', selectionSource: 'detector', confidence: 0.33, exact: false, chosen: true },
        },
      },
    }))
    expect(picked.heading).toEqual({ family: 'Fraunces', weight: 800, case: 'uppercase' })
    expect(picked.body).toEqual({ family: 'Archivo', case: 'as_written' })
    const block = formatCarouselDeckConstants(picked)
    expect(block).toContain('- Headline typeface: Fraunces, weight 800 (the brand\'s own font — use it exactly)')
    expect(block).toContain('- Body typeface: Archivo (the brand\'s own font — use it exactly)')
  })

  it('is byte-identical on every slide\'s raw prompt', () => {
    const deck = input()
    const constants = buildCarouselDeckConstants(deck)
    const block = formatCarouselDeckConstants(constants)
    const slides = (deck as unknown as { slides: never[] }).slides
    for (const slide of slides) {
      const prompt = buildCarouselAiRawReferencePrompt({
        input: deck, slide, deckConstants: constants,
        manifest: { version: 1, slidePosition: 1, entries: [{ role: 'style', url: 'https://cdn.example/style.png' }] },
      })
      expect(prompt).toContain(block)
      expect(prompt).toContain('Follow the DECK CONSTANTS')
    }
  })

  it('with an operator\'s attached reference it names no font or hex at all — the reference decides', () => {
    const constants = buildCarouselDeckConstants(input({ referenceLed: true }))
    expect(constants.source).toBe('attached_reference')
    expect(constants.brandColors).toEqual([])
    expect(constants.setPalette).toEqual([])
    expect(constants.body).toEqual({})
  })

  it('ENG-1890 — an attached example with a brand kit palette: the example sets the layout, the brand sets every colour', () => {
    const palette = ['#1F242E', '#FAF8F5', '#1B3B82', '#FACC15']
    const constants = buildCarouselDeckConstants(input({ referenceLed: true, referenceBrandPalette: palette }))
    expect(constants.source).toBe('attached_reference')
    expect(constants.brandPalette).toEqual({ colours: ['#1f242e', '#faf8f5', '#1b3b82', '#facc15'], background: '#111111', text: '#ffffff', accent: '#ff5a1f' })
    expect(constants.backgroundAlternates).toBe(false)
    const block = formatCarouselDeckConstants(constants)
    expect(block).toContain("- Colours: the brand's own palette only (#1f242e, #faf8f5, #1b3b82, #facc15)")
    expect(block).toContain('never its colours')
    expect(block).not.toContain("the style set's own palette")
    // Fonts still follow the example: nothing of the brand's type is imposed.
    expect(constants.body).toEqual({})
  })

  it('ENG-1893 — a look copied in chat: the brand palette leads, and the brand\'s own fonts keep their authority', () => {
    const palette = ['#1F242E', '#1B3B82']
    const constants = buildCarouselDeckConstants(input({
      referenceBrandPalette: palette,
      theme: {
        brandName: 'A47', background: '#111111', foreground: '#ffffff', accent: '#ff5a1f', headingFont: 'Fraunces', bodyFont: 'Inter',
        fontProvenance: { heading: { family: 'Fraunces', file: 'f.ttf', weight: 800, style: 'normal', source: 'workspace_upload', selectionSource: 'manual', confidence: 1, exact: true } },
      },
    }))
    // Not reference-led: the type stand-down stays off, only the colours are the brand's.
    expect(constants.source).toBe('brand_theme')
    expect(constants.heading).toMatchObject({ family: 'Fraunces', weight: 800 })
    expect(constants.brandPalette).toEqual({ colours: ['#1f242e', '#1b3b82'], background: '#111111', text: '#ffffff', accent: '#ff5a1f' })
    const block = formatCarouselDeckConstants(constants)
    expect(block).toContain("- Colours: the brand's own palette only (#1f242e, #1b3b82)")
    expect(block).not.toContain("the style set's own palette")
    const prompt = buildCarouselAiRawReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest: { version: 1, slidePosition: 3, entries: [] }, deckConstants: constants })
    expect(prompt).toContain('Its colours do not carry over: every colour comes from the DECK CONSTANTS brand palette.')
    // A set the brand keeps (no palette sent) still uses its own palette.
    expect(formatCarouselDeckConstants(buildCarouselDeckConstants(input({})))).toContain("the style set's own palette")
  })

  it('ENG-1890 — the raw prompt drops "palette" from what STYLE controls when the brand palette leads', () => {
    const deckConstants = buildCarouselDeckConstants(input({ referenceLed: true, referenceBrandPalette: ['#1b3b82'] }))
    const prompt = buildCarouselAiRawReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest: { version: 1, slidePosition: 3, entries: [] }, deckConstants })
    expect(prompt).toContain('Its colours do not carry over: every colour comes from the DECK CONSTANTS brand palette.')
    expect(prompt).not.toContain('composition, spacing, hierarchy, palette, shapes')
    const plain = buildCarouselAiRawReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest: { version: 1, slidePosition: 3, entries: [] }, deckConstants: buildCarouselDeckConstants(input({ referenceLed: true })) })
    expect(plain).toContain('composition, spacing, hierarchy, palette, shapes')
  })

  it('without constants the raw prompt keeps its old palette line', () => {
    const prompt = buildCarouselAiRawReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest: { version: 1, slidePosition: 3, entries: [] } })
    expect(prompt).not.toContain('DECK CONSTANTS')
    expect(prompt).toContain('Use the brand palette where compatible with STYLE')
  })
})

describe('ENG-889 — the deck anchor: the painted cover as a second STYLE reference', () => {
  const manifest: CarouselReferenceManifest = { version: 1, slidePosition: 2, entries: [{ role: 'style', url: 'https://cdn.example/style-2.png' }, { role: 'logo', url: 'https://cdn.example/logo.png' }] }

  it('is labelled DECK ANCHOR and told to match type, colours and spacing only, never its words', () => {
    const anchored = withDeckAnchor(manifest, 'https://cdn.example/slide-1-anchor.png')
    expect(anchored.entries.at(-1)).toEqual({ role: 'style', url: 'https://cdn.example/slide-1-anchor.png', deckAnchor: true })
    const prompt = buildCarouselAiRawReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest: anchored })
    expect(prompt).toContain('Reference 3: STYLE — DECK ANCHOR (this carousel\'s cover, already painted; type, colours and spacing only)')
    expect(prompt).toContain(DECK_ANCHOR_RULE)
    expect(DECK_ANCHOR_RULE).toContain('Match its typeface, weight and case, and its palette')
    expect(DECK_ANCHOR_RULE).toContain('Type SIZES come from this slide\'s TYPE SIZE line where one is given')
    expect(DECK_ANCHOR_RULE).toContain('Never copy its words')
    // ENG-1905 — the cover's arrows and target stayed on its cover: decorations follow each slide's own STYLE.
    expect(DECK_ANCHOR_RULE).toContain('not its decorative marks (arrows, dots, blobs, icons, stickers, clips)')
    expect(DECK_ANCHOR_RULE).toContain('paint a decorative mark only where this slide\'s STYLE reference shows one')
    // The headline's highlight is matched from the cover: it is type styling, not a decoration.
    expect(DECK_ANCHOR_RULE).toContain('The headline\'s highlight (an accent block, underline or ring round a phrase) is type styling, not decoration')
  })

  it('a slide without the anchor reads no anchor rule', () => {
    const prompt = buildCarouselAiRawReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest })
    expect(prompt).not.toContain('DECK ANCHOR')
  })
})

describe('ENG-1877 — a kept slide as the BODY TYPE reference, when the kept cover has no body', () => {
  const manifest: CarouselReferenceManifest = { version: 1, slidePosition: 2, entries: [{ role: 'style', url: 'https://cdn.example/style-2.png' }, { role: 'logo', url: 'https://cdn.example/logo.png' }] }
  const withBoth = withBodyTypeReference(withDeckAnchor(manifest, 'https://cdn.example/anchor.png'), 'https://cdn.example/kept-slide-4.png', 4)

  it('is labelled BODY TYPE and told to copy only the body face, never the headline face or anything else', () => {
    expect(withBoth.entries.at(-1)).toEqual({ role: 'style', url: 'https://cdn.example/kept-slide-4.png', bodyType: true })
    const prompt = buildCarouselAiRawReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest: withBoth })
    expect(prompt).toContain('Reference 4: STYLE — BODY TYPE (another slide of this carousel, already painted; its body lettering only)')
    expect(prompt).toContain(BODY_TYPE_RULE)
    expect(BODY_TYPE_RULE).toContain('Never set the body in the headline\'s display face')
    // ENG-2011 review r1 — the deck's body case wins over a kept slide's (no clash on a Fix-slides repaint).
    expect(BODY_TYPE_RULE).toContain('its case unless DECK CONSTANTS say how body text is cased (they win)')
    expect(BODY_TYPE_RULE).toContain('The headline still follows the DECK ANCHOR')
    expect(BODY_TYPE_RULE).toContain('Never copy its words, logo, picture, layout, colours or decorative marks')
  })

  it('is never the slide\'s own STYLE reference, and is not added twice', () => {
    expect(isDeckReference({ bodyType: true })).toBe(true)
    expect(isDeckReference({ deckAnchor: true })).toBe(true)
    expect(isDeckReference({})).toBe(false)
    expect(withBodyTypeReference(withBoth, 'https://cdn.example/kept-slide-4.png', 9).entries).toHaveLength(withBoth.entries.length)
  })

  it('review of #2276 — added only beside a DECK ANCHOR, and only when it is among the references the model is sent', () => {
    // No anchor: nothing to pair the body face with.
    expect(withBodyTypeReference(manifest, 'https://cdn.example/kept.png', 4)).toBe(manifest)
    // style + logo + anchor = 3: the 4th fits.
    const anchored = withDeckAnchor(manifest, 'https://cdn.example/anchor.png')
    expect(withBodyTypeReference(anchored, 'https://cdn.example/kept.png', 4).entries).toHaveLength(4)
    // style + content + logo + anchor = 4 already: a 5th would be dropped by the painter, so it is not added (nor labelled).
    const full = withDeckAnchor({ ...manifest, entries: [manifest.entries[0], { role: 'content', url: 'https://cdn.example/photo.png' }, manifest.entries[1]] }, 'https://cdn.example/anchor.png')
    const kept = withBodyTypeReference(full, 'https://cdn.example/kept.png', 4)
    expect(kept).toBe(full)
    expect(buildCarouselAiRawReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest: kept })).not.toContain('BODY TYPE')
  })

  it('a slide without it reads no BODY TYPE rule', () => {
    const prompt = buildCarouselAiRawReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest: withDeckAnchor(manifest, 'https://cdn.example/anchor.png') })
    expect(prompt).not.toContain('BODY TYPE')
  })
})

describe('ENG-889 — the one repaint names the CORRECT words, never the garbled ones', () => {
  const EXPECTED = ['Bahrain pays the hosting fee', 'Malaysia funds track preparation and resurfacing.']

  it('matches each line the judge flagged back to the copy line it is', () => {
    const corrections = paintedCopyCorrections({
      status: 'mismatch', misspelled: ['Bahrain pays the hosting fee'], missing: ['Malaysia funds track preparation and resurfacing.'], unexpectedText: [], cutAtEdge: [],
    }, EXPECTED)
    expect(corrections).toEqual({ linesToPaint: EXPECTED, removeExtraText: false })
  })

  it('a flagged string that is the garble itself makes the repaint name every copy line, never the garble', () => {
    const corrections = paintedCopyCorrections({
      status: 'mismatch', misspelled: ['Bahrian paymab the hostng fee'], missing: [], unexpectedText: ['HEADLINE'], cutAtEdge: [],
    }, EXPECTED)
    expect(corrections).toEqual({ linesToPaint: EXPECTED, removeExtraText: true })
    for (const prompt of [
      buildCarouselAiRawReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest: { version: 1, slidePosition: 3, entries: [] }, copyCorrections: corrections }),
      buildCarouselAiReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest: { version: 1, slidePosition: 3, entries: [] }, copyCorrections: corrections }),
    ]) {
      expect(prompt).toContain('REPAINT — THE LAST PAINT OF THIS SLIDE GOT ITS WORDS WRONG.')
      expect(prompt).toContain('Paint these lines exactly as written, letter for letter, and complete: "Bahrain pays the hosting fee"; "Malaysia funds track preparation and resurfacing."')
      expect(prompt).toContain('no logo, sign, placeholder word or stray lettering')
      expect(prompt).not.toContain('paymab')
      expect(prompt).not.toContain('HEADLINE')
    }
  })

  it('round 3 — matches whole words, never a substring: a flagged "AI" names the AI line, not "Retail"', () => {
    const lines = ['AI chips lift Nvidia profit', 'Retail sales fall']
    expect(paintedCopyCorrections({ status: 'mismatch', misspelled: ['AI'], missing: [], unexpectedText: [], cutAtEdge: [] }, lines))
      .toEqual({ linesToPaint: ['AI chips lift Nvidia profit'], removeExtraText: false })
    // Nor the other way: a short copy line is not "inside" a longer flagged garble.
    expect(paintedCopyCorrections({ status: 'mismatch', misspelled: ['Retailing salesman'], missing: [], unexpectedText: [], cutAtEdge: [] }, ['Retail', 'Sales']))
      .toEqual({ linesToPaint: ['Retail', 'Sales'], removeExtraText: false })
  })

  it('ENG-1366 — a line the last paint set twice is named, and the repaint is told to paint each line once', () => {
    const corrections = paintedCopyCorrections({
      status: 'mismatch', misspelled: [], missing: [], unexpectedText: [], cutAtEdge: [], repeated: ['BAHRAIN PAYS THE HOSTING FEE'],
    }, EXPECTED)
    expect(corrections).toEqual({ linesToPaint: [], removeExtraText: false, paintOnce: ['Bahrain pays the hosting fee'] })
    expect(hasCopyCorrections(corrections)).toBe(true)
    expect(hasCopyCorrections({ linesToPaint: [], removeExtraText: false })).toBe(false)
    const prompt = buildCarouselAiRawReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest: { version: 1, slidePosition: 3, entries: [] }, copyCorrections: corrections })
    expect(prompt).toContain('REPAINT — THE LAST PAINT OF THIS SLIDE GOT ITS WORDS WRONG.')
    expect(prompt).toContain('The last paint set this line twice: "Bahrain pays the hosting fee". Paint each line of the copy ONCE, in one place only.')
  })

  it('says nothing on a first paint', () => {
    const prompt = buildCarouselAiRawReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest: { version: 1, slidePosition: 3, entries: [] } })
    expect(prompt).not.toContain('REPAINT')
  })

  it('ENG-1950 — a line with a letter drawn wrong is repainted exactly, told to keep every letter the same', () => {
    // berita ks 850bb5a4 slide 3: the H of "JUMLAH" and "KESALAHAN" half the height of its neighbours.
    const corrections = paintedCopyCorrections({
      status: 'mismatch',
      misspelled: ['MALAYSIA FUNDS TRACK PREPARATION AND RESURFACING.'],
      missing: [],
      unexpectedText: [],
      cutAtEdge: [],
      malformedLetters: ['MALAYSIA FUNDS TRACK PREPARATION AND RESURFACING.'],
    }, EXPECTED)
    expect(corrections).toEqual({
      linesToPaint: ['Malaysia funds track preparation and resurfacing.'],
      removeExtraText: false,
      malformedLetters: ['Malaysia funds track preparation and resurfacing.'],
    })
    const prompt = buildCarouselAiRawReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest: { version: 1, slidePosition: 3, entries: [] }, copyCorrections: corrections })
    expect(prompt).toContain('Paint these lines exactly as written, letter for letter, and complete: "Malaysia funds track preparation and resurfacing."')
    expect(prompt).toContain('In the last paint a letter of this line was drawn wrong')
    expect(prompt).toContain('Draw every letter of a line at the same height, weight and typeface, and keep each word whole, with no gap inside it.')
  })
})

describe('ENG-889 — a small label is filled from the copy or left out, never a placeholder', () => {
  it('with no eyebrow or date, every small label the style shows is left out', () => {
    for (const prompt of [
      buildCarouselAiRawReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest: { version: 1, slidePosition: 3, entries: [] } }),
      buildCarouselAiReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest: { version: 1, slidePosition: 3, entries: [] } }),
    ]) {
      expect(prompt).toContain('- SMALL LABELS: where STYLE shows an eyebrow, pill, category tag, date chip or other small label, no copy is supplied for it, so leave that element out entirely.')
      expect(prompt).toContain('Never paint placeholder, template or example text in any label; fill it from the copy or omit it.')
      // No placeholder word is quoted to the painter: a word named to an image model is one it may paint.
      const rule = prompt.split('\n').find((line) => line.startsWith('- SMALL LABELS'))!
      for (const word of PAINTED_PLACEHOLDER_WORDS) expect(rule.toLowerCase()).not.toContain(`"${word}"`)
      expect(rule).not.toMatch(/such as|e\.g\./i)
    }
  })

  it('an eyebrow in the copy is what fills the pill', () => {
    const slide = { ...(baseSlide() as object), eyebrow: 'Motorsport' } as never
    const prompt = buildCarouselAiRawReferencePrompt({ input: baseInput(), slide, manifest: { version: 1, slidePosition: 3, entries: [] } })
    expect(prompt).toContain('fill it only with the Eyebrow above; leave any other such label out entirely.')
  })
})

describe('ENG-975 — a slide with no headline gets none of the painter\'s own (staging cee2812e slide 6)', () => {
  const manifest = { version: 1 as const, slidePosition: 3, entries: [] }

  it('both prompts tell the painter not to write a headline when the copy has only a body', () => {
    const slide = { ...(baseSlide() as object), headline: '', body: "These aren't extra items on the same to-do list." } as never
    for (const prompt of [
      buildCarouselAiRawReferencePrompt({ input: baseInput(), slide, manifest }),
      buildCarouselAiReferencePrompt({ input: baseInput(), slide, manifest }),
    ]) {
      expect(prompt).toContain('- NO HEADLINE ON THIS SLIDE: the VISIBLE COPY has no Headline.')
      expect(prompt).toContain('never write a headline, title, kicker or summary line of your own.')
    }
  })

  it('a slide with a headline is told nothing new', () => {
    const prompt = buildCarouselAiRawReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest })
    expect(prompt).not.toContain('NO HEADLINE ON THIS SLIDE')
  })
})

describe('ENG-891 — the photo desk\'s picture rules take the no-content rule\'s place', () => {
  const style = { version: 1 as const, slidePosition: 3, entries: [{ role: 'style' as const, url: 'https://storage.example/style.png' }] }

  it('a window slide carries the PHOTO WINDOW block and its output rule, and nothing of the no-content rule', () => {
    const prompt = buildCarouselAiRawReferencePrompt({
      input: baseInput(), slide: baseSlide(), manifest: style,
      photoRules: { picture: 'PHOTO WINDOW — HARD CONSTRAINT:\n- test block', output: '- The PHOTO WINDOW is the only picture on this slide.' },
    })
    expect(prompt).toContain('PHOTO WINDOW — HARD CONSTRAINT:\n- test block')
    expect(prompt).toContain('- The PHOTO WINDOW is the only picture on this slide.')
    expect(prompt).not.toContain(NO_CONTENT_PICTURE_RULE)
    expect(prompt).not.toContain('When no CONTENT reference is supplied')
    expect(prompt).toContain('- CONTENT is the factual photographic source for this new slide.')
  })

  it('the redraw rules replace the CONTENT authority line too; without rules the prompt reads as before', () => {
    const redraw = buildCarouselAiRawReferencePrompt({
      input: baseInput(), slide: baseSlide(), manifest: style,
      photoRules: { contentAuthority: '- CONTENT is to be REDRAWN.', picture: '- REDRAW rule.', output: '- Redrawn output.' },
    })
    expect(redraw).toContain('- CONTENT is to be REDRAWN.')
    expect(redraw).not.toContain('Preserve its real subject, scene, identity')
    const plain = buildCarouselAiRawReferencePrompt({ input: baseInput(), slide: baseSlide(), manifest: style })
    expect(plain).toContain(NO_CONTENT_PICTURE_RULE)
    expect(plain).toContain('- CONTENT is the factual photographic source for this new slide.')
    expect(plain).toContain('When no CONTENT reference is supplied')
  })
})

/**
 * Staging, 29 Sep (review round 1) — the painted logo's placement line: stated on the canvas GPT Image
 * really paints (never in the rows its crop trims), and a slide with no mark keeps its brand NAME
 * where its own copy has it.
 */
describe('the painted logo\'s placement follows the slide\'s own STYLE reference', () => {
  const LOGO = 'https://storage.example/logo.png'
  const manifestWith = (logo: CarouselReferenceManifest['logo'], withLogo = true): CarouselReferenceManifest => ({
    version: 1,
    slidePosition: 1,
    entries: [{ role: 'style', url: 'https://storage.example/style.png', position: 1 }, ...(withLogo ? [{ role: 'logo' as const, url: LOGO }] : [])],
    logo,
  })
  const slide = { width: 1080, height: 1350 }
  const trim = { canvasPx: { width: 1080, height: 1440 }, cropPx: 45 }

  it('finding 9 — a mark at y≈0.02 is asked for on the painter\'s canvas, below the 45 trimmed rows, never in them', () => {
    const rule = logoPlacementRule(manifestWith({ placement: 'style_mark', box: { x: 0.04, y: 0.02, width: 0.2, height: 0.05 } }), slide, trim)
    // 45 + 0.02 x 1350 = 72 to 45 + 0.07 x 1350 = 140 of 1440, not the delivered slide's 2%.
    expect(rule).toContain('x 43 to 259 px and y 72 to 140 px of your 1080 x 1440 canvas')
    expect(rule).toContain('about 4% from the left and 5% from the top')
    // A mark on the slide's very edge would snap into the trimmed band: it is held below it.
    const edge = logoPlacementRule(manifestWith({ placement: 'style_mark', box: { x: 0.4, y: 0.005, width: 0.2, height: 0.04 } }), slide, trim)
    expect(edge).toMatch(/y 45 to \d+ px of your 1080 x 1440 canvas/)
    // Seedream and Nano paint 4:5 exactly: nothing is trimmed, the slide's own pixels.
    expect(logoPlacementRule(manifestWith({ placement: 'style_mark', box: { x: 0.04, y: 0.02, width: 0.2, height: 0.05 } }), slide, null))
      .toContain('x 43 to 259 px and y 27 to 95 px of your 1080 x 1350 canvas')
    // The corner default, on the painter's canvas too.
    expect(logoPlacementRule(manifestWith({ placement: 'corner', box: { x: 0.82, y: 0.04, width: 0.14, height: 0.12 } }), slide, trim))
      .toContain('small mark in the top-right corner, inside x 886 to 1037 px and y 99 to 261 px of your 1080 x 1440 canvas')
  })

  it('finding 5 — a slide with no mark rules out the logo GRAPHIC, not the brand name its own copy carries', () => {
    const closingCta = { ...(baseSlide() as object), position: 3, kind: 'close', styleArchetypeRole: 'close_cta', headline: 'Follow Daman Markets', body: 'More at @damanmarkets every morning.' } as never
    const prompt = buildCarouselAiRawReferencePrompt({
      input: baseInput(),
      slide: closingCta,
      manifest: manifestWith({ placement: 'none' }, false),
      providerCanvas: { aspect: GPT_IMAGE_PROVIDER_ASPECT },
    })
    expect(prompt).toContain('NO LOGO MARK ON THIS SLIDE')
    expect(prompt).toContain('Paint no logo, emblem, monogram, badge or wordmark graphic anywhere on it')
    expect(prompt).toContain('The brand\'s name may still appear where it is part of this slide\'s VISIBLE COPY, set as that copy.')
    expect(prompt).not.toMatch(/no[^.]*brand name anywhere/i)
    // The copy with the brand name is still required, exactly.
    expect(prompt).toContain('Follow Daman Markets')
    expect(prompt).toContain('@damanmarkets')
  })

  it('says nothing when the manifest decided nothing, or the logo is not sent', () => {
    expect(logoPlacementRule(manifestWith(undefined), slide, trim)).toBe('')
    expect(logoPlacementRule(manifestWith({ placement: 'style_mark', box: { x: 0.3, y: 0.6, width: 0.3, height: 0.05 } }, false), slide, trim)).toBe('')
  })
})

/**
 * Staging, 29 Sep (review round 2, item 16) — run 7bd4c0d9 (Aurum): slides 2 and 6 painted the cover's
 * factory. A slide painted with no story picture under the deck anchor is told its own subject and the
 * cover's, by name, and that they differ.
 */
describe('a slide painted with no story picture has a picture subject of its own', () => {
  const anchored = (): CarouselReferenceManifest => withDeckAnchor({ version: 1, slidePosition: 2, entries: [{ role: 'style', url: 'https://storage.example/style-2.png', position: 2 }] }, 'https://storage.example/deck-anchor.png')
  const founder = { ...(baseSlide() as object), position: 2, kind: 'body', headline: 'Lim Wee Chai founded Top Glove', body: 'It listed on the Kuala Lumpur Stock Exchange, now Bursa Malaysia, in August 2001. It grew fast.' } as never

  it('names its own subject (from its copy) and the cover\'s picture, and rules out repeating it', () => {
    const own = slidePictureSubject(founder)
    expect(own).toBe('Lim Wee Chai founded Top Glove — It listed on the Kuala Lumpur Stock Exchange, now Bursa Malaysia, in August 2001.')
    const prompt = buildCarouselAiRawReferencePrompt({
      input: baseInput(),
      slide: founder,
      manifest: anchored(),
      providerCanvas: { aspect: GPT_IMAGE_PROVIDER_ASPECT },
      pictureSubject: { own, cover: { headline: 'Top Glove began in Malaysia in 1991 with one production line', subjects: ['a factory building', 'storage tanks'] }, stylePicture: true },
    })
    expect(prompt).toContain('PICTURE SUBJECT — THIS SLIDE\'S OWN:')
    expect(prompt).toContain(`This slide's picture shows what THIS slide's copy is about: ${own}.`)
    expect(prompt).toContain('The cover\'s picture shows a factory building, storage tanks (the cover is about "Top Glove began in Malaysia in 1991 with one production line").')
    expect(prompt).toContain('This slide\'s picture is a DIFFERENT subject: never the cover\'s building, object, place or scene')
    expect(prompt).toContain('The DECK ANCHOR gives type, palette and spacing only. Its picture and decorations are the cover\'s own and are not repeated on any other slide.')
    // The rule follows the anchor rule.
    expect(prompt.indexOf('PICTURE SUBJECT')).toBeGreaterThan(prompt.indexOf('DECK ANCHOR: the reference labelled DECK ANCHOR'))
  })

  it('review round 3 — whether STYLE shows a picture unknown (probe unavailable, late, no STYLE): the rule asserts none', () => {
    const prompt = buildCarouselAiRawReferencePrompt({
      input: baseInput(),
      slide: founder,
      manifest: anchored(),
      pictureSubject: { own: 'the founder', cover: { headline: 'Top Glove began in 1991', subjects: [] } },
    })
    expect(prompt).toContain('If this slide\'s STYLE reference shows a picture, this slide\'s picture shows what THIS slide\'s copy is about: the founder.')
    expect(prompt).toContain('If STYLE shows no picture, this slide has none: type, flat colour and shapes, as STYLE is.')
    expect(prompt).toContain('Any picture on this slide is a DIFFERENT subject')
    expect(prompt).not.toContain('- This slide\'s picture shows what THIS slide\'s copy is about')
    expect(prompt).not.toContain('This slide\'s picture is a DIFFERENT subject')
  })

  it('a slide whose own STYLE shows no picture gets none, and never the cover\'s; with no anchor there is no block', () => {
    const prompt = buildCarouselAiRawReferencePrompt({
      input: baseInput(),
      slide: founder,
      manifest: anchored(),
      pictureSubject: { own: 'x', cover: { headline: 'Top Glove began in 1991', subjects: [] }, stylePicture: false },
    })
    expect(prompt).toContain('This slide\'s STYLE reference shows no picture, so this slide has none')
    expect(prompt).toContain('The cover\'s picture is about "Top Glove began in 1991". Never paint that picture, or any version of it, here.')
    const unanchored = buildCarouselAiRawReferencePrompt({
      input: baseInput(),
      slide: founder,
      manifest: { version: 1, slidePosition: 2, entries: [{ role: 'style', url: 'https://storage.example/style-2.png', position: 2 }] },
      pictureSubject: { own: 'x', cover: { headline: 'y', subjects: [] } },
    })
    expect(unanchored).not.toContain('PICTURE SUBJECT')
  })
})

describe('ENG-891 (staging run 51373c39) — every slide is told its STYLE reference\'s measured type sizes', () => {
  const slot = (box: { x: number; y: number; width: number; height: number }, sizePx: number, lines: number, presence: 'required' | 'forbidden' = 'required') => ({
    presence, box, align: 'center', verticalAlign: 'top', targetLines: lines, minLines: Math.min(1, lines), maxLines: lines, minWords: 0, maxWords: 40, overflow: 'rewrite',
    typography: { family: 'serif', sizePx, weight: 700, lineHeight: 1.2, letterSpacingEm: 0 },
  })
  const profileWith = (layout: Record<string, unknown>) => ({
    ...DEFAULT_CAROUSEL_STYLE_PROFILE,
    referenceSequence: [{ position: 2, archetypeId: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[0].id, slideClass: 'content' as const, layout: { source: 'reconciled_component_analysis', confidence: 0.9, warnings: [], ...layout } }],
  }) as never
  const design3 = profileWith({
    photoSpots: [{ box: { x: 0, y: 0, width: 1, height: 0.678 }, overlayRoles: ['headline'] }],
    headlineSlot: slot({ x: 0.3, y: 0.63, width: 0.4, height: 0.048 }, 52, 1),
    bodySlot: slot({ x: 0.05, y: 0.705, width: 0.9, height: 0.23 }, 38, 5),
  })
  const routed = { version: 1 as const, slidePosition: 2, entries: [{ role: 'style' as const, url: 'https://storage.example/style-2.png', position: 2 }] }
  const slideWith = (headline: string) => ({ ...(baseSlide() as object), position: 2, kind: 'body', headline, body: 'It listed on the Kuala Lumpur Stock Exchange, now Bursa Malaysia, in August 2001.' }) as never
  const founder = slideWith('Lim Wee Chai founded Top Glove')
  const withDesign3 = () => ({ ...(baseInput() as object), styleProfile: design3 }) as never

  it('reads the measured sizes of the routed reference (a forbidden slot has none), and where its headline sits', () => {
    expect(referenceTypeSizes(design3, 2)).toEqual({ headline: { sizePx: 52, lines: 1, overPicture: 'foot' }, body: { sizePx: 38 } })
    expect(referenceTypeSizes(design3, 3)).toBeUndefined()
    const forbidden = profileWith({ headlineSlot: slot({ x: 0, y: 0, width: 0.02, height: 0.02 }, 40, 0, 'forbidden') })
    expect(referenceTypeSizes(forbidden, 2)).toBeUndefined()
  })

  it('a slide with no photo window gets the TYPE SIZE line too, with no window wording', () => {
    const prompt = buildCarouselAiRawReferencePrompt({ input: withDesign3(), slide: founder, manifest: routed })
    expect(prompt).toContain('- TYPE SIZE — HARD LIMIT: this slide\'s STYLE reference sets its headline with capital letters about 2.7% of the slide\'s height tall (about 36 px on your canvas), and its body text at about 38 px type (capital letters about 27 px, 2% of the height), in the case the copy is written in. Set this slide\'s copy at those sizes: never larger, and never smaller than about 85% of them (headline capitals at least ~31 px).')
    expect(prompt).not.toContain('PHOTO WINDOW')
    // Never the DECK ANCHOR's sizes, and never the anchor on a slide that has none.
    expect(prompt).not.toContain('DECK ANCHOR')
  })

  it('ENG-2133 — copy that will not fit is wrapped first, and set smaller only if it still will not fit', () => {
    const prompt = buildCarouselAiRawReferencePrompt({ input: withDesign3(), slide: founder, manifest: routed })
    expect(prompt).toContain('- No text may be cropped or bleed off an edge. If the copy will not fit, wrap it onto more lines first; set it smaller only if it still will not fit — never let a character leave the safe area.')
    expect(prompt).not.toContain('If the copy will not fit, set it smaller')
  })

  it('ENG-2133 — a word repaint is told to set the type smaller; one on a type-size repaint is told to keep it big', () => {
    const corrections = { linesToPaint: ['Lim Wee Chai founded Top Glove'], removeExtraText: false }
    const words = buildCarouselAiRawReferencePrompt({ input: withDesign3(), slide: founder, manifest: routed, copyCorrections: corrections })
    expect(words).toContain(' Set the type smaller rather than drop or abbreviate anything.')
    const sized = buildCarouselAiRawReferencePrompt({ input: withDesign3(), slide: founder, manifest: routed, copyCorrections: { ...corrections, keepHeadlineCapPx: 36 } })
    expect(sized).not.toContain('Set the type smaller')
    expect(sized).toContain(' Keep the headline\'s capital letters at least about 36 px tall: wrap a line onto the next rather than set it smaller, and never drop or abbreviate anything.')
  })

  it('ENG-2133 — the type-size repaint\'s last word names the measured and the wanted capital height', () => {
    const note = typeSizeRepaintClosingNote(62, 31)
    expect(note).toContain('capital letters were about 31 px tall')
    expect(note).toContain('capital letters about 62 px tall, never under about 53 px')
    expect(note).toContain('wrap it onto more lines where it needs them rather than set it smaller')
  })

  it('the reference\'s line count is never a limit: a long headline takes the lines it needs at that size', () => {
    const long = slideWith('Etihad Rail schedules Dubai and Al Dhaid passenger stations to open on September 30 after ticket sales resume')
    const prompt = buildCarouselAiRawReferencePrompt({ input: withDesign3(), slide: long, manifest: routed })
    expect(prompt).toContain('The reference\'s headline takes 1 line; use as many lines as this headline needs at that size, within the TEXT SAFE AREA.')
    expect(prompt).not.toMatch(/on 1 line[,.]/)
    expect(prompt).not.toMatch(/at most 1 line/i)
  })

  it('a window slide is told the window keeps its height, and that STYLE sets the headline over the photo\'s foot', () => {
    const rules = { picture: '- PHOTO WINDOW — HARD CONSTRAINT:', window: true as const }
    const prompt = buildCarouselAiRawReferencePrompt({ input: withDesign3(), slide: founder, manifest: routed, photoRules: rules })
    expect(prompt).toContain('STYLE sets its headline over the photograph\'s foot: paint it over the lower part of the PHOTO WINDOW, which runs on under it to its full height.')
    expect(prompt).toContain('Small type is what leaves the PHOTO WINDOW its full height, as STYLE\'s photograph has.')
  })

  it('under the DECK ANCHOR, sizes come from the TYPE SIZE line; the anchor keeps typeface, weight, case and palette', () => {
    // Review, round 2 — the anchor entry FIRST, with a position whose reference is measured at a far
    // larger size (the cover's 100 px): read from it, the line would say 70 px.
    const withCover = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceSequence: [
        { position: 1, archetypeId: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[0].id, slideClass: 'cover' as const, layout: { source: 'reconciled_component_analysis', confidence: 0.9, warnings: [], headlineSlot: slot({ x: 0.05, y: 0.7, width: 0.9, height: 0.25 }, 100, 4) } },
        ...(design3 as unknown as { referenceSequence: unknown[] }).referenceSequence,
      ],
    }
    const anchoredManifest = { ...routed, entries: [{ role: 'style' as const, url: 'https://storage.example/anchor.png', deckAnchor: true as const, position: 1 }, ...routed.entries] }
    const prompt = buildCarouselAiRawReferencePrompt({ input: { ...(baseInput() as object), styleProfile: withCover } as never, slide: founder, manifest: anchoredManifest })
    expect(prompt).toContain(DECK_ANCHOR_RULE)
    expect(prompt).toContain('TYPE SIZE — HARD LIMIT')
    // Read from the slide's own reference, never the anchor's entry.
    expect(prompt).toContain('about 36 px on your canvas')
    expect(prompt).not.toContain('about 70 px on your canvas')
  })

  it('review, round 2 — a headline over the photo only where the analysis sets it there, and "foot" only at its foot', () => {
    // A full-bleed photo with the headline at its TOP: over the photo, never "its foot".
    const topOfFullBleed = profileWith({
      photoSpots: [{ box: { x: 0, y: 0, width: 1, height: 1 }, overlayRoles: ['headline'] }],
      headlineSlot: slot({ x: 0.1, y: 0.08, width: 0.8, height: 0.1 }, 52, 1),
    })
    expect(referenceTypeSizes(topOfFullBleed, 2)?.headline?.overPicture).toBe('within')
    const rules = { picture: '- PHOTO WINDOW — HARD CONSTRAINT:', window: true as const }
    const top = buildCarouselAiRawReferencePrompt({ input: { ...(baseInput() as object), styleProfile: topOfFullBleed } as never, slide: founder, manifest: routed, photoRules: rules })
    expect(top).toContain('STYLE sets its headline over its photograph: paint it over the PHOTO WINDOW where STYLE has it; the window keeps its full size under it.')
    expect(top).not.toContain('foot')
    // A split layout: the photo on the left half, the headline beside it on the right. Not over it.
    const split = profileWith({
      photoSpots: [{ box: { x: 0, y: 0, width: 0.5, height: 1 }, overlayRoles: [] }],
      headlineSlot: slot({ x: 0.55, y: 0.6, width: 0.4, height: 0.1 }, 52, 1),
    })
    expect(referenceTypeSizes(split, 2)?.headline?.overPicture).toBeUndefined()
    const beside = buildCarouselAiRawReferencePrompt({ input: { ...(baseInput() as object), styleProfile: split } as never, slide: founder, manifest: routed, photoRules: rules })
    expect(beside).not.toContain('STYLE sets its headline over')
    // Across the photo but not in the spot's overlay list (what the PHOTO WINDOW block paints over): not over it.
    const unlisted = profileWith({
      photoSpots: [{ box: { x: 0, y: 0, width: 1, height: 0.678 }, overlayRoles: [] }],
      headlineSlot: slot({ x: 0.3, y: 0.63, width: 0.4, height: 0.048 }, 52, 1),
    })
    expect(referenceTypeSizes(unlisted, 2)?.headline?.overPicture).toBeUndefined()
  })
})

describe('ENG-1358 — the no-content picture in the photographic register', () => {
  const input = { runId: 'r', contentOutputId: 'o', width: 1080, height: 1350, slides: [{ position: 1 }, { position: 2 }], theme: { brandName: 'A47', background: '#111111', foreground: '#ffffff', accent: '#ff5a1f', headingFont: 'Fraunces', bodyFont: 'Inter' } } as never
  const slide = { position: 2, kind: 'content', headline: 'Fares rise in March', body: 'The new fares apply to every route.', asset: { assetType: 'typographic_fallback', reasonCode: 'no_semantic_image_match' } } as never
  const manifest = { version: 1, slidePosition: 2, entries: [{ role: 'style', url: 'https://storage.example/style.png' }] } as CarouselReferenceManifest

  it('ENG-2233 — asks for a photo-style picture of the real thing the copy names: no people of any kind, no invented writing', () => {
    const rule = noContentPictureRule({ register: 'photographic' })
    expect(rule).toContain(NO_PHOTO_PHOTOGRAPHIC_PICTURE_RULE)
    expect(rule).toContain('realistic photographic look, in STYLE\'s light and colour')
    expect(rule).toContain('NO PEOPLE AT ALL: no person, face, hand, body, silhouette, crowd or figure, not even anonymous, at a distance or seen from behind.')
    expect(rule).toContain('NO INVENTED WRITING')
    expect(rule).toContain('the named product, vehicle, object, building, place, interior or scene')
    // The old symbolic-prop rule and its bans on places and products are gone (Andre, 22 Nov).
    expect(rule).not.toContain('NO PLACES')
    expect(rule).not.toContain('product, product design, or logo')
    expect(rule).not.toContain('stands for the VISIBLE COPY')
    // Never the illustrated register's lines, and never anonymous people.
    expect(rule).not.toContain('NEVER A FAKE PHOTO')
    expect(rule).not.toContain('Any people in that picture are anonymous')
    expect(rule).not.toContain('the setting, place, objects or activity')
    // A figure ban changes nothing: the register already has no people at all.
    expect(noContentPictureRule({ register: 'photographic', figureBan: true })).toBe(rule)
  })

  it('the raw prompt takes the register it is given; absent, the illustration rule as before', () => {
    const photographic = buildCarouselAiRawReferencePrompt({ input, slide, manifest, pictureRegister: 'photographic' })
    expect(photographic).toContain(noContentPictureRule({ register: 'photographic' }))
    expect(photographic).not.toContain(NO_CONTENT_PICTURE_RULE)
    const illustrated = buildCarouselAiRawReferencePrompt({ input, slide, manifest, pictureRegister: 'illustration' })
    expect(illustrated).toContain(NO_CONTENT_PICTURE_RULE)
    expect(buildCarouselAiRawReferencePrompt({ input, slide, manifest })).toBe(illustrated)
  })

  it('ENG-2233 — a photographic slide\'s own picture subject is the real thing its words name', () => {
    const subject = { own: 'Fares rise in March', cover: { headline: 'Transit fares', subjects: [] }, stylePicture: true }
    expect(pictureSubjectRule({ ...subject, register: 'photographic' })).toContain('Picture the real product, vehicle, object, building, place or scene those words name')
    expect(pictureSubjectRule(subject)).toContain('Choose its setting, place, objects or activity from that.')
  })

  it('ENG-1501 — a repeat repaint is told what the slides it repeated show; a slide with no picture is told nothing of it', () => {
    const subject = { own: 'Fares rise in March', cover: { headline: 'Transit fares', subjects: [] }, stylePicture: true }
    const avoid = [{ positions: [1, 4], subject: 'a batter raising his bat' }, { positions: [3] }]
    const rule = pictureSubjectRule({ ...subject, avoid })
    expect(rule).toContain('- REPEATED PICTURE: slides 1, 4 already show a batter raising his bat. This slide\'s picture shows something clearly different: never that subject, redrawn, recoloured or reframed.')
    expect(rule).toContain('- REPEATED PICTURE: slide 3 already shows the picture this slide first got.')
    expect(pictureSubjectRule({ ...subject, stylePicture: undefined, avoid })).toContain('REPEATED PICTURE: slides 1, 4')
    expect(pictureSubjectRule({ ...subject, stylePicture: false, avoid })).not.toContain('REPEATED PICTURE')
    expect(pictureSubjectRule(subject)).not.toContain('REPEATED PICTURE')
    expect(pictureSubjectRule({ ...subject, offCopy: { picture: 'a mountain path' } })).toContain('- UNRELATED PICTURE: this slide\'s first picture showed a mountain path, which has nothing to do with its words. Never that again')
    expect(pictureSubjectRule(subject)).not.toContain('UNRELATED PICTURE')
    expect(pictureSubjectRule({ ...subject, otherPictures: [{ position: 1, shows: 'a coin jar on a desk' }, { position: 4, shows: 'a phone app' }] })).toContain('- THE OTHER SLIDES ALREADY SHOW: slide 1, a coin jar on a desk; slide 4, a phone app. This slide\'s picture is none of those.')
  })
})

describe('ENG-1579 — a repeat repaint is told, last, the subjects it must not draw', () => {
  it('lists the repeated subjects and what the other slides show, once each; nothing to avoid, no note', async () => {
    const { repeatRepaintClosingNote } = await import('./carousel-ai-reference-prompt')
    const note = repeatRepaintClosingNote({
      avoid: [{ positions: [6], subject: 'documents' }],
      otherPictures: [{ position: 2, shows: 'stacks of coins' }, { position: 6, shows: 'documents' }],
    })
    expect(note).toBe('LAST WORD ON THIS SLIDE\'S PICTURE: other slides of this carousel already show documents; stacks of coins. Do not draw any of these, or anything close to them (the same object, material or scene in another form). Draw one clearly different subject that fits this slide\'s own words.')
    expect(repeatRepaintClosingNote({})).toBeUndefined()
    expect(repeatRepaintClosingNote({ avoid: [{ positions: [1] }] })).toBeUndefined()
  })
})

describe('ENG-1579 (production 6ef34692, 23 Oct: six repaints side by side all drew documents) — distinct targets', () => {
  it('the closing note names the other repaints\' targets as do-not-draw, and this slide\'s own target last', async () => {
    const { repeatRepaintClosingNote } = await import('./carousel-ai-reference-prompt')
    const note = repeatRepaintClosingNote({
      avoid: [{ positions: [2], subject: 'stacks of gold coins' }],
      otherPictures: [{ position: 2, shows: 'stacks of gold coins' }],
      siblingTargets: ['a brass gavel', 'a sukuk certificate'],
      target: 'a calculator beside a ledger',
    })
    expect(note).toBe('LAST WORD ON THIS SLIDE\'S PICTURE: other slides of this carousel already show stacks of gold coins. Other slides being repainted now will show a brass gavel; a sukuk certificate. Do not draw any of these, or anything close to them (the same object, material or scene in another form). Draw this instead: a calculator beside a ledger. Fill the picture with that: a part, material or tool is shown close up, without the whole thing it belongs to. Give it a setting of its own: never the DECK ANCHOR\'s background, table, room or view, or another slide\'s.')
    // A target alone is still said last.
    expect(repeatRepaintClosingNote({ target: 'a brass gavel' })).toBe('LAST WORD ON THIS SLIDE\'S PICTURE: Draw this instead: a brass gavel. Fill the picture with that: a part, material or tool is shown close up, without the whole thing it belongs to. Give it a setting of its own: never the DECK ANCHOR\'s background, table, room or view, or another slide\'s.')
  })

  it('the mid-prompt rule carries the target and the other repaints\' targets', () => {
    const rule = pictureSubjectRule({ own: 'Sukuk costs add to losses', cover: { headline: 'UJSB losses', subjects: [] }, stylePicture: true, siblingTargets: ['a brass gavel'], target: 'a sukuk certificate' })
    expect(rule).toContain('- OTHER SLIDES BEING REPAINTED NOW WILL SHOW: a brass gavel. This slide\'s picture is none of those either.')
    expect(rule).toContain('- DRAW THIS INSTEAD: a sukuk certificate. It fits this slide\'s words and no other slide shows it.')
    expect(pictureSubjectRule({ own: 'x', cover: { headline: 'y', subjects: [] }, stylePicture: true })).not.toContain('DRAW THIS INSTEAD')
  })

  it('ENG-2241 (production 0d1b14c2: "POUR into the waiting bowl" kept the bowl over its target) — an assigned subject leads the rule: the words no longer choose the picture', () => {
    const subject = { own: 'POUR into the waiting bowl', cover: { headline: 'Your first bowl', subjects: [] }, register: 'photographic' as const }
    for (const stylePicture of [true, undefined]) {
      for (const assigned of [{ target: 'an iron kettle spout' }, { planned: 'an iron kettle spout' }]) {
        const rule = pictureSubjectRule({ ...subject, stylePicture, ...assigned })
        expect(rule).toContain('picture shows an iron kettle spout, chosen for its words (POUR into the waiting bowl); paint that, and not the other things those words name. No people, no invented writing.')
        expect(rule).not.toContain('Picture the real product')
      }
    }
    // A redraw's own target wins over the plan that repeated; with neither, the words choose, as before.
    expect(pictureSubjectRule({ ...subject, stylePicture: true, planned: 'the bowl', target: 'a kettle' })).toContain('picture shows a kettle, chosen')
    expect(pictureSubjectRule({ ...subject, stylePicture: true })).toContain('shows what THIS slide\'s copy is about: POUR into the waiting bowl. Picture the real product')
    expect(pictureSubjectRule({ ...subject, stylePicture: false, planned: 'a kettle' })).not.toContain('a kettle')
    // A drawn slide under the figure ban is told so with its subject.
    expect(pictureSubjectRule({ ...subject, register: undefined, stylePicture: true, planned: 'a kettle', noPeople: true })).toContain('not the other things those words name. No people.')
  })

  it('ENG-2241 (production 606d785f, 71a3c23b: "calendar showing dates" painted dates the slide does not have, and was put back) — a subject that is mostly writing is no target', async () => {
    const { assignRepaintTargets } = await import('./carousel-ai-reference-prompt')
    const suggestions = ['calendar showing dates', 'shoe sizing chart', 'System testing interface', 'the phone screen showing the profile page', 'a brass key']
      .map((subject, at) => ({ position: at + 2, subject }))
    expect([...assignRepaintTargets({ positions: [2, 3, 4, 5, 6], suggestions, pictures: [] })]).toEqual([[6, 'a brass key']])
  })

  it('ENG-2346 (production 6292ec2a: "The 1982 Disco Jazz album cover" became a made-up sleeve) — a work or its cover is no target', async () => {
    const { assignRepaintTargets } = await import('./carousel-ai-reference-prompt')
    const suggestions = ['The 1982 Disco Jazz album cover by Rupa Biswas Sen', 'the Salina paperback', 'a vinyl record on a turntable'].map((subject, at) => ({ position: at + 2, subject }))
    expect([...assignRepaintTargets({ positions: [2, 3, 4], works: ['Salina'], suggestions, pictures: [] })]).toEqual([[4, 'a vinyl record on a turntable']])
  })

  it('ENG-2346 — every rule for a picture with no real photo says no made-up cover, of works only; the subject\'s own logo or name stays allowed', async () => {
    const { noContentPictureRule } = await import('./carousel-ai-reference-prompt')
    const { PHOTO_DESK_PHOTOGRAPHIC_CLOSING_NOTE, PHOTO_DESK_PHOTOGRAPHIC_RULE, PHOTOGRAPHIC_REPAINT_CLOSING_NOTE, PHOTOGRAPHIC_REPAINT_RULE } = await import('./carousel-photo-window')
    const { NO_MADE_UP_ARTWORK } = await import('./no-photo-picture-subject')
    for (const rule of [noContentPictureRule({ register: 'photographic' }), noContentPictureRule(), noContentPictureRule({ figureBan: true }), PHOTO_DESK_PHOTOGRAPHIC_RULE, PHOTOGRAPHIC_REPAINT_RULE]) {
      expect(rule).toContain(NO_MADE_UP_ARTWORK)
      expect(rule).toMatch(/own real logo(?:, badge)? or name/)
    }
    expect(NO_MADE_UP_ARTWORK).toContain('when the words name a work (an album')
    expect(NO_MADE_UP_ARTWORK).not.toMatch(/label|blank:|no title/)
    for (const note of [PHOTO_DESK_PHOTOGRAPHIC_CLOSING_NOTE, PHOTOGRAPHIC_REPAINT_CLOSING_NOTE, noContentPictureRule({ register: 'photographic', likenessNames: ['Rupa Biswas Sen'] })]) {
      expect(note).toContain('no made-up cover, sleeve or poster of an album, book, film, game or magazine')
    }
  })

  it('ENG-2241 review — a suggestion with people in it is no target for a slide that may show none', async () => {
    const { assignRepaintTargets } = await import('./carousel-ai-reference-prompt')
    const suggestions = [{ position: 2, subject: "Two people's hands holding drinks" }, { position: 3, subject: "a runner's shoe print in sand" }, { position: 4, subject: 'an executive at a window' }]
    expect([...assignRepaintTargets({ positions: [2, 3, 4], noPeople: new Set([2, 3]), suggestions, pictures: [] })]).toEqual([[3, "a runner's shoe print in sand"], [4, 'an executive at a window']])
    // Unsure: dropped only under the figure ban. One of the story's people, or a rival's product, never.
    const unsure = [{ position: 2, subject: 'a lone figure' }, { position: 3, subject: 'a family tree' }, { position: 4, subject: 'Huang in a hall' }, { position: 5, subject: 'a Nike outsole' }, { position: 6, subject: 'a table and a model' }]
    expect([...assignRepaintTargets({ positions: [2, 3, 4, 5, 6], noPeople: new Set([2, 3, 4, 6]), figureBan: new Set([2]), people: { people: ['Jensen Huang'] }, rivals: ['nike'], suggestions: unsure, pictures: [] })].map(([position]) => position)).toEqual([3, 6])
  })

  it('ENG-2241 review — an unanchored redraw\'s last word is all it is told: what repeats even when unread, its off-copy picture, the people rule, and what to take from a kept story picture', async () => {
    const { repeatRepaintClosingNote } = await import('./carousel-ai-reference-prompt')
    expect(repeatRepaintClosingNote({ avoid: [{ positions: [1, 4] }] }, { unanchored: true })).toBe('LAST WORD ON THIS SLIDE\'S PICTURE (where STYLE shows a picture): other slides of this carousel already show the picture on slides 1, 4. Do not draw any of these, or anything close to them (the same object, material or scene in another form). Draw one clearly different subject that fits this slide\'s own words.')
    expect(repeatRepaintClosingNote({ offCopy: { picture: 'a wet street' } }, { unanchored: true })).toContain('This slide\'s first picture (a wet street) had nothing to do with its words: never that again. Draw one clearly different subject')
    const kept = repeatRepaintClosingNote({ avoid: [{ positions: [1], subject: 'the bottle' }], target: 'the bottle cap\'s seal', noPeople: true }, { unanchored: true, keepsStoryPicture: true })
    expect(kept).toContain('No people in it. The CONTENT picture is the one that repeats: take only how the thing looks from it')
    // Under the anchor the subject rule says it; the note is as it was.
    expect(repeatRepaintClosingNote({ offCopy: { picture: 'a wet street' } })).toBeUndefined()
  })

  it('two subjects clash on what the picture IS, not on how it is shown', async () => {
    const { pictureSubjectsClash } = await import('./carousel-ai-reference-prompt')
    expect(pictureSubjectsClash('stacks of gold coins on a desk', 'Plant growing from soil with stacks of coins')).toBe(true)
    expect(pictureSubjectsClash('Stack of official documents with ornate borders', 'Magnifying glass over financial documents')).toBe(true)
    expect(pictureSubjectsClash('a stack of papers on a desk', 'a stack of coins on a desk')).toBe(false)
    expect(pictureSubjectsClash('a brass gavel', 'a sukuk certificate')).toBe(false)
  })

  it('parallel repaints get distinct targets: a suggestion clashing with another slide\'s picture or an earlier target is dropped', async () => {
    const { assignRepaintTargets } = await import('./carousel-ai-reference-prompt')
    const targets = assignRepaintTargets({
      positions: [5, 3, 4, 6],
      suggestions: [
        { position: 3, subject: 'a brass gavel' },
        { position: 4, subject: 'a wooden gavel on a block' },
        { position: 5, subject: 'stacks of coins' },
        { position: 6, subject: 'a sukuk certificate' },
        { position: 9, subject: 'never repainted' },
      ],
      pictures: [{ position: 2, shows: 'stacks of gold coins' }, { position: 5, shows: 'a ledger' }],
    })
    // 4 repeats 3's gavel; 5 would draw slide 2's coins again: neither gets a target.
    expect([...targets]).toEqual([[3, 'a brass gavel'], [6, 'a sukuk certificate']])
    expect(new Set(targets.values()).size).toBe(targets.size)
  })
})

describe('ENG-1905 — a slide whose own STYLE shows no decorative mark is told to paint none', () => {
  const analysed = (position: number, roles: string[]) => ({
    position, status: 'analysed', components: roles.map((role, index) => ({ id: `c${index}`, role, box: { x: 0, y: 0, width: 0.1, height: 0.1 } })),
  })
  const profile = { referenceAnalysis: { slides: [analysed(1, ['headline', 'decoration']), analysed(2, ['headline', 'body'])] } } as never
  const manifestAt = (position: number) => ({ entries: [{ role: 'style', url: 'https://refs/a.png', position }, { role: 'style', url: 'https://refs/anchor.png', deckAnchor: true }] }) as never

  it('reads it from the set\'s analysis, never from the DECK ANCHOR', () => {
    expect(styleShowsNoDecoration(profile, manifestAt(2))).toBe(true)
    expect(styleShowsNoDecoration(profile, manifestAt(1))).toBe(false)
    // A slide routed to a reference that was never analysed: nothing is said.
    expect(styleShowsNoDecoration(profile, manifestAt(3))).toBe(false)
    expect(styleShowsNoDecoration(undefined, manifestAt(2))).toBe(false)
    expect(NO_DECORATION_RULE).toContain('paint none on this slide, whatever the DECK ANCHOR shows')
  })
})
