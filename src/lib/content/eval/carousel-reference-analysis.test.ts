import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

import {
  extractOcrTextComponents,
  inferSlideTypeFromGeometry,
  measureInsetFrameBox,
  measureBackgroundTreatment,
  measureReferenceMediaBox,
  parseVisionSlideAnalysis,
  reconcileOcrText,
  type CarouselOcrWorker,
} from './carousel-reference-analysis'

describe('reference slide pixel analysis', () => {
  it('keeps observed base and emphasis colour runs from the vision scan', () => {
    const parsed = parseVisionSlideAnalysis({
      slideType: 'cover',
      slideClass: 'cover',
      components: [{
        componentId: 'headline', role: 'headline',
        box: { x: 0.1, y: 0.2, width: 0.8, height: 0.15 }, confidence: 0.92,
        text: 'Spotting Reversals Across Multiple Timeframes',
        typography: { family: 'sans', sizePx: 54, weight: 400, lineHeight: 1.1, letterSpacingEm: 0, color: '#ffffff' },
        colorSemantics: {
          baseColor: '#ffffff', emphasisColor: '#e6bd32', emphasisMode: 'phrase', confidence: 0.9,
          observedRuns: [
            { text: 'Spotting Reversals', color: '#ffffff', role: 'base' },
            { text: 'Across Multiple Timeframes', color: '#e6bd32', role: 'emphasis' },
          ],
        },
      }],
      warnings: [],
    })

    expect(parsed.components[0].colorSemantics).toMatchObject({
      baseColor: '#ffffff', emphasisColor: '#e6bd32', emphasisMode: 'phrase',
    })
  })

  it('does not invent a fade over full-frame media without gradient evidence', async () => {
    const fixture = await sharp({
      create: { width: 180, height: 225, channels: 3, background: '#8294aa' },
    }).png().toBuffer()
    const treatment = await measureBackgroundTreatment(fixture, [{
      role: 'media',
      box: { x: 0, y: 0, width: 1, height: 1 },
      evidence: { source: 'vision_classification', confidence: 1 },
    }])
    expect(treatment).toEqual({ type: 'none', confidence: 0.9, source: 'reconciled' })
  })

  it('classifies the region below measured media as a solid panel', async () => {
    const top = await sharp({
      create: { width: 180, height: 158, channels: 3, background: '#8294aa' },
    }).png().toBuffer()
    const fixture = await sharp({
      create: { width: 180, height: 225, channels: 3, background: '#201c18' },
    }).composite([{ input: top, top: 0, left: 0 }]).png().toBuffer()
    const treatment = await measureBackgroundTreatment(fixture, [{
      role: 'media',
      box: { x: 0, y: 0, width: 1, height: 0.7 },
      evidence: { source: 'reconciled', confidence: 0.9 },
    }])
    expect(treatment.type).toBe('solid_panel')
    expect(treatment.box?.y).toBeCloseTo(0.7)
    expect(treatment.color).toBe('#201c18')
    expect(treatment.opacity).toBe(1)
  })

  it('returns bounded media geometry for a textured upper panel', async () => {
    const cells = Array.from({ length: 14 }, (_, y) =>
      Array.from({ length: 18 }, (_, x) =>
        `<rect x="${x * 10}" y="${y * 10}" width="10" height="10" fill="${
          (x + y) % 2 ? '#1d4ed8' : '#dbeafe'
        }"/>`,
      ).join(''),
    ).join('')
    const noise = Buffer.from(
      `<svg width="180" height="140" xmlns="http://www.w3.org/2000/svg">${cells}</svg>`,
    )
    const lower = await sharp({
      create: { width: 180, height: 85, channels: 3, background: '#050505' },
    }).png().toBuffer()
    const fixture = await sharp({
      create: { width: 180, height: 225, channels: 3, background: '#050505' },
    })
      .composite([{ input: noise, top: 0, left: 0 }, { input: lower, top: 140, left: 0 }])
      .png()
      .toBuffer()

    const result = await measureReferenceMediaBox(fixture)
    expect(result).not.toBeNull()
    expect(result!.box.y).toBeLessThan(0.1)
    expect(result!.box.height).toBeGreaterThan(0.45)
    expect(result!.box.height).toBeLessThan(0.8)
  })

  it('measures a centred inset frame from persistent side edges', async () => {
    const texture = Buffer.from(
      `<svg width="660" height="780" xmlns="http://www.w3.org/2000/svg">
        <defs><pattern id="p" width="20" height="20" patternUnits="userSpaceOnUse">
          <rect width="20" height="20" fill="#9ca3af"/>
          <rect width="10" height="10" fill="#334155"/>
        </pattern></defs>
        <rect width="660" height="780" fill="url(#p)"/>
      </svg>`,
    )
    const fixture = await sharp({
      create: { width: 1000, height: 1200, channels: 3, background: '#050505' },
    })
      .composite([{ input: texture, left: 170, top: 180 }])
      .png()
      .toBuffer()

    const result = await measureInsetFrameBox(fixture)
    expect(result).not.toBeNull()
    expect(result!.confidence).toBeGreaterThanOrEqual(0.8)
    expect(result!.box.x).toBeCloseTo(0.17, 2)
    expect(result!.box.y).toBeCloseTo(0.15, 2)
    expect(result!.box.width).toBeCloseTo(0.66, 2)
    expect(result!.box.height).toBeCloseTo(0.65, 2)
  })

  it('normalizes OCR paragraph boxes without using recognized copy as layout truth', async () => {
    const fixture = await sharp({
      create: { width: 1000, height: 1000, channels: 3, background: '#ffffff' },
    }).png().toBuffer()
    const worker: CarouselOcrWorker = {
      recognize: async () => ({
        data: {
          blocks: [{
            confidence: 91,
            paragraphs: [{
              confidence: 88,
              text: 'Example heading',
              bbox: { x0: 120, y0: 240, x1: 1080, y1: 384 },
              lines: [{ text: 'Example heading' }],
            }],
          }],
        },
      }),
    }
    const components = await extractOcrTextComponents(fixture, worker)
    expect(components).toHaveLength(1)
    expect(components[0]).toMatchObject({
      role: 'headline',
      text: 'Example heading',
      evidence: { source: 'ocr_geometry', confidence: 0.88 },
      lineCount: 1,
      wordCount: 2,
      textPresent: true,
    })
    expect(components[0].box.x).toBeCloseTo(0.1)
    expect(components[0].box.y).toBeCloseTo(0.2)
  })

  it('classifies sentence-case OCR as body copy', async () => {
    const fixture = await sharp({
      create: { width: 1200, height: 1200, channels: 3, background: '#ffffff' },
    }).png().toBuffer()
    const worker: CarouselOcrWorker = {
      recognize: async () => ({
        data: {
          blocks: [{
            confidence: 92,
            paragraphs: [{
              confidence: 90,
              text: 'The programme provides access to software for young people',
              bbox: { x0: 60, y0: 60, x1: 1100, y1: 120 },
              lines: [{ text: 'The programme provides access to software for young people' }],
            }],
          }],
        },
      }),
    }

    const components = await extractOcrTextComponents(fixture, worker)
    expect(components[0].role).toBe('body')
  })

  it('merges adjacent OCR lines from the same text block', async () => {
    const fixture = await sharp({
      create: { width: 1200, height: 1200, channels: 3, background: '#ffffff' },
    }).png().toBuffer()
    const worker: CarouselOcrWorker = {
      recognize: async () => ({
        data: {
          blocks: [{
            confidence: 92,
            paragraphs: [
              {
                confidence: 91,
                text: 'First line',
                bbox: { x0: 60, y0: 60, x1: 1080, y1: 90 },
                lines: [{ text: 'First line' }],
              },
              {
                confidence: 89,
                text: 'Second line',
                bbox: { x0: 62, y0: 98, x1: 1060, y1: 128 },
                lines: [{ text: 'Second line' }],
              },
            ],
          }],
        },
      }),
    }

    const components = await extractOcrTextComponents(fixture, worker)
    expect(components).toHaveLength(1)
    expect(components[0].lineCount).toBe(2)
    expect(components[0].wordCount).toBe(4)
    expect(components[0].box.height).toBeCloseTo(68 / 1200)
  })

  it('recovers a strong OCR headline that Gemini omitted without replacing Gemini semantics', () => {
    const vision = [{
      role: 'body' as const,
      text: "Here's the exact setup.",
      box: { x: 0.08, y: 0.81, width: 0.84, height: 0.06 },
      evidence: { source: 'vision_classification' as const, confidence: 0.96 },
    }]
    const ocr = [
      {
        role: 'headline' as const,
        text: "CHINA'S $12 GLM-5.3 IS MOCKING FABLE 5",
        box: { x: 0.09, y: 0.67, width: 0.83, height: 0.12 },
        evidence: { source: 'ocr_geometry' as const, confidence: 0.91 },
        lineCount: 2,
        wordCount: 7,
        textPresent: true,
      },
      {
        role: 'body' as const,
        text: '@SEBASTIANHARDY SAVE FOR LATER',
        box: { x: 0.07, y: 0.93, width: 0.86, height: 0.024 },
        evidence: { source: 'ocr_geometry' as const, confidence: 0.88 },
        lineCount: 1,
        wordCount: 4,
        textPresent: true,
      },
    ]

    const reconciled = reconcileOcrText(vision, ocr)
    expect(reconciled).toHaveLength(2)
    expect(reconciled.find((component) => component.role === 'headline')).toMatchObject({
      text: "CHINA'S $12 GLM-5.3 IS MOCKING FABLE 5",
      evidence: { source: 'ocr_geometry' },
    })
    expect(reconciled.find((component) => component.role === 'body')?.text)
      .toBe("Here's the exact setup.")
  })

  it('reclassifies a centred tall inset image with copy above it', () => {
    expect(inferSlideTypeFromGeometry('image_text_split', [
      {
        role: 'body',
        box: { x: 0.04, y: 0.07, width: 0.88, height: 0.06 },
        evidence: { source: 'ocr_geometry', confidence: 0.9 },
      },
      {
        role: 'media',
        box: { x: 0.13, y: 0.14, width: 0.74, height: 0.78 },
        evidence: { source: 'vision_classification', confidence: 0.95 },
      },
    ])).toBe('portrait_inset')
  })

  it('reclassifies a wide image ending above a lower text panel', () => {
    expect(inferSlideTypeFromGeometry('full_bleed_overlay', [
      {
        role: 'media',
        box: { x: 0, y: 0, width: 1, height: 0.66 },
        evidence: { source: 'reconciled', confidence: 0.9 },
      },
      {
        role: 'body',
        box: { x: 0.07, y: 0.72, width: 0.86, height: 0.2 },
        evidence: { source: 'reconciled', confidence: 0.9 },
      },
    ])).toBe('image_text_split')
  })

  it('keeps valid vision components when one optional component is malformed', () => {
    const parsed = parseVisionSlideAnalysis({
      slideType: 'figure',
      components: [
        {
          role: 'figure',
          box: { x: 0.07, y: 0.22, width: 0.86, height: 0.65 },
          confidence: 0.96,
        },
        {
          role: 'decoration',
        },
      ],
      warnings: [],
    })
    expect(parsed.components).toHaveLength(1)
    expect(parsed.components[0].role).toBe('figure')
    expect(parsed.warnings).toContain('invalid_components_dropped:1')
  })

  it('preserves exact visible words and the semantic slide class from Gemini', () => {
    const parsed = parseVisionSlideAnalysis({
      slideType: 'portrait_inset',
      slideClass: 'content',
      components: [{
        role: 'headline',
        box: { x: 0.1, y: 0.72, width: 0.8, height: 0.12 },
        confidence: 0.91,
        textPresent: true,
        text: 'Your Timeframe Is Killing Your Trades',
        wordCount: 6,
      }],
      warnings: [],
    })

    expect(parsed.slideClass).toBe('content')
    expect(parsed.components[0]).toMatchObject({
      text: 'Your Timeframe Is Killing Your Trades',
      wordCount: 6,
    })
  })

  it('preserves content entities and relationships independently from visual roles', () => {
    const parsed = parseVisionSlideAnalysis({
      slideType: 'cover',
      slideClass: 'cover',
      components: [
        {
          componentId: 'speaker_name',
          role: 'headline',
          box: { x: 0.07, y: 0.45, width: 0.25, height: 0.04 },
          confidence: 0.94,
          text: 'Habib Akiki',
          contentSemantic: {
            kind: 'person_name',
            intent: 'identify',
            entityType: 'person',
            canonicalValue: 'Habib Akiki',
            relations: [{ type: 'has_title', targetComponentId: 'speaker_title' }],
          },
        },
        {
          componentId: 'speaker_title',
          role: 'body',
          box: { x: 0.07, y: 0.5, width: 0.5, height: 0.03 },
          confidence: 0.9,
          text: 'Director of Research and Market Education',
          contentSemantic: {
            kind: 'job_title',
            intent: 'qualify',
            relations: [{ type: 'title_of', targetComponentId: 'speaker_name' }],
          },
        },
      ],
      warnings: [],
    })

    expect(parsed.components[0]).toMatchObject({
      role: 'headline',
      contentSemantic: {
        kind: 'person_name',
        entityType: 'person',
        relations: [{ type: 'has_title', targetComponentId: 'speaker_title' }],
      },
    })
    expect(parsed.components[1].contentSemantic?.kind).toBe('job_title')
  })

  it('keeps the visual component when optional content semantics are malformed', () => {
    const parsed = parseVisionSlideAnalysis({
      slideType: 'cover',
      components: [{
        role: 'headline',
        box: { x: 0.1, y: 0.1, width: 0.8, height: 0.1 },
        confidence: 0.9,
        text: 'Visible headline',
        contentSemantic: { kind: 'unsupported_kind' },
      }],
      warnings: [],
    })

    expect(parsed.components).toHaveLength(1)
    expect(parsed.components[0]).toMatchObject({ role: 'headline', text: 'Visible headline' })
    expect(parsed.components[0].contentSemantic).toBeUndefined()
  })

  it('keeps semantic date and photo-overlay evidence from vision', () => {
    const parsed = parseVisionSlideAnalysis({
      slideType: 'cover',
      components: [
        {
          role: 'pill', semantic: 'date_badge',
          box: { x: 0.05, y: 0.7, width: 0.18, height: 0.05 },
          confidence: 0.92, fillColor: '#c33436', opacity: 0.96,
          dateLocale: 'ms-MY', dateFormat: 'day_month_year',
        },
        {
          role: 'gradient', semantic: 'photo_overlay',
          box: { x: 0, y: 0, width: 1, height: 0.2 },
          confidence: 0.87, fillColor: '#f39a26', opacity: 0.55,
          gradientDirection: 'bottom_to_top',
        },
      ],
      warnings: [],
    })
    expect(parsed.components[0]).toMatchObject({
      semantic: 'date_badge', fillColor: '#c33436', dateLocale: 'ms-MY',
    })
    expect(parsed.components[1]).toMatchObject({
      semantic: 'photo_overlay', gradientDirection: 'bottom_to_top',
    })
  })
})
