import { describe, expect, it } from 'vitest'

import { DEFAULT_CAROUSEL_STYLE_PROFILE } from '@/lib/content/carousel-style-profile'
import { buildRawCarouselReferenceManifests } from '@/lib/content/carousel-reference-manifest'
import type { CarouselRenderInput } from '@/lib/content/carousel-render-contract'
import {
  assertReferenceVariableIsolation,
  carouselReferenceMatrixSchema,
  compareCarouselOcrCopy,
  normalizeAuditText,
} from '@/lib/content/eval/carousel-reference-matrix'

const input: CarouselRenderInput = {
  runId: 'audit', contentOutputId: 'audit', width: 1080, height: 1440,
  theme: {
    background: '#000000', surface: '#111111', foreground: '#ffffff', muted: '#999999',
    accent: '#00ff99', headingFont: 'Arial', bodyFont: 'Arial', brandName: 'Daman',
    brandMarkUrl: 'https://brand.test/logo.png',
  },
  styleProfile: DEFAULT_CAROUSEL_STYLE_PROFILE,
  slides: Array.from({ length: 5 }, (_, index) => ({
    position: index + 1,
    kind: index === 0 ? 'cover' as const : index === 4 ? 'close' as const : 'news' as const,
    headline: `Headline ${index + 1}`,
    resolvedImageUrl: `https://content.test/${index + 1}.png`,
    asset: { assetType: 'real_photo' as const, reasonCode: 'operator_source_primary_image' as const },
  })),
}

describe('carousel reference matrix', () => {
  it('uses the production raw sampler from first through last reference', () => {
    const manifests = buildRawCarouselReferenceManifests({
      input,
      styleReferences: [1, 2, 3].map((position) => ({
        url: `https://style.test/${position}.png`, sourceAssetId: `asset-${position}`,
      })),
    })
    expect(manifests.map((manifest) => manifest.entries[0]?.sourceAssetId)).toEqual([
      'asset-1', 'asset-2', 'asset-2', 'asset-3', 'asset-3',
    ])
    expect(manifests.every((manifest) => manifest.entries.map((entry) => entry.role).join(',') === 'style,content,logo')).toBe(true)
  })

  it('reports exact copy, missing numbers, and invented OCR tokens', () => {
    const expected = {
      headline: 'Revenue reached $3.6 billion',
      body: 'Free cash flow reached $1.1 billion.',
    }
    const pass = compareCarouselOcrCopy(expected, 'Revenue reached $3.6 billion\nFree cash flow reached $1.1 billion')
    expect(pass.status).toBe('pass')
    expect(pass.fields.body.numberTokensPreserved).toBe(true)

    const mismatch = compareCarouselOcrCopy(expected, 'Revenue reached $3.6 billion\nFree cash flow improved dramatically')
    expect(mismatch.status).toBe('mismatch')
    expect(mismatch.fields.body.numberTokensPreserved).toBe(false)
    expect(mismatch.unexpectedTokens).toContain('dramatically')
  })

  it('normalizes punctuation without erasing financial symbols', () => {
    expect(normalizeAuditText('GAAP — $3.6B; up 34%.')).toBe('gaap - $3 6b up 34%')
  })

  it('validates probe positions and fingerprints only frozen inputs', () => {
    const base = {
      version: 1 as const,
      name: 'Matrix',
      workspaceId: 'cca82c6b-ecfd-4717-876c-9dd1c582377a',
      news: {
        title: 'Title', publishedAt: '2026-07-29T00:00:00.000Z', articleSnapshot: 'Article',
        sources: [{ name: 'SEC', url: 'https://sec.gov/test' }],
        selectedAngle: 'Angle', storyboardSnapshot: 'Storyboard',
      },
      slides: [
        { position: 1, kind: 'cover' as const, headline: 'One' },
        { position: 2, kind: 'close' as const, headline: 'Two' },
      ],
      probePositions: [1, 2],
      cases: [{ id: 'a', label: 'A', category: 'same_brand' as const, references: { type: 'none' as const } }],
    }
    const first = carouselReferenceMatrixSchema.parse(base)
    const second = carouselReferenceMatrixSchema.parse({
      ...base,
      cases: [{ id: 'b', label: 'B', category: 'external_profile', references: { type: 'urls', urls: ['https://example.com/ref.png'] } }],
    })
    expect(assertReferenceVariableIsolation(first).frozenFingerprint)
      .toBe(assertReferenceVariableIsolation(second).frozenFingerprint)
    expect(() => carouselReferenceMatrixSchema.parse({ ...base, probePositions: [3] })).toThrow()
  })
})
