import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CarouselRenderInput } from '@/lib/content/carousel-render-contract'

const loadStyleUrlsMock = vi.fn()

vi.mock('@/lib/content/carousel-style-profile', () => ({
  loadSelectedStyleReferenceUrls: (...args: unknown[]) => loadStyleUrlsMock(...args),
}))

import {
  buildCarouselReferenceManifests,
  carouselBrandIsolationReasonCodes,
} from '@/lib/content/carousel-reference-manifest'

const input: CarouselRenderInput = {
  runId: 'run-1',
  contentOutputId: 'output-1',
  width: 1080,
  height: 1350,
  theme: {
    background: '#000000',
    surface: '#111111',
    foreground: '#ffffff',
    muted: '#888888',
    accent: '#00aa88',
    headingFont: 'Inter',
    bodyFont: 'Inter',
    brandName: 'Example',
  },
  styleProfile: {} as CarouselRenderInput['styleProfile'],
  slides: [{
    position: 1,
    kind: 'cover',
    headline: 'Existing image should be reused',
    resolvedImageUrl: 'data:image/png;base64,AAAA',
    asset: {
      assetType: 'ai_fallback',
      reasonCode: 'no_semantic_image_match',
      sourceUrl: 'https://publisher.example/story-not-an-image',
    },
  }],
}

beforeEach(() => {
  vi.clearAllMocks()
  loadStyleUrlsMock.mockResolvedValue(['https://storage.example/layout.png'])
})

describe('carousel reference manifests', () => {
  it('requires template-brand review and never treats a template logo as an approved fallback', () => {
    expect(carouselBrandIsolationReasonCodes({
      version: 1,
      slidePosition: 1,
      entries: [{ role: 'layout', url: 'https://storage.example/layout.png' }],
    })).toEqual(['template_branding_review_required', 'workspace_logo_missing'])

    expect(carouselBrandIsolationReasonCodes({
      version: 1,
      slidePosition: 1,
      entries: [
        { role: 'layout', url: 'https://storage.example/layout.png' },
        { role: 'logo', url: 'https://storage.example/workspace-logo.png' },
      ],
    })).toEqual(['template_branding_review_required', 'workspace_logo_fidelity_review_required'])
  })

  it('uses the materialized existing real/AI asset instead of the article page URL', async () => {
    const [manifest] = await buildCarouselReferenceManifests({
      client: {} as never,
      input,
      styleReferenceAssetIds: ['layout-asset-1'],
      contentReferenceUrls: ['https://storage.example/existing-ai-content.png'],
    })

    expect(manifest.entries).toEqual([
      expect.objectContaining({ role: 'layout', url: 'https://storage.example/layout.png' }),
      expect.objectContaining({ role: 'content', url: 'https://storage.example/existing-ai-content.png' }),
    ])
    expect(manifest.entries.some((entry) => entry.url.includes('story-not-an-image'))).toBe(false)
  })
})
