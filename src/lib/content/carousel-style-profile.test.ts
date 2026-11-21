import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  DEFAULT_CAROUSEL_STYLE_PROFILE,
  ensureCarouselCategoryFallbacks,
  carouselStyleProfileSchema,
  measureCarouselCoverBuffer,
  isCarouselStyleProfileReady,
  keepAnalysedStyleProfile,
  loadSelectedStyleReferenceUrls,
  normalizeCarouselReferenceSequence,
  referenceSetContentOrdinal,
  resolveCarouselReferenceEntry,
  resolveStyleReferenceAssignments,
  resolveCarouselSlideTextSlots,
  sanitizeCarouselStyleVisionOutput,
  withWebsitePaletteEvidence,
} from '@/lib/content/carousel-style-profile'
import sharp from 'sharp'

describe('loadSelectedStyleReferenceUrls — one URL per selected id, in selection order', () => {
  it('keeps the selection order and never filters by usability: every consumer indexes by position', async () => {
    const rows = [
      { id: 'b', storage_path: 'ws/b.jpg' },
      { id: 'a', storage_path: 'ws/a.jpg' },
      { id: 'c', storage_path: 'ws/c.jpg' },
    ]
    let signedPaths: string[] = []
    const client = {
      from: () => ({ select: () => ({ in: async () => ({ data: rows, error: null }) }) }),
      storage: {
        from: () => ({
          createSignedUrls: async (paths: string[]) => {
            signedPaths = paths
            return { data: paths.map((p) => ({ path: p, signedUrl: `signed:${p}` })), error: null }
          },
        }),
      },
    } as never

    const urls = await loadSelectedStyleReferenceUrls(['a', 'c', 'b'], client)

    expect(signedPaths).toEqual(['ws/a.jpg', 'ws/c.jpg', 'ws/b.jpg'])
    expect(urls).toHaveLength(3)
  })
})

describe('carouselStyleProfileSchema', () => {
  it('keeps website CSS at 20% evidence behind a selected style and uses it fully as fallback', () => {
    const websiteSignal = {
      website_signal: {
        colors: ['#1b365d', '#e5bd30', '#f5f5f5'],
      },
    }
    const websiteOnly = withWebsitePaletteEvidence(
      DEFAULT_CAROUSEL_STYLE_PROFILE,
      websiteSignal,
    )
    expect(websiteOnly.colors).toEqual({
      background: '#1b365d',
      foreground: '#f5f5f5',
      accent: '#e5bd30',
    })
    expect(websiteOnly.semanticStyleSystem?.paletteGroups).toEqual([
      expect.objectContaining({ source: 'website', authorityWeight: 1 }),
    ])

    const selected = withWebsitePaletteEvidence(
      {
        ...DEFAULT_CAROUSEL_STYLE_PROFILE,
        colors: { background: '#071b3d', foreground: '#ffffff', accent: '#ffc400' },
      },
      {
        ...websiteSignal,
        style_reference_asset_ids: ['38af71a3-ed1d-4446-8a01-09049d722590'],
      },
    )
    expect(selected.colors).toEqual({
      background: '#071b3d',
      foreground: '#ffffff',
      accent: '#ffc400',
    })
    expect(selected.semanticStyleSystem?.paletteGroups).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: 'selected_reference', authorityWeight: 0.8 }),
      expect.objectContaining({ source: 'website', authorityWeight: 0.2 }),
    ]))
  })

  it('only treats a fully analysed profile for the exact selected assets as ready', () => {
    const assetId = '38af71a3-ed1d-4446-8a01-09049d722590'
    const profile = carouselStyleProfileSchema.parse({
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      layoutAnalysisVersion: 9,
      referenceAssetIds: [assetId],
      referenceCount: 1,
      referenceSequence: [{
        position: 1,
        archetypeId: 'cover',
        slideClass: 'cover',
        layout: {
          headlineSlot: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[0].slots.headline,
          overlayTreatments: [],
          source: 'reconciled_component_analysis',
          confidence: 0.9,
          warnings: [],
        },
      }],
    })

    expect(isCarouselStyleProfileReady(profile, [assetId])).toBe(true)
    expect(isCarouselStyleProfileReady(profile, ['5d6c9486-2a89-4b23-9042-813e4cb94f9b'])).toBe(false)
    expect(isCarouselStyleProfileReady({
      ...profile,
      referenceSequence: [{ position: 1, archetypeId: 'cover', slideClass: 'cover' }],
    }, [assetId])).toBe(false)
  })

  it('preserves the full selected carousel count when vision returns a sampled sequence', () => {
    const profile = normalizeCarouselReferenceSequence({
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceCount: 2,
      referenceSequence: [
        { position: 1, archetypeId: 'cover' },
        { position: 2, archetypeId: 'text-editorial' },
      ],
    }, 16)

    expect(profile.referenceCount).toBe(16)
    expect(profile.referenceSequence).toHaveLength(16)
    expect(profile.referenceSequence[15]).toEqual({
      position: 16,
      archetypeId: 'text-editorial',
      slideClass: 'content',
    })
  })

  it('adds role-correct content and ending fallbacks when the scan only returns a cover', () => {
    const profile = ensureCarouselCategoryFallbacks(carouselStyleProfileSchema.parse({
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      slideArchetypes: [DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[0]],
    }))

    expect(profile.slideArchetypes.map((archetype) => archetype.role)).toEqual(expect.arrayContaining([
      'cover', 'photo_explainer', 'text_editorial', 'screenshot_card', 'close_cta',
    ]))
  })

  it('ENG-2236 — makes room for a missing category in a full set, keeping every archetype its slides use', () => {
    // "Design 14 Bold Narrative Editorial" (staging, 21 Nov): read as 8 archetypes with no screenshot_card or
    // close_cta, so adding the fallbacks went over the limit of 8 and the carousel failed before painting.
    const [cover, photo, text] = DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes
    const repeat = (base: typeof photo, n: number) => ({ ...base, id: `${base.id}-${n}` })
    const slideArchetypes = [cover, photo, text, repeat(photo, 2), repeat(text, 2), repeat(photo, 3), repeat(text, 3), repeat(photo, 4)]
    const full = carouselStyleProfileSchema.parse({
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      slideArchetypes,
      referenceSequence: [
        { position: 1, archetypeId: cover.id, slideClass: 'cover' },
        { position: 2, archetypeId: `${photo.id}-4`, slideClass: 'content' },
      ],
    })
    const profile = ensureCarouselCategoryFallbacks(full)
    const ids = profile.slideArchetypes.map((archetype) => archetype.id)
    expect(ids).toHaveLength(8)
    expect(profile.slideArchetypes.map((archetype) => archetype.role)).toEqual(expect.arrayContaining(['screenshot_card', 'close_cta']))
    // The slides' own archetypes stay; a repeat nobody uses made the room.
    expect(ids).toEqual(expect.arrayContaining([cover.id, photo.id, text.id, `${photo.id}-4`]))
  })

  describe('ENG-2236 review — every category survives a full set', () => {
    const [cover, photo, text] = DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes
    const repeat = (base: typeof photo, n: number) => ({ ...base, id: `${base.id}-${n}` })
    const roles = (profile: ReturnType<typeof ensureCarouselCategoryFallbacks>) => new Set(profile.slideArchetypes.map((archetype) => archetype.role))
    const all = ['cover', 'photo_explainer', 'text_editorial', 'screenshot_card', 'close_cta']
    const sequence = (ids: string[]) => ids.map((archetypeId, index) => ({ position: index + 1, archetypeId, slideClass: index === 0 ? 'cover' : 'content' }))

    it('keeps the end card when every archetype is used by a slide', () => {
      const archetypes = [cover, photo, repeat(photo, 2), repeat(photo, 3), text, repeat(text, 2), repeat(text, 3)]
      const profile = ensureCarouselCategoryFallbacks(carouselStyleProfileSchema.parse({
        ...DEFAULT_CAROUSEL_STYLE_PROFILE, slideArchetypes: archetypes, referenceSequence: sequence(archetypes.map((a) => a.id)),
      }), { referenceCount: 7 })
      expect(profile.slideArchetypes).toHaveLength(8)
      expect([...roles(profile)]).toEqual(expect.arrayContaining(all))
    })

    it("keeps a category's only archetype even when no slide uses it", () => {
      const photos = [photo, repeat(photo, 2), repeat(photo, 3), repeat(photo, 4), repeat(photo, 5), repeat(photo, 6)]
      const profile = ensureCarouselCategoryFallbacks(carouselStyleProfileSchema.parse({
        ...DEFAULT_CAROUSEL_STYLE_PROFILE, slideArchetypes: [cover, ...photos, text], referenceSequence: sequence([cover.id, ...photos.map((a) => a.id)]),
      }), { referenceCount: 7 })
      expect(profile.slideArchetypes.map((archetype) => archetype.id)).toContain(text.id)
      expect([...roles(profile)]).toEqual(expect.arrayContaining(all))
    })

    it('does not count sequence entries past the real reference pictures as use', () => {
      const archetypes = [cover, photo, repeat(photo, 2), repeat(photo, 3), text, repeat(text, 2), repeat(text, 3)]
      const profile = ensureCarouselCategoryFallbacks(carouselStyleProfileSchema.parse({
        ...DEFAULT_CAROUSEL_STYLE_PROFILE, slideArchetypes: archetypes,
        referenceSequence: sequence([cover.id, photo.id, text.id, `${photo.id}-3`, `${text.id}-3`, `${photo.id}-2`, `${text.id}-2`]),
      }), { referenceCount: 3 })
      // Only positions 1–3 are real: the extras kept are the set's first ones, not the phantom positions' picks.
      expect(profile.slideArchetypes.map((archetype) => archetype.id)).toEqual(expect.arrayContaining([cover.id, photo.id, text.id]))
      expect([...roles(profile)]).toEqual(expect.arrayContaining(all))
    })

    it('points a slide whose own archetype made room at the kept archetype of the same kind', () => {
      const archetypes = [cover, photo, repeat(photo, 2), repeat(photo, 3), repeat(photo, 4), text, repeat(text, 2), repeat(text, 3)]
      const profile = ensureCarouselCategoryFallbacks(carouselStyleProfileSchema.parse({
        ...DEFAULT_CAROUSEL_STYLE_PROFILE, slideArchetypes: archetypes, referenceSequence: sequence(archetypes.map((a) => a.id)),
      }), { referenceCount: 8 })
      const byId = new Map(profile.slideArchetypes.map((archetype) => [archetype.id, archetype.role]))
      for (const [index, entry] of profile.referenceSequence.entries()) {
        // Every slide still names an archetype that exists, of the same kind it had.
        expect(byId.get(entry.archetypeId)).toBe(archetypes[index].role)
      }
    })

    it('gives a house fallback its own id when the set already uses that id', () => {
      const closeCta = DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.find((archetype) => archetype.role === 'close_cta')!
      const profile = ensureCarouselCategoryFallbacks(carouselStyleProfileSchema.parse({
        ...DEFAULT_CAROUSEL_STYLE_PROFILE, slideArchetypes: [cover, { ...photo, id: closeCta.id }, text],
      }))
      const ids = profile.slideArchetypes.map((archetype) => archetype.id)
      expect(new Set(ids).size).toBe(ids.length)
      expect(profile.slideArchetypes.find((archetype) => archetype.role === 'close_cta')?.id).toBe(`${closeCta.id}-fallback`)
    })

    it('reads a repeated archetype id once', () => {
      const profile = ensureCarouselCategoryFallbacks(carouselStyleProfileSchema.parse({
        ...DEFAULT_CAROUSEL_STYLE_PROFILE, slideArchetypes: [cover, photo, { ...photo }, text, repeat(text, 2), repeat(text, 3), repeat(photo, 2), repeat(photo, 3)],
      }))
      expect(profile.slideArchetypes.length).toBeLessThanOrEqual(8)
      expect(new Set(profile.slideArchetypes.map((archetype) => archetype.id)).size).toBe(profile.slideArchetypes.length)
      expect([...roles(profile)]).toEqual(expect.arrayContaining(all))
    })
  })

  it('reuses an explicitly assigned content seed for every middle slide', () => {
    const profile = carouselStyleProfileSchema.parse({
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceKind: 'multi_seed_set',
      referenceSequence: [
        { position: 1, archetypeId: 'cover', slideClass: 'cover' },
        { position: 2, archetypeId: 'photo-explainer', slideClass: 'content' },
        { position: 3, archetypeId: 'close-cta', slideClass: 'closing' },
      ],
    })

    expect(resolveCarouselReferenceEntry(profile, {
      position: 4,
      kind: 'news',
      styleArchetypeRole: 'photo_explainer',
    })?.position).toBe(2)
    expect(resolveCarouselReferenceEntry(profile, {
      position: 5,
      kind: 'close',
      styleArchetypeRole: 'close_cta',
    })?.position).toBe(3)
  })

  describe('ENG-1081 — a complete deck stretched past its own length', () => {
    // andre-trungphan (test)'s style on production: cover, two content slides, a closer.
    const fourSlideDeck = () => carouselStyleProfileSchema.parse({
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceKind: 'complete_carousel',
      referenceCount: 4,
      referenceSequence: [
        { position: 1, archetypeId: 'cover', slideClass: 'cover' },
        { position: 2, archetypeId: 'text-editorial', slideClass: 'content' },
        { position: 3, archetypeId: 'photo-explainer', slideClass: 'content' },
        { position: 4, archetypeId: 'close-cta', slideClass: 'closing' },
      ],
    })
    const kindOf = (position: number, total: number) => (position === 1 ? 'cover' : position === total ? 'close' : 'news')

    it('7 slides from 4: the closer only on the LAST slide, the middle rotating through the content slides', () => {
      const profile = fourSlideDeck()
      const mapped = [1, 2, 3, 4, 5, 6, 7].map((position) => resolveCarouselReferenceEntry(profile, { position, kind: kindOf(position, 7) })?.position)
      expect(mapped[0]).toBe(1)
      expect(mapped[6]).toBe(4)
      // Never the call-to-action in the middle (review, 6 Oct: position 4 matched the closer).
      expect(mapped.slice(1, 6).every((position) => position === 2 || position === 3)).toBe(true)
    })

    it('a deck exactly as long as the style keeps exact position matching', () => {
      const profile = fourSlideDeck()
      expect([1, 2, 3, 4].map((position) => resolveCarouselReferenceEntry(profile, { position, kind: kindOf(position, 4) })?.position)).toEqual([1, 2, 3, 4])
    })
  })

  describe('ENG-609 — the brand end card borrows the reference deck\'s closer', () => {
    const sevenSlideDeck = () => carouselStyleProfileSchema.parse({
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceKind: 'complete_carousel',
      referenceCount: 7,
      referenceSequence: [
        { position: 1, archetypeId: 'cover', slideClass: 'cover' },
        { position: 2, archetypeId: 'text-editorial', slideClass: 'content' },
        { position: 3, archetypeId: 'photo-explainer', slideClass: 'content' },
        { position: 4, archetypeId: 'photo-explainer', slideClass: 'content' },
        { position: 5, archetypeId: 'text-editorial', slideClass: 'content' },
        { position: 6, archetypeId: 'photo-explainer', slideClass: 'content' },
        { position: 7, archetypeId: 'close-cta', slideClass: 'closing' },
      ],
    })

    it('a two-slide card against a seven-slide deck: cover → the card, the closer → the end card', () => {
      const profile = sevenSlideDeck()
      expect(resolveCarouselReferenceEntry(profile, { position: 1, kind: 'cover' })?.position).toBe(1)
      // prod b0840a1f (2026-09-10): position matching gave slide 2 the deck's SECOND slide.
      expect(resolveCarouselReferenceEntry(profile, {
        position: 2,
        kind: 'close',
        styleArchetypeRole: 'close_cta',
      })?.position).toBe(7)
    })

    it('an ordinary two-slide carousel keeps position matching — the closer is the end card\'s alone', () => {
      const profile = sevenSlideDeck()
      expect(resolveCarouselReferenceEntry(profile, { position: 2, kind: 'close' })?.position).toBe(2)
    })

    it('a deck with no classified closer lends its LAST slide', () => {
      const profile = carouselStyleProfileSchema.parse({
        ...DEFAULT_CAROUSEL_STYLE_PROFILE,
        referenceKind: 'complete_carousel',
        referenceCount: 5,
        referenceSequence: [
          { position: 1, archetypeId: 'cover', slideClass: 'cover' },
          { position: 2, archetypeId: 'text-editorial', slideClass: 'content' },
          { position: 3, archetypeId: 'photo-explainer', slideClass: 'content' },
          { position: 4, archetypeId: 'text-editorial', slideClass: 'content' },
          { position: 5, archetypeId: 'photo-explainer', slideClass: 'content' },
        ],
      })
      expect(resolveCarouselReferenceEntry(profile, {
        position: 2,
        kind: 'close',
        styleArchetypeRole: 'close_cta',
      })?.position).toBe(5)
      // …but the end card stays a close_cta: the borrowed slide lends geometry, not its role. A
      // photo-explainer role here would persist a role the settlement gate cannot recognise and
      // ask the writer for complete prose on a "Follow us" line.
      const slots = resolveCarouselSlideTextSlots(profile, {
        position: 2,
        kind: 'close',
        styleArchetypeRole: 'close_cta',
      })
      expect(slots.archetype.role).toBe('close_cta')
    })
  })

  it('clamps vision measurements instead of discarding an otherwise valid profile', () => {
    const sanitized = sanitizeCarouselStyleVisionOutput({
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      middle: {
        ...DEFAULT_CAROUSEL_STYLE_PROFILE.middle,
        copyCapacity: {
          ...DEFAULT_CAROUSEL_STYLE_PROFILE.middle.copyCapacity,
          bodyTargetLines: 0,
          bodyMinWords: 0,
          bodyMaxWords: 4,
        },
      },
      frame: {
        ...DEFAULT_CAROUSEL_STYLE_PROFILE.frame,
        signatureDivider: {
          ...DEFAULT_CAROUSEL_STYLE_PROFILE.frame.signatureDivider,
          lineWidthPercent: 60,
          markSizePx: 0,
        },
      },
      referenceSequence: [
        ...DEFAULT_CAROUSEL_STYLE_PROFILE.referenceSequence,
        {},
      ],
    })
    const parsed = carouselStyleProfileSchema.parse(sanitized)

    expect(parsed.middle.copyCapacity.bodyTargetLines).toBe(2)
    expect(parsed.middle.copyCapacity.bodyMinWords).toBe(8)
    expect(parsed.middle.copyCapacity.bodyMaxWords).toBe(12)
    expect(parsed.frame.signatureDivider.lineWidthPercent).toBe(44)
    expect(parsed.frame.signatureDivider.markSizePx).toBe(28)
    expect(parsed.referenceSequence).toEqual(DEFAULT_CAROUSEL_STYLE_PROFILE.referenceSequence)
  })

  it('ENG-1727 — keeps a slot\'s line and word counts in bounds instead of rejecting the analysis', () => {
    const archetype = DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes[0]
    const sanitized = sanitizeCarouselStyleVisionOutput({
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      slideArchetypes: [{
        ...archetype,
        slots: {
          // staging, 27 Oct: `body.maxLines` 14 rejected the whole profile
          headline: { ...archetype.slots.headline, minLines: 1, targetLines: 2.4, maxLines: 14 },
          body: { ...archetype.slots.body, minLines: 9, targetLines: 3, maxLines: 4, minWords: 130, maxWords: 150 },
        },
      }],
    }) as typeof DEFAULT_CAROUSEL_STYLE_PROFILE
    const parsed = carouselStyleProfileSchema.safeParse(sanitized)
    expect(parsed.success).toBe(true)
    const [slots] = [parsed.success ? parsed.data.slideArchetypes[0].slots : null]
    expect(slots?.headline).toMatchObject({ minLines: 1, targetLines: 2, maxLines: 12 })
    expect(slots?.body).toMatchObject({ minLines: 4, targetLines: 4, maxLines: 9, minWords: 80, maxWords: 120 })
  })

  it('ENG-1727 — an unsupported copy alignment falls back instead of rejecting the analysis', () => {
    const [first, ...rest] = DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes
    const sanitized = sanitizeCarouselStyleVisionOutput({
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      cover: { ...DEFAULT_CAROUSEL_STYLE_PROFILE.cover, textAlign: 'justify' },
      // staging, 27 Oct: `slideArchetypes.3.textAlign` 'right' rejected the whole profile
      slideArchetypes: [{ ...first, textAlign: 'right' }, { ...(rest[0] ?? first), textAlign: 'middle' }, ...rest.slice(1)],
    })
    const parsed = carouselStyleProfileSchema.safeParse(sanitized)
    expect(parsed.success).toBe(true)
    if (!parsed.success) return
    expect(parsed.data.cover.textAlign).toBe('left')
    expect(parsed.data.slideArchetypes[0].textAlign).toBe('left')
    expect(parsed.data.slideArchetypes[1].textAlign).toBe('center')
  })

  it('normalizes Gemini generic sans into the supported body-sans category', () => {
    const sanitized = sanitizeCarouselStyleVisionOutput({
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      heading: { ...DEFAULT_CAROUSEL_STYLE_PROFILE.heading, family: 'sans' },
    })

    expect(carouselStyleProfileSchema.parse(sanitized).heading.family).toBe('body_sans')
  })

  it('normalizes Gemini middle alignment into the supported center value', () => {
    const sanitized = sanitizeCarouselStyleVisionOutput({
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      slideArchetypes: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.map((archetype, index) =>
        index === 0
          ? {
              ...archetype,
              slots: {
                ...archetype.slots,
                headline: { ...archetype.slots.headline, verticalAlign: 'middle' },
              },
            }
          : archetype,
      ),
    })

    expect(
      carouselStyleProfileSchema.parse(sanitized).slideArchetypes[0].slots.headline.verticalAlign,
    ).toBe('center')
  })

  it('invalidates cached version-16 profiles', () => {
    expect(carouselStyleProfileSchema.safeParse({
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      version: 16,
    }).success).toBe(false)
  })

  it('keeps measured layout values inside safe render bounds', () => {
    const parsed = carouselStyleProfileSchema.parse({
      version: 17,
      paletteAnalysisVersion: 2,
      colors: { background: '#050505', foreground: '#ffffff', accent: '#00b889' },
      cover: {
        imageMode: 'top_panel',
        imageHeightPercent: 72,
        imagePosition: 'faces',
        textPanelPosition: 'bottom',
        textAlign: 'center',
        copyBlockAnchor: 'center',
        fadeHeightPercent: 8,
        copyTopOffsetPx: 16,
        showEyebrow: false,
      },
      heading: {
        family: 'condensed_sans',
        uppercase: true,
        sizePx: 84,
        lineHeight: 0.9,
        horizontalScale: 0.86,
        maxLines: 3,
        highlightMode: 'accent_text',
        highlightPosition: 'key_phrase',
      },
      supportingText: { uppercase: true, align: 'center', sizePx: 25 },
      frame: { insetPx: 0, panelPaddingPx: 52, showProgress: true, showBrand: true },
      slideArchetypes: DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes,
    })
    expect(parsed.cover.imageHeightPercent).toBe(72)
    expect(parsed.cover.copyBlockAnchor).toBe('center')
    expect(parsed.cover.textAlign).toBe('center')
    expect(parsed.heading.family).toBe('condensed_sans')
    expect(parsed.heading.highlightMode).toBe('accent_text')
    expect(parsed.middle.textAlign).toBe('left')
    expect(parsed.slideArchetypes.map((archetype) => archetype.role)).toContain('photo_explainer')
  })

  it('converts a flattened cover into deterministic HTML layout measurements', async () => {
    const reference = await sharp(Buffer.from(`
      <svg width="1080" height="1350" xmlns="http://www.w3.org/2000/svg">
        <rect width="1080" height="900" fill="#9aa4af"/>
        <rect y="900" width="1080" height="450" fill="#050505"/>
        <rect x="62" y="946" width="780" height="74" fill="#ffffff"/>
        <rect x="62" y="1034" width="650" height="74" fill="#00b889"/>
        <rect x="126" y="1142" width="800" height="28" fill="#ffffff"/>
      </svg>
    `)).png().toBuffer()

    const measured = await measureCarouselCoverBuffer(reference)

    expect(measured).not.toBeNull()
    expect(measured?.hasBottomPanel).toBe(true)
    expect(measured?.imageHeightPercent).toBeGreaterThanOrEqual(65)
    expect(measured?.imageHeightPercent).toBeLessThanOrEqual(69)
    expect(measured?.panelPaddingPx).toBeGreaterThanOrEqual(52)
    expect(measured?.panelPaddingPx).toBeLessThanOrEqual(72)
    expect(measured?.colors.accent).toBe('#00b889')
    expect(measured?.semanticPalette.graphic.accent.source).toBe('graphic_region')
    expect(measured?.semanticPalette.photo.some((color) => color.value === '#9aa4af')).toBe(true)
  })

  it('detects a divider that fades toward both outer edges', async () => {
    const reference = await sharp(Buffer.from(`
      <svg width="1080" height="1350" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="left" x1="0" x2="1"><stop stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity=".72"/></linearGradient>
          <linearGradient id="right" x1="0" x2="1"><stop stop-color="#fff" stop-opacity=".72"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
        </defs>
        <rect width="1080" height="900" fill="#8793a0"/>
        <rect y="900" width="1080" height="450" fill="#050505"/>
        <rect x="120" y="910" width="360" height="4" fill="url(#left)"/>
        <rect x="600" y="910" width="360" height="4" fill="url(#right)"/>
        <circle cx="540" cy="912" r="22" fill="#fff"/>
        <rect x="80" y="980" width="920" height="70" fill="#fff"/>
      </svg>
    `)).png().toBuffer()

    const measured = await measureCarouselCoverBuffer(reference)

    expect(measured?.signatureDivider.fadeMode).toBe('outer_edges')
    expect(measured?.signatureDivider.lineOpacity).toBeGreaterThan(0.25)
    expect(measured?.signatureDivider.fadePercent).toBeGreaterThanOrEqual(35)
  })

  it('provides a deterministic selected-carousel fallback', () => {
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.cover.imageMode).toBe('top_panel')
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.cover.copyBlockAnchor).toBe('center')
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.cover.textAlign).toBe('center')
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.heading.highlightMode).toBe('accent_text')
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.middle.backgroundTreatment).toBe('soft_gradient')
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.middle.headingFamily).toBe('body_sans')
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.middle.gradientAnchorXPercent).toBe(58)
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.middle.copyCapacity.headlineTargetLines).toBe(2)
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.middle.copyCapacity.bodyTargetLines).toBe(4)
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.version).toBe(17)
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.paletteAnalysisVersion).toBe(2)
    expect(DEFAULT_CAROUSEL_STYLE_PROFILE.slideArchetypes.map((archetype) => archetype.role)).toEqual([
      'cover',
      'photo_explainer',
      'text_editorial',
      'screenshot_card',
      'close_cta',
    ])
  })

  it('classifies reference slides as cover, content, or closing from their detected archetype', () => {
    const profile = normalizeCarouselReferenceSequence({
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceSequence: [
        { position: 1, archetypeId: 'cover', slideClass: 'content' },
        { position: 2, archetypeId: 'photo-explainer', slideClass: 'cover' },
        { position: 3, archetypeId: 'close-cta', slideClass: 'content' },
      ],
    }, 3)

    expect(profile.referenceSequence.map((slide) => slide.slideClass)).toEqual([
      'cover',
      'content',
      'closing',
    ])
  })

  it('uses a one-image content seed for only the first generated content slide', () => {
    const profile = {
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceKind: 'single_image_seed' as const,
      referenceCount: 1,
      referenceSequence: [{
        position: 1,
        archetypeId: 'text-editorial',
        slideClass: 'content' as const,
      }],
    }

    expect(resolveCarouselReferenceEntry(profile, { position: 1, kind: 'cover' })).toBeUndefined()
    expect(resolveCarouselReferenceEntry(profile, { position: 2, kind: 'news' }))
      .toEqual(profile.referenceSequence[0])
    expect(resolveCarouselReferenceEntry(profile, { position: 3, kind: 'news' })).toBeUndefined()
    expect(resolveCarouselReferenceEntry(profile, { position: 5, kind: 'close' })).toBeUndefined()
  })

  it('measures centered cover copy independently from an incorrect vision alignment', async () => {
    const reference = await sharp(Buffer.from(`
      <svg width="1080" height="1350" xmlns="http://www.w3.org/2000/svg">
        <rect width="1080" height="760" fill="#58637a"/>
        <rect y="760" width="1080" height="590" fill="#050505"/>
        <rect x="120" y="774" width="350" height="3" fill="#aaa"/>
        <circle cx="540" cy="775" r="20" fill="#fff"/>
        <rect x="610" y="774" width="350" height="3" fill="#aaa"/>
        <rect x="170" y="835" width="740" height="62" fill="#fff"/>
        <rect x="90" y="915" width="900" height="62" fill="#fff"/>
        <rect x="180" y="995" width="720" height="62" fill="#fff"/>
        <rect x="270" y="1260" width="540" height="30" fill="#fff"/>
      </svg>
    `)).png().toBuffer()

    const measured = await measureCarouselCoverBuffer(reference)

    expect(measured?.copyAlignment).toBe('center')
    expect(measured?.signatureDivider.detected).toBe(true)
    expect(measured?.bottomCta.detected).toBe(true)
    expect(measured?.headingTargetLines).toBeGreaterThanOrEqual(3)
    expect(measured?.headingSizePx).toBeGreaterThanOrEqual(70)
    expect(measured?.headingUppercaseLikely).toBe(true)
  })
})

describe('ENG-785 — a reference SET: one cover, one ending, MANY content slides in rotation', () => {
  const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
  const B = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
  const C = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3'
  const D = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4'
  const E = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5'

  it('keeps every content assignment (dedupe by picture only); a seed set still dedupes by class', () => {
    const assignments = [
      { asset_id: A, slide_class: 'cover' },
      { asset_id: B, slide_class: 'content' },
      { asset_id: C, slide_class: 'content' },
      { asset_id: C, slide_class: 'content' },
      { asset_id: D, slide_class: 'content' },
      { asset_id: E, slide_class: 'closing' },
    ]
    expect(resolveStyleReferenceAssignments(
      { style_reference_kind: 'reference_set', style_reference_assignments: assignments },
      [A, B, C, D, E],
    ).map((entry) => entry.assetId)).toEqual([A, B, C, D, E])
    expect(resolveStyleReferenceAssignments(
      { style_reference_kind: 'multi_seed_set', style_reference_assignments: assignments },
      [A, B, C, D, E],
    ).map((entry) => entry.assetId)).toEqual([A, B, E])
    // A second cover is still one too many, whatever the kind.
    expect(resolveStyleReferenceAssignments(
      { style_reference_kind: 'reference_set', style_reference_assignments: [{ asset_id: A, slide_class: 'cover' }, { asset_id: B, slide_class: 'cover' }] },
      [A, B],
    )).toHaveLength(1)
  })

  it('a 7-slide piece from three content slides uses them 1, 2, 3, 1, 2 across the middle', () => {
    expect([2, 3, 4, 5, 6].map((position) => referenceSetContentOrdinal(position, 3))).toEqual([0, 1, 2, 0, 1])
    expect(referenceSetContentOrdinal(1, 3)).toBe(0)
    expect(referenceSetContentOrdinal(5, 0)).toBe(0)
  })

  it('resolves the cover and ending to theirs and rotates the middle through the content references', () => {
    const profile = carouselStyleProfileSchema.parse({
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceKind: 'reference_set',
      referenceSequence: [
        { position: 1, archetypeId: 'cover', slideClass: 'cover' },
        { position: 2, archetypeId: 'photo-explainer', slideClass: 'content' },
        { position: 3, archetypeId: 'text-editorial', slideClass: 'content' },
        { position: 4, archetypeId: 'photo-explainer', slideClass: 'content' },
        { position: 5, archetypeId: 'close-cta', slideClass: 'closing' },
      ],
    })
    const middle = [2, 3, 4, 5, 6].map((position) =>
      resolveCarouselReferenceEntry(profile, { position, kind: 'news' })?.position,
    )
    expect(middle).toEqual([2, 3, 4, 2, 3])
    expect(resolveCarouselReferenceEntry(profile, { position: 1, kind: 'cover' })?.position).toBe(1)
    expect(resolveCarouselReferenceEntry(profile, { position: 7, kind: 'close', styleArchetypeRole: 'close_cta' })?.position).toBe(5)
  })

  it('a set with no cover or ending hands those slides nothing — the renderer falls back brand-safe', () => {
    const profile = carouselStyleProfileSchema.parse({
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceKind: 'reference_set',
      referenceSequence: [
        { position: 1, archetypeId: 'text-editorial', slideClass: 'content' },
        { position: 2, archetypeId: 'text-editorial', slideClass: 'content' },
      ],
    })
    expect(resolveCarouselReferenceEntry(profile, { position: 1, kind: 'cover' })).toBeUndefined()
    expect(resolveCarouselReferenceEntry(profile, { position: 5, kind: 'close', styleArchetypeRole: 'close_cta' })).toBeUndefined()
    expect(resolveCarouselReferenceEntry(profile, { position: 2, kind: 'news' })?.position).toBe(1)
    expect(resolveCarouselReferenceEntry(profile, { position: 3, kind: 'news' })?.position).toBe(2)
  })

  it('the profile schema accepts a set of twenty assignments and the new kind', () => {
    const ids = Array.from({ length: 20 }, (_, index) => `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa${String(index).padStart(3, '0')}`)
    const parsed = carouselStyleProfileSchema.safeParse({
      ...DEFAULT_CAROUSEL_STYLE_PROFILE,
      referenceKind: 'reference_set',
      referenceAssetIds: ids,
      referenceAssignments: ids.map((assetId, index) => ({
        assetId,
        slideClass: index === 0 ? 'cover' : index === 19 ? 'closing' : 'content',
      })),
    })
    expect(parsed.success).toBe(true)
  })
})

describe('ENG-1727 — a set\'s analysed profile is kept on the set', () => {
  const SET = '2b1cd3b9-b3ef-465f-8730-475999938e56'
  const KIT_ASSET = '38af71a3-ed1d-4446-8a01-09049d722590'
  const SET_ASSET = '5d6c9486-2a89-4b23-9042-813e4cb94f9b'

  function kitAndSets(kitIdentity: Record<string, unknown>) {
    const writes: Array<{ table: string; payload: Record<string, unknown>; filters: Array<[string, unknown]> }> = []
    const client = {
      from(table: string) {
        let payload: Record<string, unknown> | null = null
        const filters: Array<[string, unknown]> = []
        const result = () => {
          if (payload) writes.push({ table, payload, filters })
          if (table === 'brand_kits') return { data: payload ? [{ visual_identity: payload.visual_identity }] : { visual_identity: kitIdentity }, error: null }
          return { data: payload ? [{ id: SET }] : null, error: null }
        }
        const builder: Record<string, unknown> = {
          select: () => builder,
          update: (value: Record<string, unknown>) => { payload = value; return builder },
          eq: (column: string, value: unknown) => { filters.push([column, value]); return builder },
          maybeSingle: async () => result(),
          then: (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve),
        }
        return builder
      },
    }
    return { client: client as unknown as SupabaseClient, writes }
  }

  const profile = carouselStyleProfileSchema.parse({ ...DEFAULT_CAROUSEL_STYLE_PROFILE, referenceKind: 'reference_set', referenceAssetIds: [SET_ASSET] })
  const selection = { selectedIds: [SET_ASSET], referenceKind: 'reference_set' as const, referenceAssignments: [] }

  it('a set that is not the kit\'s own: kept on the set, the kit untouched', async () => {
    const { client, writes } = kitAndSets({ style_reference_kind: 'reference_set', style_reference_asset_ids: [KIT_ASSET] })
    const visual = { style_reference_kind: 'reference_set', style_reference_set_id: SET, style_reference_asset_ids: [SET_ASSET] }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await expect(keepAnalysedStyleProfile(client, 'ws-1', visual, profile, selection)).resolves.toBe(false)
    warn.mockRestore()
    expect(writes.map((write) => write.table)).toEqual(['brand_kit_reference_sets'])
    expect(writes[0].payload.style_profile).toMatchObject({ referenceAssetIds: [SET_ASSET] })
    expect(writes[0].filters).toEqual([['client_workspace_id', 'ws-1'], ['id', SET]])
  })

  it('the kit\'s own set: kept on the kit as before, and on the set', async () => {
    const kit = { style_reference_kind: 'reference_set', style_reference_set_id: SET, style_reference_asset_ids: [SET_ASSET] }
    const { client, writes } = kitAndSets(kit)
    await expect(keepAnalysedStyleProfile(client, 'ws-1', kit, profile, selection)).resolves.toBe(true)
    expect(writes.map((write) => write.table)).toEqual(['brand_kits', 'brand_kit_reference_sets'])
  })

  it('a selection that is no set (a hand-picked kit style): nothing written to any set', async () => {
    const kit = { style_reference_kind: 'single', style_reference_asset_ids: [SET_ASSET] }
    const { client, writes } = kitAndSets(kit)
    await keepAnalysedStyleProfile(client, 'ws-1', kit, profile, { ...selection, referenceKind: 'single' as never })
    expect(writes.map((write) => write.table)).not.toContain('brand_kit_reference_sets')
  })
})
