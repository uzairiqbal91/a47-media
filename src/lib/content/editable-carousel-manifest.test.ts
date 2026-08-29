import { describe, expect, it } from 'vitest'
import {
  parseEditableCarouselManifest,
  parseEditableCarouselDocument,
  pixelBoxToNormalized,
  normalizedBoxToPixels,
  serializeEditableCarouselManifest,
} from './editable-carousel-manifest'

const manifest = {
  manifestVersion: 1 as const,
  revision: 1,
  canvas: { width: 1080, height: 1350, background: '#000' },
  provenance: { fixture: 'fixture.json', sourceVariantId: 'variant-1', sourceMethod: 'ai_reference' },
  elements: [{
    id: 'headline', name: 'Headline', type: 'text' as const,
    box: { x: 0.1, y: 0.7, width: 0.8, height: 0.2 }, zIndex: 1, locked: false,
    origin: 'operator' as const, warnings: [], text: 'Exact copy', spans: [], color: '#fff',
    fontFamily: 'Montserrat', fontSizePx: 64, fontWeight: 700, lineHeight: 1.1,
    align: 'left' as const, paddingPx: 0, borderRadiusPx: 0, maxLines: 3,
  }],
}

describe('editable carousel manifest', () => {
  it('validates and serializes a stable manifest', () => {
    const parsed = parseEditableCarouselManifest(manifest)
    expect(JSON.parse(serializeEditableCarouselManifest(parsed))).toEqual(parsed)
  })

  it('round trips normalized and pixel geometry', () => {
    const pixels = normalizedBoxToPixels(manifest.elements[0].box, manifest.canvas)
    expect(pixelBoxToNormalized(pixels, manifest.canvas)).toEqual(manifest.elements[0].box)
  })

  it('rejects duplicate ids and out-of-canvas boxes', () => {
    expect(() => parseEditableCarouselManifest({ ...manifest, elements: [...manifest.elements, manifest.elements[0]] })).toThrow(/Duplicate element id/)
    expect(() => parseEditableCarouselManifest({ ...manifest, elements: [{ ...manifest.elements[0], box: { x: 0.5, y: 0.7, width: 0.8, height: 0.2 } }] })).toThrow(/inside the canvas/)
  })

  it('accepts a stroke-only rectangle and rejects one with neither fill nor stroke', () => {
    const base = {
      id: 'pill', name: 'Date pill', type: 'rectangle' as const,
      box: { x: 0.08, y: 0.08, width: 0.28, height: 0.055 }, zIndex: 2, locked: false,
      origin: 'detected' as const, warnings: [], borderRadiusPx: 28,
    }
    expect(parseEditableCarouselManifest({
      ...manifest,
      elements: [{ ...base, strokeColor: '#e6bd32', strokeWidthPx: 3 }],
    }).elements[0]).toMatchObject({ strokeColor: '#e6bd32', strokeWidthPx: 3 })
    expect(() => parseEditableCarouselManifest({ ...manifest, elements: [base] }))
      .toThrow(/fill or a visible stroke/)
  })

  it('rejects downgrade reasons on a layered document', () => {
    expect(() => parseEditableCarouselDocument({
      documentVersion: 1,
      classification: 'layered',
      reasonCodes: ['clean_source_photo_missing'],
      warnings: [],
      slides: [manifest],
    })).toThrow(/cannot carry downgrade reason codes/)
  })
})
