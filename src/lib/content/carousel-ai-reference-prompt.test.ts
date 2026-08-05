import { describe, expect, it } from 'vitest'
import {
  buildCarouselAiGuidanceContract,
  buildCarouselAiReferencePrompt,
  CAROUSEL_AI_REFERENCE_PROMPT_VERSION,
} from '@/lib/content/carousel-ai-reference-prompt'
import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'

describe('AI-reference carousel prompt', () => {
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
    expect(prompt).toContain('do not add captions, labels, footers, dates, swipe prompts, logos')
    expect(prompt).toContain('REFERENCE-LED AUTHORITY POLICY')
    expect(prompt).toContain('The selected LAYOUT reference image is the primary visual source of truth.')
    expect(CAROUSEL_AI_REFERENCE_PROMPT_VERSION).toBe('carousel-ai-reference-v2')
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
})
