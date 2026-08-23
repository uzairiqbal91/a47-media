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

describe('role-aware reference mapping', () => {
  const refUrl = (position: number) => `https://storage.example/ref-${position}.png`
  const slide = (position: number, role: string) => ({
    position,
    kind: 'body',
    headline: `Slide ${position}`,
    asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match' },
    styleArchetypeRole: role,
  })
  /** 7-position reference: cover, five middles (text_editorial), close_cta. */
  const profileFor = (roles: string[]) => ({
    slideArchetypes: Array.from(new Set(roles)).map((role) => ({ id: `arch-${role}`, role })),
    referenceSequence: roles.map((role, index) => ({
      position: index + 1,
      archetypeId: `arch-${role}`,
      slideClass: role === 'cover' ? 'cover' : role === 'close_cta' ? 'closing' : 'content',
    })),
  })
  const inputWith = (slides: unknown[], roles: string[]): CarouselRenderInput => ({
    ...input,
    styleProfile: profileFor(roles) as CarouselRenderInput['styleProfile'],
    slides: slides as CarouselRenderInput['slides'],
  })
  const layoutOf = (manifest: { entries: Array<{ role: string; position?: number }> }) =>
    manifest.entries.find((entry) => entry.role === 'layout')?.position

  it('7 refs → 5 slides: the closer anchors to the reference close_cta, never a middle', async () => {
    const roles = ['cover', 'text_editorial', 'text_editorial', 'text_editorial', 'text_editorial', 'text_editorial', 'close_cta']
    loadStyleUrlsMock.mockResolvedValue(roles.map((_, index) => refUrl(index + 1)))

    const manifests = await buildCarouselReferenceManifests({
      client: {} as never,
      input: inputWith([
        slide(1, 'cover'),
        slide(2, 'text_editorial'),
        slide(3, 'text_editorial'),
        slide(4, 'text_editorial'),
        slide(5, 'close_cta'),
      ], roles),
      styleReferenceAssetIds: roles.map((_, index) => `asset-${index + 1}`),
    })

    expect(layoutOf(manifests[0])).toBe(1)   // cover → reference cover
    expect(layoutOf(manifests[4])).toBe(7)   // closer → reference close_cta (was ref 5, a middle)
    expect([2, 3, 4, 5, 6]).toContain(layoutOf(manifests[1]))
    expect(layoutOf(manifests[1])).not.toBe(layoutOf(manifests[2])) // middles cycle, not repeat
  })

  it('1 partial ref → 7 slides: unanchored slides still receive the reference as style evidence', async () => {
    loadStyleUrlsMock.mockResolvedValue([refUrl(1)])
    const roles = ['cover']

    const manifests = await buildCarouselReferenceManifests({
      client: {} as never,
      input: inputWith(
        [slide(1, 'cover'), ...[2, 3, 4, 5, 6, 7].map((p) => slide(p, 'text_editorial'))],
        roles,
      ),
      styleReferenceAssetIds: ['asset-1'],
    })

    expect(layoutOf(manifests[0])).toBe(1)
    for (const manifest of manifests.slice(1)) {
      expect(manifest.entries.some((entry) => entry.role === 'layout')).toBe(false)
      expect(manifest.entries).toContainEqual(
        expect.objectContaining({ role: 'style', url: refUrl(1) }),
      )
    }
  })

  it('one content-style seed anchors one content slide and leaves the rest as derived style', async () => {
    loadStyleUrlsMock.mockResolvedValue([refUrl(1)])
    const profile = {
      ...profileFor(['text_editorial']),
      referenceKind: 'single_image_seed',
    }

    const manifests = await buildCarouselReferenceManifests({
      client: {} as never,
      input: {
        ...input,
        styleProfile: profile as CarouselRenderInput['styleProfile'],
        slides: [
          slide(1, 'cover'),
          slide(2, 'text_editorial'),
          slide(3, 'text_editorial'),
          slide(4, 'close_cta'),
        ] as CarouselRenderInput['slides'],
      },
      styleReferenceAssetIds: ['asset-1'],
    })

    expect(layoutOf(manifests[0])).toBeUndefined()
    expect(layoutOf(manifests[1])).toBe(1)
    expect(layoutOf(manifests[2])).toBeUndefined()
    expect(layoutOf(manifests[3])).toBeUndefined()
    expect(manifests[0].entries).toContainEqual(expect.objectContaining({ role: 'style', url: refUrl(1) }))
    expect(manifests[2].entries).toContainEqual(expect.objectContaining({ role: 'style', url: refUrl(1) }))
  })

  it('7 refs → 7 slides with matching roles keeps position mapping intact', async () => {
    const roles = ['cover', 'text_editorial', 'text_editorial', 'text_editorial', 'text_editorial', 'text_editorial', 'close_cta']
    loadStyleUrlsMock.mockResolvedValue(roles.map((_, index) => refUrl(index + 1)))

    const manifests = await buildCarouselReferenceManifests({
      client: {} as never,
      input: inputWith(roles.map((role, index) => slide(index + 1, role)), roles),
      styleReferenceAssetIds: roles.map((_, index) => `asset-${index + 1}`),
    })

    expect(manifests.map(layoutOf)).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it('no role information falls back to the original position mapping', async () => {
    loadStyleUrlsMock.mockResolvedValue([refUrl(1), refUrl(2)])

    const manifests = await buildCarouselReferenceManifests({
      client: {} as never,
      input: {
        ...input,
        slides: [slide(1, undefined as never), slide(2, undefined as never)] as CarouselRenderInput['slides'],
      },
      styleReferenceAssetIds: ['asset-1', 'asset-2'],
    })

    expect(layoutOf(manifests[0])).toBe(1)
    expect(layoutOf(manifests[1])).toBe(2)
    expect(manifests[0].entries).toContainEqual(expect.objectContaining({ role: 'style', url: refUrl(2) }))
  })
})

describe('raw reference mapping', () => {
  const refUrl = (position: number) => `https://storage.example/raw-${position}.png`
  const rawSlide = (position: number) => ({
    position,
    kind: position === 1 ? 'cover' : 'body',
    headline: `Slide ${position}`,
    resolvedImageUrl: `https://news.example/content-${position}.jpg`,
    asset: { assetType: 'real_photo', reasonCode: 'matched' },
  })

  it('uses one raw style seed on every target slide without requiring a style profile', async () => {
    loadStyleUrlsMock.mockResolvedValue([refUrl(1)])
    const manifests = await buildCarouselReferenceManifests({
      client: {} as never,
      input: {
        ...input,
        styleProfile: {} as CarouselRenderInput['styleProfile'],
        slides: [rawSlide(1), rawSlide(2), rawSlide(3)] as CarouselRenderInput['slides'],
      },
      styleReferenceAssetIds: ['asset-1'],
      mode: 'raw',
    })

    expect(manifests).toHaveLength(3)
    for (const [index, manifest] of manifests.entries()) {
      expect(manifest.entries[0]).toMatchObject({ role: 'style', position: 1, url: refUrl(1) })
      expect(manifest.entries[1]).toMatchObject({
        role: 'content',
        url: `https://news.example/content-${index + 1}.jpg`,
      })
      expect(manifest.entries.some((entry) => entry.role === 'layout')).toBe(false)
    }
  })

  it('samples first, middle, and last raw references when counts differ', async () => {
    loadStyleUrlsMock.mockResolvedValue(Array.from({ length: 7 }, (_, index) => refUrl(index + 1)))
    const manifests = await buildCarouselReferenceManifests({
      client: {} as never,
      input: {
        ...input,
        styleProfile: {} as CarouselRenderInput['styleProfile'],
        slides: [rawSlide(1), rawSlide(2), rawSlide(3)] as CarouselRenderInput['slides'],
      },
      styleReferenceAssetIds: Array.from({ length: 7 }, (_, index) => `asset-${index + 1}`),
      mode: 'raw',
    })

    expect(manifests.map((manifest) => manifest.entries[0]?.position)).toEqual([1, 4, 7])
  })
})
