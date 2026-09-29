import type { SupabaseClient } from '@supabase/supabase-js'
import type { CarouselRenderInput } from '@/lib/content/carousel-render-contract'
import {
  loadSelectedStyleReferenceUrls,
  referenceSetContentOrdinal,
  type CarouselReferenceSlideClass,
} from '@/lib/content/carousel-style-profile'
import type { CarouselAiReferenceMode } from '@/lib/content/carousel-ai-models'

export type CarouselReferenceRole = 'layout' | 'style' | 'content' | 'logo'

export interface CarouselReferenceManifestEntry {
  role: CarouselReferenceRole
  url: string
  sourceAssetId?: string
  sourceUrl?: string
  position?: number
  /**
   * ENG-889 — this STYLE entry is the deck's own painted cover, handed to slides 2..n so their type
   * and colours match it. Always `role: 'style'` (so it is face-masked and described like any style
   * reference); the prompt names it DECK ANCHOR.
   */
  deckAnchor?: true
}

/** ENG-889 — the manifest with the painted cover added as its DECK ANCHOR style reference, last. */
export function withDeckAnchor(manifest: CarouselReferenceManifest, anchorUrl: string): CarouselReferenceManifest {
  if (manifest.entries.some((entry) => entry.url === anchorUrl)) return manifest
  return { ...manifest, entries: [...manifest.entries, { role: 'style', url: anchorUrl, deckAnchor: true }] }
}

export interface CarouselReferenceManifest {
  version: 1
  slidePosition: number
  entries: CarouselReferenceManifestEntry[]
  /**
   * ENG-803 — the brand set where its logo goes, so the renderer stamps the real file there after
   * painting and the LOGO reference is NOT sent (a painted logo can be re-lettered or moved).
   */
  logoStamped?: boolean
}

/** ENG-803 — the logo is stamped after painting when the brand has a mark AND a placement setting. */
export function carouselLogoIsStamped(theme: { brandMarkUrl?: string; logoPlacement?: unknown }): boolean {
  return Boolean(theme.brandMarkUrl?.trim()) && Boolean(theme.logoPlacement)
}

export interface RawCarouselStyleReference {
  url: string
  sourceAssetId?: string
}

/** Equal counts preserve positions; mismatched counts sample the complete reference sequence. */
function sampledStyleIndex(index: number, targetCount: number, referenceCount: number): number {
  return referenceCount === 1 || targetCount <= 1
    ? 0
    : Math.round(index * (referenceCount - 1) / (targetCount - 1))
}

/**
 * ENG-785 — a reference SET's slides have roles (one Cover, one Ending, many middle), so its raw
 * routing is by role, not by position: the cover slide anchors on the set's Cover, the closer on
 * its Ending, and the middle slides rotate through the middle references in set order (a 7-slide
 * piece from three middle slides uses them 1, 2, 3, 1, 2). Null for every other kind, which keeps
 * the positional sampling exactly as it was.
 */
function referenceSetRoleIndexes(
  profile: CarouselRenderInput['styleProfile'] | undefined,
  referenceCount: number,
): { cover: number[]; content: number[]; closing: number[] } | null {
  if (profile?.referenceKind !== 'reference_set' || referenceCount === 0) return null
  const byRole = { cover: [] as number[], content: [] as number[], closing: [] as number[] }
  for (let index = 0; index < referenceCount; index += 1) {
    const slideClass = profile.referenceSequence.find((entry) => entry.position === index + 1)?.slideClass ?? 'content'
    byRole[slideClass].push(index)
  }
  return byRole
}

function referenceSetStyleIndex(
  byRole: { cover: number[]; content: number[]; closing: number[] },
  slide: { kind: string; position: number },
  index: number,
  targetCount: number,
  referenceCount: number,
): number {
  const slideClass: CarouselReferenceSlideClass = slide.kind === 'cover' ? 'cover' : slide.kind === 'close' ? 'closing' : 'content'
  if (slideClass === 'cover' && byRole.cover.length > 0) return byRole.cover[0]
  if (slideClass === 'closing' && byRole.closing.length > 0) return byRole.closing[0]
  if (byRole.content.length > 0) return byRole.content[referenceSetContentOrdinal(slide.position, byRole.content.length)]
  // A set with no middle slides at all: the ends borrow the nearest, as positional sampling would.
  return sampledStyleIndex(index, targetCount, referenceCount)
}

/**
 * Pure raw-reference routing shared by production and the ENG-375 audit harness.
 * Equal counts preserve positions; mismatched counts sample the complete reference sequence — except
 * for a reference SET (ENG-785), whose slides are routed by role (see `referenceSetRoleIndexes`).
 */
export function buildRawCarouselReferenceManifests(params: {
  input: CarouselRenderInput
  styleReferences: RawCarouselStyleReference[]
  contentReferenceUrls?: Array<string | undefined>
}): CarouselReferenceManifest[] {
  const targetCount = params.input.slides.length
  const byRole = referenceSetRoleIndexes(params.input.styleProfile, params.styleReferences.length)
  return params.input.slides.map((slide, index) => {
    const entries: CarouselReferenceManifestEntry[] = []
    if (params.styleReferences.length > 0) {
      const styleIndex = byRole
        ? referenceSetStyleIndex(byRole, slide, index, targetCount, params.styleReferences.length)
        : sampledStyleIndex(index, targetCount, params.styleReferences.length)
      const style = params.styleReferences[styleIndex]
      if (style?.url) {
        entries.push({
          role: 'style',
          url: style.url,
          sourceAssetId: style.sourceAssetId,
          position: styleIndex + 1,
        })
      }
    }

    const contentUrl = safeReferenceUrl(params.contentReferenceUrls?.[index])
      ?? safeReferenceUrl(slide.resolvedImageUrl)
    if (contentUrl && !entries.some((entry) => entry.url === contentUrl)) {
      entries.push({ role: 'content', url: contentUrl, sourceUrl: slide.asset.sourceUrl })
    }

    const logoStamped = carouselLogoIsStamped(params.input.theme)
    const logoUrl = logoStamped ? undefined : safeReferenceUrl(params.input.theme.brandMarkUrl)
    if (logoUrl && !entries.some((entry) => entry.url === logoUrl)) {
      entries.push({ role: 'logo', url: logoUrl })
    }

    return { version: 1, slidePosition: slide.position, entries, ...(logoStamped ? { logoStamped } : {}) }
  })
}

function slideClassForRole(role: string | undefined): CarouselReferenceSlideClass | undefined {
  if (role === 'cover') return 'cover'
  if (role === 'close_cta') return 'closing'
  if (role) return 'content'
  return undefined
}

/** Review gates for brand separation. These deliberately do not claim computer-vision detection:
 * whole-slide AI output remains flattened, so template-brand absence and exact logo fidelity must
 * be checked until the post-render detector/overlay lane is implemented. */
export function carouselBrandIsolationReasonCodes(
  manifest: CarouselReferenceManifest,
): string[] {
  const hasTemplateReference = manifest.entries.some(
    (entry) => entry.role === 'layout' || entry.role === 'style',
  )
  const hasWorkspaceLogo = manifest.entries.some((entry) => entry.role === 'logo')
  return [
    ...(hasTemplateReference ? ['template_branding_review_required'] : []),
    // ENG-803 — a stamped logo is the exact file in the exact box: nothing to review for fidelity.
    ...(manifest.logoStamped
      ? ['workspace_logo_stamped']
      : hasWorkspaceLogo
        ? ['workspace_logo_fidelity_review_required']
        : ['workspace_logo_missing']),
  ]
}

function safeReferenceUrl(value: string | undefined): string | undefined {
  if (!value || value.startsWith('data:')) return undefined
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? value : undefined
  } catch {
    return undefined
  }
}

export async function buildCarouselReferenceManifests(params: {
  client: SupabaseClient
  input: CarouselRenderInput
  styleReferenceAssetIds: string[]
  /** Stable image URLs materialized from the already-resolved real/AI slide assets. */
  contentReferenceUrls?: Array<string | undefined>
  /**
   * Signed URLs of images the operator attached in chat. When present they REPLACE the workspace's
   * configured style references for this piece — they do not join them.
   *
   * Why replace: the style/layout anchors below are what each slide is actually conditioned on, and
   * they were read from `visual_identity.style_reference_asset_ids` alone. An attachment could
   * never appear among them — it is a transient storage path, not a `brand_kit_assets` row — so
   * "use this style" reached the palette text and nothing that the renderer looked at. Verified
   * 2026-08-30: the run carried the attachment, every slide anchored to the brand's own style
   * assets, and 8 of 9 came out on-brand.
   */
  adHocStyleReferenceUrls?: string[]
  /**
   * ENG-808 — `styleReferenceAssetIds` already signed, in the same order, by the context loader's
   * warm-up. Used instead of signing again so every slide names the URL its reference was prepared
   * under; absent or empty, they are signed here as before. Ignored when an attachment replaces them.
   */
  signedStyleReferenceUrls?: string[]
  mode?: CarouselAiReferenceMode
}): Promise<CarouselReferenceManifest[]> {
  const adHocStyleUrls = (params.adHocStyleReferenceUrls ?? []).filter(Boolean)
  const usingAdHocStyle = adHocStyleUrls.length > 0
  const styleUrls = usingAdHocStyle
    ? adHocStyleUrls
    : params.signedStyleReferenceUrls?.length
      ? params.signedStyleReferenceUrls
      : await loadSelectedStyleReferenceUrls(params.styleReferenceAssetIds, params.client)
  // Provenance must not borrow the brand's ids for an operator's upload: a chat attachment has no
  // `brand_kit_assets` row, and labelling it with one would misattribute every downstream record.
  const styleAssetIdAt = (index: number): string | undefined =>
    usingAdHocStyle ? undefined : params.styleReferenceAssetIds[index]

  if (params.mode === 'raw') {
    return buildRawCarouselReferenceManifests({
      input: params.input,
      styleReferences: styleUrls.map((url, index) => ({
        url,
        sourceAssetId: styleAssetIdAt(index),
      })),
      contentReferenceUrls: params.contentReferenceUrls,
    })
  }

  // Role-aware layout anchoring. Raw index mapping breaks the moment counts differ: with a 7-slide
  // reference and a 5-slide output, the closer anchored to a MIDDLE reference and the reference's
  // actual close_cta slide was never used; with 1 partial reference and 7 slides, only slide 1 got
  // any reference at all. The style profile already classifies every reference position into an
  // archetype role (cover / middles / close_cta), so anchor each generated slide to a reference of
  // its OWN role — same-role references cycle when the counts differ. Index mapping remains the
  // per-slide fallback whenever role information is unavailable, which keeps profile-less renders
  // byte-identical to the old behaviour.
  const profile = params.input.styleProfile as {
    referenceKind?: string
    referenceSequence?: Array<{
      position?: number
      archetypeId?: string
      slideClass?: CarouselReferenceSlideClass
    }>
    slideArchetypes?: Array<{ id?: string; role?: string }>
  } | undefined
  const roleForArchetypeId = (archetypeId: string | undefined): string | undefined =>
    profile?.slideArchetypes?.find((archetype) => archetype.id === archetypeId)?.role
  const references = styleUrls
    .map((url, referenceIndex) => ({
      url,
      referenceIndex,
      role: roleForArchetypeId(
        profile?.referenceSequence?.find((entry) => entry.position === referenceIndex + 1)?.archetypeId,
      ),
      slideClass: profile?.referenceSequence?.find(
        (entry) => entry.position === referenceIndex + 1,
      )?.slideClass,
    }))
    .filter((reference) => Boolean(reference.url))
  const roleCursors = new Map<string, number>()
  let singleSeedLayoutUsed = false

  return params.input.slides.map((slide, index) => {
    const entries: CarouselReferenceManifestEntry[] = []
    const slideRole = slide.styleArchetypeRole ?? roleForArchetypeId(slide.styleArchetypeId)
    const slideClass = slideClassForRole(slideRole)
      ?? (slide.kind === 'cover' ? 'cover' : slide.kind === 'close' ? 'closing' : 'content')
    const sameRole = slideRole ? references.filter((reference) => reference.role === slideRole) : []
    const sameClass = references.filter((reference) =>
      (reference.slideClass ?? slideClassForRole(reference.role)) === slideClass,
    )
    const matchingReferences = sameRole.length > 0 ? sameRole : sameClass
    let layoutIndex: number | undefined
    if (usingAdHocStyle) {
      // EVERY slide anchors on the operator's attachment, cycling if they attached several.
      //
      // Without this only slide 1 did. The role/class matching below keys on metadata the brand's
      // own reference deck carries (`role`, `slideClass`) and an attachment has none, so every
      // slide fell through to `styleUrls[index]` — which exists only at index 0 for a single
      // attachment. Slide 1 got a `layout` anchor and slides 2..n got a weak `style` echo, so they
      // were free to improvise: verified on staging run 76b2a0d1, where slide 1 reproduced the
      // reference faithfully and slides 2 and 3 drifted into a generic editorial look.
      //
      // "Make them all look like this" is the whole request, so the anchor is unconditional here
      // rather than earned through a role match the attachment can never satisfy.
      layoutIndex = index % styleUrls.length
    } else if (
      matchingReferences.length > 0
      && (profile?.referenceKind !== 'single_image_seed' || !singleSeedLayoutUsed)
    ) {
      const cursorKey = slideRole ?? slideClass
      const cursor = roleCursors.get(cursorKey) ?? 0
      layoutIndex = matchingReferences[cursor % matchingReferences.length].referenceIndex
      roleCursors.set(cursorKey, cursor + 1)
      if (profile?.referenceKind === 'single_image_seed') singleSeedLayoutUsed = true
    } else if (
      slideRole === 'close_cta'
      && profile?.referenceKind !== 'single_image_seed'
      && styleUrls.length > 0
    ) {
      // ENG-609 — a brand end card against a deck with no classified closer borrows the deck's LAST
      // slide (the 2026-09-11 decision: cover → the card, last → the end card), never the slide
      // that shares its position number, which for a two-slide card is a content layout.
      layoutIndex = styleUrls.length - 1
    } else if (profile?.referenceKind !== 'single_image_seed' && styleUrls[index]) {
      layoutIndex = index
    }
    const layoutUrl = layoutIndex !== undefined ? styleUrls[layoutIndex] : undefined
    if (layoutUrl && layoutIndex !== undefined) {
      entries.push({
        role: 'layout',
        url: layoutUrl,
        sourceAssetId: styleAssetIdAt(layoutIndex),
        position: layoutIndex + 1,
      })
    }

    // Style echo: one additional reference carrying the brand's design language. With several
    // references this is the next position after the layout anchor; with references but NO layout
    // anchor for this slide (the partial 1-of-N case), the available reference still rides along as
    // style evidence so extrapolated slides are not rendered blind.
    const echoPool = references.filter((reference) => reference.url !== layoutUrl)
    const echo = echoPool.length > 0
      ? echoPool[(layoutIndex ?? index) % echoPool.length]
      : undefined
    if (echo) {
      entries.push({
        role: 'style',
        url: echo.url,
        sourceAssetId: styleAssetIdAt(echo.referenceIndex),
        position: echo.referenceIndex + 1,
      })
    }

    // `asset.sourceUrl` is provenance for the article/page, not necessarily an image. Prefer the
    // resolved image that the existing HTML pipeline already selected or generated and that the
    // AI-reference renderer materialized into our storage bucket.
    const contentUrl = safeReferenceUrl(params.contentReferenceUrls?.[index])
      ?? safeReferenceUrl(slide.resolvedImageUrl)
    if (contentUrl && !entries.some((entry) => entry.url === contentUrl)) {
      entries.push({ role: 'content', url: contentUrl, sourceUrl: slide.asset.sourceUrl })
    }

    const logoStamped = carouselLogoIsStamped(params.input.theme)
    const logoUrl = logoStamped ? undefined : safeReferenceUrl(params.input.theme.brandMarkUrl)
    if (logoUrl && !entries.some((entry) => entry.url === logoUrl)) {
      entries.push({ role: 'logo', url: logoUrl })
    }

    return {
      version: 1,
      slidePosition: slide.position,
      entries: entries.slice(0, 4),
      ...(logoStamped ? { logoStamped } : {}),
    }
  })
}

export function sanitizeCarouselReferenceManifest(manifest: CarouselReferenceManifest): Record<string, unknown> {
  return {
    version: manifest.version,
    slide_position: manifest.slidePosition,
    ...(manifest.logoStamped ? { logo_stamped: true } : {}),
    entries: manifest.entries.map((entry, index) => ({
      index,
      role: entry.role,
      source_asset_id: entry.sourceAssetId,
      source_host: (() => {
        try { return new URL(entry.url).hostname } catch { return undefined }
      })(),
      source_url: entry.sourceUrl,
      position: entry.position,
      ...(entry.deckAnchor ? { deck_anchor: true } : {}),
    })),
  }
}
