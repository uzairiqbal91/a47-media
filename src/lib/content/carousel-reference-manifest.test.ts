import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fitLogoInBoxPx, fitLogoInNormalizedBox } from '@/lib/content/carousel-safe-areas'
import type { CarouselRenderInput } from '@/lib/content/carousel-render-contract'

const loadStyleUrlsMock = vi.fn()
const loadStyleReferencesOverride = vi.fn()

vi.mock('@/lib/content/carousel-style-profile', async (orig) => {
  const actual = await orig<typeof import('@/lib/content/carousel-style-profile')>()
  return {
    referenceSetContentOrdinal: actual.referenceSetContentOrdinal,
    loadSelectedStyleReferenceUrls: (...args: unknown[]) => loadStyleUrlsMock(...args),
    // ENG-2238 — the manifest loads ids with the URLs; the mock's URLs pair with the selection in order.
    loadSelectedStyleReferences: async (ids: string[], ...rest: unknown[]) =>
      (await loadStyleReferencesOverride(ids, ...rest))
        ?? ((await loadStyleUrlsMock(ids, ...rest)) as string[]).map((url, index) => ({ id: ids[index], url })),
  }
})

import {
  buildCarouselReferenceManifests,
  buildRawCarouselReferenceManifests,
  carouselBrandIsolationReasonCodes,
  fitStyleMarksToLogo,
  sanitizeCarouselReferenceManifest,
  withOperatorLogoStamped,
  withBrandLogoStamped,
  withStyleLogoPlacement,
} from '@/lib/content/carousel-reference-manifest'

const input: CarouselRenderInput = {
  runId: 'run-1',
  contentOutputId: 'output-1',
  width: 1080,
  height: 1440,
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

describe('ENG-803 — a logo the brand placed is stamped, not painted', () => {
  const withLogo = (logoPlacement: CarouselRenderInput['theme']['logoPlacement']): CarouselRenderInput => ({
    ...input,
    theme: { ...input.theme, brandMarkUrl: 'https://storage.example/workspace-logo.png', logoPlacement },
  })

  it('keeps the LOGO reference when no placement is set — today\'s behaviour', async () => {
    const [manifest] = await buildCarouselReferenceManifests({ client: {} as never, input: withLogo(null), styleReferenceAssetIds: ['layout-asset-1'] })
    expect(manifest.entries.some((entry) => entry.role === 'logo')).toBe(true)
    expect(manifest.logoStamped).toBeUndefined()
    expect(carouselBrandIsolationReasonCodes(manifest)).toContain('workspace_logo_fidelity_review_required')
  })

  it('drops the LOGO reference and marks the manifest stamped, on BOTH builders', async () => {
    const placed = withLogo({ position: 'bottom-left', size: 'small' })
    for (const mode of [undefined, 'raw'] as const) {
      const [manifest] = await buildCarouselReferenceManifests({ client: {} as never, input: placed, styleReferenceAssetIds: ['layout-asset-1'], mode })
      expect(manifest.entries.some((entry) => entry.role === 'logo')).toBe(false)
      expect(manifest.logoStamped).toBe(true)
      expect(carouselBrandIsolationReasonCodes(manifest)).toEqual(expect.arrayContaining(['workspace_logo_stamped']))
      expect(carouselBrandIsolationReasonCodes(manifest)).not.toContain('workspace_logo_missing')
      expect(sanitizeCarouselReferenceManifest(manifest)).toMatchObject({ logo_stamped: true })
    }
  })

  it('a placement with no logo uploaded stamps nothing and says the logo is missing', async () => {
    const [manifest] = await buildCarouselReferenceManifests({
      client: {} as never,
      input: { ...input, theme: { ...input.theme, logoPlacement: { position: 'bottom-left', size: 'small' } } },
      styleReferenceAssetIds: ['layout-asset-1'],
    })
    expect(manifest.logoStamped).toBeUndefined()
    expect(carouselBrandIsolationReasonCodes(manifest)).toContain('workspace_logo_missing')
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

  it('ENG-609 — a brand end card against a deck with no classified closer borrows the LAST slide', async () => {
    // Five content-only references: no close_cta role, no closing class. Position matching would
    // hand slide 2 reference 2; the decision is cover → the card, last → the end card.
    const roles = ['cover', 'text_editorial', 'text_editorial', 'text_editorial', 'text_editorial']
    loadStyleUrlsMock.mockResolvedValue(roles.map((_, index) => refUrl(index + 1)))

    const manifests = await buildCarouselReferenceManifests({
      client: {} as never,
      input: inputWith([slide(1, 'cover'), slide(2, 'close_cta')], roles),
      styleReferenceAssetIds: roles.map((_, index) => `asset-${index + 1}`),
    })

    expect(layoutOf(manifests[0])).toBe(1)
    expect(layoutOf(manifests[1])).toBe(5)
    // No photograph rides along on the end card: its pixels are the closer's layout and the logo.
    expect(manifests[1].entries.some((entry) => entry.role === 'content')).toBe(false)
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

  it('ENG-2238 — a style picture that failed to load never lends its id to the next one', async () => {
    // asset-2 failed to load: 2 of 3 came back.
    loadStyleReferencesOverride.mockResolvedValueOnce([{ id: 'asset-1', url: refUrl(1) }, { id: 'asset-3', url: refUrl(3) }])
    const manifests = await buildCarouselReferenceManifests({
      client: {} as never,
      input: {
        ...input,
        styleProfile: {} as CarouselRenderInput['styleProfile'],
        slides: [rawSlide(1), rawSlide(2)] as CarouselRenderInput['slides'],
      },
      styleReferenceAssetIds: ['asset-1', 'asset-2', 'asset-3'],
      mode: 'raw',
    })
    const named = manifests.flatMap((manifest) => manifest.entries)
      .filter((entry) => entry.role === 'style')
      .map((entry) => [entry.url, (entry as { sourceAssetId?: string }).sourceAssetId])
    expect(named).toContainEqual([refUrl(3), 'asset-3'])
    expect(named.some(([, id]) => id === 'asset-2')).toBe(false)
  })

  it('ENG-2238 — pre-signed URLs are named by the ids signed with them', async () => {
    const manifests = await buildCarouselReferenceManifests({
      client: {} as never,
      input: {
        ...input,
        // The profile counted different pictures; the ids signed with the URLs win.
        styleProfile: { referencePositionAssetIds: ['asset-1', 'asset-2'] } as unknown as CarouselRenderInput['styleProfile'],
        slides: [rawSlide(1), rawSlide(2)] as CarouselRenderInput['slides'],
      },
      styleReferenceAssetIds: ['asset-1', 'asset-2', 'asset-3'],
      signedStyleReferenceUrls: [refUrl(1), refUrl(3)],
      signedStyleReferenceIds: ['asset-1', 'asset-3'],
      mode: 'raw',
    })
    const named = manifests.flatMap((manifest) => manifest.entries)
      .filter((entry) => entry.role === 'style')
      .map((entry) => [entry.url, (entry as { sourceAssetId?: string }).sourceAssetId])
    expect(named).toContainEqual([refUrl(3), 'asset-3'])
    expect(named.some(([, id]) => id === 'asset-2')).toBe(false)
  })

  it('ENG-2238 — pre-signed URLs that came back short name no asset id at all', async () => {
    const manifests = await buildCarouselReferenceManifests({
      client: {} as never,
      input: {
        ...input,
        styleProfile: {} as CarouselRenderInput['styleProfile'],
        slides: [rawSlide(1)] as CarouselRenderInput['slides'],
      },
      styleReferenceAssetIds: ['asset-1', 'asset-2'],
      signedStyleReferenceUrls: [refUrl(2)],
      mode: 'raw',
    })
    const style = manifests[0].entries.find((entry) => entry.role === 'style') as { sourceAssetId?: string } | undefined
    expect(style).toBeDefined()
    expect(style?.sourceAssetId).toBeUndefined()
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

  it('ENG-785 — a reference SET routes by role: cover → its Cover, closer → its Ending, the middle rotates 1, 2, 3, 1, 2', async () => {
    // Set of five: Cover, three middle slides, Ending.
    loadStyleUrlsMock.mockResolvedValue(Array.from({ length: 5 }, (_, index) => refUrl(index + 1)))
    const setProfile = {
      referenceKind: 'reference_set',
      referenceSequence: [
        { position: 1, archetypeId: 'cover', slideClass: 'cover' },
        { position: 2, archetypeId: 'text-editorial', slideClass: 'content' },
        { position: 3, archetypeId: 'photo-explainer', slideClass: 'content' },
        { position: 4, archetypeId: 'text-editorial', slideClass: 'content' },
        { position: 5, archetypeId: 'close-cta', slideClass: 'closing' },
      ],
    } as unknown as CarouselRenderInput['styleProfile']
    const sevenSlides = [1, 2, 3, 4, 5, 6, 7].map((position) => ({
      ...rawSlide(position),
      kind: position === 1 ? 'cover' : position === 7 ? 'close' : 'news',
    })) as CarouselRenderInput['slides']
    const manifests = await buildCarouselReferenceManifests({
      client: {} as never,
      input: { ...input, styleProfile: setProfile, slides: sevenSlides },
      styleReferenceAssetIds: Array.from({ length: 5 }, (_, index) => `asset-${index + 1}`),
      mode: 'raw',
    })
    expect(manifests.map((manifest) => manifest.entries[0]?.position)).toEqual([1, 2, 3, 4, 2, 3, 5])
    expect(manifests.every((manifest) => manifest.entries[0]?.role === 'style')).toBe(true)
  })

  it('ENG-785 — a set with no Cover or Ending still hands the ends a middle slide, never nothing', async () => {
    loadStyleUrlsMock.mockResolvedValue([refUrl(1), refUrl(2)])
    const setProfile = {
      referenceKind: 'reference_set',
      referenceSequence: [
        { position: 1, archetypeId: 'text-editorial', slideClass: 'content' },
        { position: 2, archetypeId: 'text-editorial', slideClass: 'content' },
      ],
    } as unknown as CarouselRenderInput['styleProfile']
    const slides = [1, 2, 3, 4].map((position) => ({ ...rawSlide(position), kind: position === 1 ? 'cover' : position === 4 ? 'close' : 'news' })) as CarouselRenderInput['slides']
    const manifests = await buildCarouselReferenceManifests({
      client: {} as never,
      input: { ...input, styleProfile: setProfile, slides },
      styleReferenceAssetIds: ['asset-1', 'asset-2'],
      mode: 'raw',
    })
    // cover (position 1) → ordinal 0 → ref 1; middles 2, 3 → refs 1, 2; closer (position 4) → ordinal 2 % 2 = 0 → ref 1
    expect(manifests.map((manifest) => manifest.entries[0]?.position)).toEqual([1, 1, 2, 1])
  })

  describe('ENG-995 — an end card is drawn in the deck\'s own look', () => {
    const fourSlides = (endCard: boolean) => [1, 2, 3, 4].map((position) => ({
      ...rawSlide(position),
      kind: position === 1 ? 'cover' : position === 4 ? 'close' : 'news',
      ...(position === 4 ? { styleArchetypeRole: 'close_cta', ...(endCard ? { endCard: true } : {}) } : {}),
    })) as CarouselRenderInput['slides']
    const route = async (sequence: Array<{ position: number; slideClass: string }>, endCard: boolean) => {
      loadStyleUrlsMock.mockResolvedValue(sequence.map((entry) => refUrl(entry.position)))
      return buildCarouselReferenceManifests({
        client: {} as never,
        input: {
          ...input,
          styleProfile: { referenceKind: 'reference_set', referenceSequence: sequence.map((entry) => ({ ...entry, archetypeId: 'text-editorial' })) } as unknown as CarouselRenderInput['styleProfile'],
          slides: fourSlides(endCard),
        },
        styleReferenceAssetIds: sequence.map((entry) => `asset-${entry.position}`),
        mode: 'raw',
      })
    }
    const noEnding = [
      { position: 1, slideClass: 'cover' },
      { position: 2, slideClass: 'content' },
      { position: 3, slideClass: 'content' },
    ]

    it('a set with no Ending paints its end card from the set\'s Cover, never a middle slide', async () => {
      const manifests = await route(noEnding, true)
      expect(manifests.map((manifest) => manifest.entries[0]?.position)).toEqual([1, 2, 3, 1])
      expect(manifests[3].endCard).toBe('cover')
      expect(manifests.slice(0, 3).every((manifest) => manifest.endCard === undefined)).toBe(true)
    })

    it('a set with its own Ending keeps it, as before', async () => {
      const manifests = await route([...noEnding, { position: 4, slideClass: 'closing' }], true)
      expect(manifests.map((manifest) => manifest.entries[0]?.position)).toEqual([1, 2, 3, 4])
      expect(manifests[3].endCard).toBe('set_ending')
    })

    it('a story slide in the last place keeps the middle rotation: only a call to action takes the cover', async () => {
      const manifests = await route(noEnding, false)
      expect(manifests.map((manifest) => manifest.entries[0]?.position)).toEqual([1, 2, 3, 2])
      expect(manifests[3].endCard).toBeUndefined()
    })
  })
})

describe("an operator's attachment REPLACES the workspace's configured style references", () => {
  /**
   * The gap this closes, verified on staging 2026-08-30 (run 9a5ec636): the run carried the
   * attachment, `client-image-branding` logged "1 ad-hoc reference(s) LEAD", and every slide still
   * anchored to the brand's own style assets — because the per-slide anchors are built HERE, from
   * `styleReferenceAssetIds`, and an attachment can never appear among them: it is a transient
   * storage path, not a `brand_kit_assets` row. Eight of nine slides came out on-brand.
   *
   * So the rule is replacement, not blending. "Any reference attachment must supersede whatever is
   * preset on the brand settings" (Andre, 2026-08-30).
   */
  const ATT = 'https://signed.example/attachment.png'

  it('anchors slides on the attachment and never loads the configured style refs at all', async () => {
    const manifests = await buildCarouselReferenceManifests({
      client: {} as never,
      input,
      styleReferenceAssetIds: ['brand-asset-1', 'brand-asset-2'],
      adHocStyleReferenceUrls: [ATT],
    })
    const urls = manifests[0].entries.map((e) => e.url)
    expect(urls).toContain(ATT)
    // Not merely first — the brand's style loader must not even be consulted.
    expect(loadStyleUrlsMock).not.toHaveBeenCalled()
  })

  it('does not label the attachment with a brand asset id', async () => {
    // `sourceAssetId` is provenance. Borrowing `brand-asset-1` for an operator upload would
    // misattribute every downstream record to a brand-kit row that had no part in the render.
    const manifests = await buildCarouselReferenceManifests({
      client: {} as never,
      input,
      styleReferenceAssetIds: ['brand-asset-1', 'brand-asset-2'],
      adHocStyleReferenceUrls: [ATT],
    })
    for (const entry of manifests[0].entries.filter((e) => e.url === ATT)) {
      expect(entry.sourceAssetId).toBeUndefined()
    }
  })

  it('with NO attachment the configured style references are used exactly as before', async () => {
    loadStyleUrlsMock.mockResolvedValueOnce(['https://signed.example/brand-1.png'])
    const manifests = await buildCarouselReferenceManifests({
      client: {} as never,
      input,
      styleReferenceAssetIds: ['brand-asset-1'],
    })
    expect(loadStyleUrlsMock).toHaveBeenCalledWith(['brand-asset-1'], {})
    expect(manifests[0].entries.map((e) => e.url)).toContain('https://signed.example/brand-1.png')
  })

  it('an empty attachment list is treated as no attachment, not as "no style"', async () => {
    loadStyleUrlsMock.mockResolvedValueOnce(['https://signed.example/brand-1.png'])
    await buildCarouselReferenceManifests({
      client: {} as never,
      input,
      styleReferenceAssetIds: ['brand-asset-1'],
      adHocStyleReferenceUrls: [],
    })
    expect(loadStyleUrlsMock).toHaveBeenCalled()
  })
})

describe('every slide anchors on the attachment, not just the first', () => {
  /**
   * Verified on staging run 76b2a0d1: slide 1 reproduced the attached reference faithfully and
   * slides 2 and 3 drifted into a generic editorial look. The distribution was
   *   slide1=[layout] slide2..5=[style]
   * because the role/class matching keys on metadata only the brand's own reference deck carries,
   * so an attachment fell through to `styleUrls[index]` — which exists only at index 0 when one
   * image was attached. Slide 1 got the strong anchor; the rest got a hint and improvised.
   */
  const slidesFor = (n: number) => [...Array(n)].map((_, i) => ({
    position: i + 1,
    kind: i === 0 ? 'cover' : i === n - 1 ? 'close' : 'middle',
    headline: `H${i + 1}`,
    asset: { assetType: 'ai_fallback', reasonCode: 'no_semantic_image_match' },
  }))
  const inputFor = (n: number) => ({
    runId: 'r', contentOutputId: 'o', width: 1080, height: 1350,
    theme: { background: '#000', surface: '#111', foreground: '#fff', muted: '#888', accent: '#0a8', headingFont: 'I', bodyFont: 'I', brandName: 'X' },
    styleProfile: {} as never,
    slides: slidesFor(n),
  })

  const layoutUrls = (m: Awaited<ReturnType<typeof buildCarouselReferenceManifests>>) =>
    m.map((slide) => slide.entries.find((e) => e.role === 'layout')?.url)

  it('one attachment becomes the layout anchor for all five slides', async () => {
    const manifests = await buildCarouselReferenceManifests({
      client: {} as never,
      input: inputFor(5) as never,
      styleReferenceAssetIds: [],
      adHocStyleReferenceUrls: ['ATT'],
    })
    expect(layoutUrls(manifests)).toEqual(['ATT', 'ATT', 'ATT', 'ATT', 'ATT'])
  })

  it('several attachments cycle across the slides rather than stopping at the first', async () => {
    const manifests = await buildCarouselReferenceManifests({
      client: {} as never,
      input: inputFor(5) as never,
      styleReferenceAssetIds: [],
      adHocStyleReferenceUrls: ['A', 'B'],
    })
    expect(layoutUrls(manifests)).toEqual(['A', 'B', 'A', 'B', 'A'])
  })

  it('no attachment leaves the brand deck role-matching exactly as it was', async () => {
    loadStyleUrlsMock.mockResolvedValueOnce(['BRAND-1'])
    const manifests = await buildCarouselReferenceManifests({
      client: {} as never,
      input: inputFor(3) as never,
      styleReferenceAssetIds: ['brand-asset-1'],
    })
    // Only the index-0 slide anchors, as before — this branch is untouched.
    expect(layoutUrls(manifests)).toEqual(['BRAND-1', undefined, undefined])
  })
})

/**
 * Staging, 29 Sep (Torchlight 10, Design 3) — the workspace logo was painted large and centred on
 * every slide; the set shows a small masthead on its cover only.
 */
describe('the painted logo follows each slide\'s own STYLE reference', () => {
  const LOGO = 'https://storage.example/torch.png'
  const masthead = { box: { x: 0.339, y: 0.645, width: 0.315, height: 0.055 }, confidence: 0.95 }
  const layout = (logoSlot?: typeof masthead) => ({ source: 'reconciled_component_analysis', confidence: 0.9, warnings: [], ...(logoSlot ? { logoSlot } : {}) })
  const deck = (layouts: Array<ReturnType<typeof layout> | undefined>, theme: Record<string, unknown> = { brandMarkUrl: LOGO }) => ({
    ...input,
    theme: { ...input.theme, ...theme },
    styleProfile: {
      referenceKind: 'reference_set',
      referenceSequence: layouts.map((entry, index) => ({ position: index + 1, archetypeId: 'a', slideClass: index === 0 ? 'cover' : 'content', ...(entry ? { layout: entry } : {}) })),
    },
    slides: layouts.map((_, index) => ({ ...input.slides[0], position: index + 1, kind: index === 0 ? 'cover' : 'body', resolvedImageUrl: undefined })),
  }) as unknown as CarouselRenderInput
  const styles = (count: number) => Array.from({ length: count }, (_, index) => ({ url: `https://storage.example/style-${index + 1}.png` }))
  const placed = (target: CarouselRenderInput, count: number) =>
    withStyleLogoPlacement(buildRawCarouselReferenceManifests({ input: target, styleReferences: styles(count) }), target)

  it('the cover shows a masthead and the middle slides none: the cover keeps the LOGO there, the others carry none', () => {
    const [cover, second, third] = placed(deck([layout(masthead), layout(), layout()]), 3)
    expect(cover.logo).toEqual({ placement: 'style_mark', box: masthead.box })
    expect(cover.entries.map((entry) => entry.role)).toEqual(['style', 'logo'])
    for (const slide of [second, third]) {
      expect(slide.logo).toEqual({ placement: 'none' })
      expect(slide.entries.map((entry) => entry.role)).toEqual(['style'])
      expect(carouselBrandIsolationReasonCodes(slide)).toEqual(['template_branding_review_required', 'workspace_logo_omitted_by_style'])
      expect(sanitizeCarouselReferenceManifest(slide)).toMatchObject({ logo_placement: 'none' })
    }
    expect(carouselBrandIsolationReasonCodes(cover)).toEqual(['template_branding_review_required', 'workspace_logo_fidelity_review_required'])
  })

  it('review round 1 — decided per piece: a mark only on a reference this piece does not use never takes the logo off every slide', () => {
    // An 8-reference set with its only mark on reference 4; a 3-slide piece is painted from 1, 2 and 3.
    const set = deck([layout(), layout(), layout(), layout(masthead), layout(), layout(), layout(), layout()])
    const threeSlides = { ...set, slides: set.slides.slice(0, 3) } as CarouselRenderInput
    const manifests = withStyleLogoPlacement(buildRawCarouselReferenceManifests({ input: threeSlides, styleReferences: styles(3) }), threeSlides)
    expect(manifests.map((manifest) => manifest.logo?.placement)).toEqual(['corner', 'corner', 'corner'])
    expect(manifests.every((manifest) => manifest.entries.some((entry) => entry.role === 'logo'))).toBe(true)
    // Never zero logos: whenever the piece's references show a mark, the slide on that reference keeps it.
    for (const piece of [placed(deck([layout(), layout(masthead), layout()]), 3), placed(deck([layout(masthead), layout()]), 2)]) {
      expect(piece.filter((manifest) => manifest.entries.some((entry) => entry.role === 'logo')).length).toBeGreaterThan(0)
    }
  })

  it('a set that shows no mark anywhere keeps the LOGO on every slide as a small corner mark', () => {
    for (const slide of placed(deck([layout(), layout()]), 2)) {
      expect(slide.logo).toEqual({ placement: 'corner', box: { x: 0.82, y: 0.04, width: 0.14, height: 0.12 } })
      expect(slide.entries.map((entry) => entry.role)).toContain('logo')
    }
  })

  it('leaves alone a stamped logo (the brand placed it, ENG-803), a brand with no mark, and a set measured with no layouts', () => {
    const stamped = placed(deck([layout(masthead), layout()], { brandMarkUrl: LOGO, logoPlacement: { position: 'top-left', size: 'small' } }), 2)
    expect(stamped.every((slide) => slide.logoStamped && !slide.logo)).toBe(true)
    const noMark = placed(deck([layout(masthead), layout()], { brandMarkUrl: undefined }), 2)
    expect(noMark.every((slide) => !slide.logo && !slide.entries.some((entry) => entry.role === 'logo'))).toBe(true)
    const unmeasured = deck([undefined, undefined])
    const raw = buildRawCarouselReferenceManifests({ input: unmeasured, styleReferences: styles(2) })
    expect(withStyleLogoPlacement(raw, unmeasured)).toEqual(raw)
    // One reference of a marked set was never measured: its slide keeps the logo as before.
    const [, partly] = placed(deck([layout(masthead), undefined]), 2)
    expect(partly.logo).toBeUndefined()
    expect(partly.entries.map((entry) => entry.role)).toContain('logo')
  })

  describe('ENG-1501 — the brand kit\'s own logo is stamped where the style shows a logo, never painted', () => {
    it('the masthead slide is stamped in the mark box and the painter never gets the file; a slide whose style shows none stays without one', () => {
      const target = deck([layout(masthead), layout()])
      const [cover, second] = withBrandLogoStamped(placed(target, 2), target.theme)
      expect(cover).toMatchObject({ logoStamped: true, logo: { placement: 'style_mark', box: masthead.box } })
      expect(cover.operatorLogo).toBeUndefined()
      expect(cover.entries.map((entry) => entry.role)).toEqual(['style'])
      expect(carouselBrandIsolationReasonCodes(cover)).toContain('workspace_logo_stamped')
      expect(second.logoStamped).toBeUndefined()
      expect(second.logo).toEqual({ placement: 'none' })
    })

    it('a set with no mark (and one never measured): every slide stamped in the corner', () => {
      for (const target of [deck([layout(), layout()]), deck([undefined, undefined])]) {
        for (const slide of withBrandLogoStamped(placed(target, 2), target.theme)) {
          expect(slide).toMatchObject({ logoStamped: true, logo: { placement: 'corner', box: { x: 0.82, y: 0.04, width: 0.14, height: 0.12 } } })
          expect(slide.entries.some((entry) => entry.role === 'logo')).toBe(false)
        }
      }
    })

    it('the brand\'s own placement is left as it is, a brand with no mark is untouched, and an attached logo still names itself', () => {
      const byBrand = deck([layout(masthead), layout()], { brandMarkUrl: LOGO, logoPlacement: { position: 'top-left', size: 'small' } })
      expect(withBrandLogoStamped(placed(byBrand, 2), byBrand.theme)).toEqual(placed(byBrand, 2))
      const noMark = deck([layout(masthead), layout()], { brandMarkUrl: undefined })
      expect(withBrandLogoStamped(placed(noMark, 2), noMark.theme)).toEqual(placed(noMark, 2))
      const attached = deck([layout(masthead), layout()], { brandMarkUrl: LOGO, operatorLogo: true })
      const [cover] = withOperatorLogoStamped(withBrandLogoStamped(placed(attached, 2), attached.theme), attached.theme)
      expect(cover).toMatchObject({ logoStamped: true, operatorLogo: true, logo: { placement: 'style_mark' } })
    })
  })

  describe('ENG-979 — a logo the operator attached is stamped where the style shows a logo, never painted', () => {
    const operator = { brandMarkUrl: LOGO, operatorLogo: true }
    const stampOperator = (target: CarouselRenderInput, count: number) => withOperatorLogoStamped(placed(target, count), target.theme)

    it('the masthead slide is stamped in the mark box, the painter never gets the file, and a slide whose style shows no mark stays without one', () => {
      const [cover, second] = stampOperator(deck([layout(masthead), layout()], operator), 2)
      expect(cover).toMatchObject({ logoStamped: true, operatorLogo: true, logo: { placement: 'style_mark', box: masthead.box } })
      expect(cover.entries.map((entry) => entry.role)).toEqual(['style'])
      expect(carouselBrandIsolationReasonCodes(cover)).toContain('workspace_logo_stamped')
      expect(sanitizeCarouselReferenceManifest(cover)).toMatchObject({ logo_stamped: true, operator_logo: true, logo_placement: 'style_mark' })
      expect(second.logoStamped).toBeUndefined()
      expect(second.logo).toEqual({ placement: 'none' })
    })

    it('a set with no mark: every slide stamped in the corner; a set never measured: the corner default', () => {
      for (const slide of stampOperator(deck([layout(), layout()], operator), 2)) {
        expect(slide).toMatchObject({ logoStamped: true, operatorLogo: true, logo: { placement: 'corner' } })
        expect(slide.entries.some((entry) => entry.role === 'logo')).toBe(false)
      }
      for (const slide of stampOperator(deck([undefined, undefined], operator), 2)) {
        expect(slide).toMatchObject({ logoStamped: true, logo: { placement: 'corner', box: { x: 0.82, y: 0.04, width: 0.14, height: 0.12 } } })
      }
    })

    it('the brand\'s own placement keeps stamping every slide (only the file is the operator\'s); the brand kit\'s own mark is untouched', () => {
      const placedByBrand = stampOperator(deck([layout(masthead), layout()], { ...operator, logoPlacement: { position: 'top-left', size: 'small' } }), 2)
      expect(placedByBrand.every((slide) => slide.logoStamped && slide.operatorLogo && !slide.logo)).toBe(true)
      const brandKit = deck([layout(masthead), layout()])
      expect(withOperatorLogoStamped(placed(brandKit, 2), brandKit.theme)).toEqual(placed(brandKit, 2))
    })
  })
})

describe('ENG-891 (staging run 51373c39) — the brand\'s mark fitted into a masthead slot at its own proportions', () => {
  const slide = { width: 1080, height: 1350 }
  // Design 3's masthead: 0.316 x 0.062 of the slide, 341 x 84 px, centred.
  const masthead = { x: 0.342, y: 0.646, width: 0.316, height: 0.062 }
  const px = (box: { x: number; y: number; width: number; height: number }) => ({ x: Math.round(box.x * 1080), y: Math.round(box.y * 1350), w: Math.round(box.width * 1080), h: Math.round(box.height * 1350) })

  it('a stacked (tall) mark is set to the slot\'s HEIGHT, never its width, centred in the slot as the stamp centres it', () => {
    const fitted = fitLogoInNormalizedBox(masthead, 0.8, slide)
    expect(px(fitted)).toMatchObject({ h: 84, w: 67 })
    expect(fitted.y).toBeCloseTo(masthead.y, 3)
    expect(fitted.x + fitted.width / 2).toBeCloseTo(masthead.x + masthead.width / 2, 2)
  })

  it('a wide wordmark is set to the slot\'s width, centred in its height; an unreadable aspect leaves the slot', () => {
    const wide = fitLogoInNormalizedBox(masthead, 8, slide)
    expect(px(wide)).toMatchObject({ w: 341, h: 43 })
    expect(wide.y + wide.height / 2).toBeCloseTo(masthead.y + masthead.height / 2, 2)
    expect(fitLogoInNormalizedBox(masthead, 0, slide)).toEqual(masthead)
  })

  it('review, round 1 — ONE fit: the painted slot is exactly where the stamp and the template put the same mark', () => {
    const slot = { left: Math.round(masthead.x * 1080), top: Math.round(masthead.y * 1350), width: Math.round(masthead.width * 1080), height: Math.round(masthead.height * 1350) }
    for (const aspect of [0.5, 1.116, 3, 12]) {
      const stamped = fitLogoInBoxPx(slot, aspect)
      const painted = fitLogoInNormalizedBox(masthead, aspect, slide)
      expect(Math.abs(Math.round(painted.x * 1080) - stamped.left)).toBeLessThanOrEqual(1)
      expect(Math.abs(Math.round(painted.width * 1080) - stamped.width)).toBeLessThanOrEqual(1)
      expect(Math.abs(Math.round(painted.height * 1350) - stamped.height)).toBeLessThanOrEqual(1)
    }
  })

  it('fits only style-mark placements', () => {
    const manifests = [
      { version: 1 as const, slidePosition: 1, entries: [], logo: { placement: 'style_mark' as const, box: masthead } },
      { version: 1 as const, slidePosition: 2, entries: [], logo: { placement: 'corner' as const, box: masthead } },
      { version: 1 as const, slidePosition: 3, entries: [], logo: { placement: 'none' as const } },
    ]
    const fitted = fitStyleMarksToLogo(manifests, 0.8, slide)
    expect(fitted[0].logo).toEqual({ placement: 'style_mark', box: fitLogoInNormalizedBox(masthead, 0.8, slide) })
    expect(fitted.slice(1)).toEqual(manifests.slice(1))
  })
})

describe('ENG-1081 — a complete deck stretched past its length is painted by role', () => {
  it('7 slides from a 4-slide complete style: only the last slide draws the closer', () => {
    const styleProfile = {
      referenceKind: 'complete_carousel',
      referenceSequence: [
        { position: 1, archetypeId: 'cover', slideClass: 'cover' },
        { position: 2, archetypeId: 'text-editorial', slideClass: 'content' },
        { position: 3, archetypeId: 'photo-explainer', slideClass: 'content' },
        { position: 4, archetypeId: 'close-cta', slideClass: 'closing' },
      ],
    }
    const slides = [1, 2, 3, 4, 5, 6, 7].map((position) => ({ position, kind: position === 1 ? 'cover' : position === 7 ? 'close' : 'news' }))
    const styleReferences = [1, 2, 3, 4].map((n) => ({ url: `https://example.com/ref-${n}.png` }))
    const manifests = buildRawCarouselReferenceManifests({ input: { slides, styleProfile, theme: { brandMarkUrl: undefined } } as never, styleReferences } as never)
    const drawn = manifests.map((manifest) => (manifest.entries.find((entry) => entry.role === 'style') as { url?: string } | undefined)?.url?.match(/ref-(\d)/)?.[1])
    expect(drawn[0]).toBe('1')
    expect(drawn[6]).toBe('4')
    expect(drawn.slice(1, 6).every((n) => n === '2' || n === '3')).toBe(true)
  })
})
