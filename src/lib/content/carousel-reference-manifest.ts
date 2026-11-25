import type { SupabaseClient } from '@supabase/supabase-js'
import type { CarouselRenderInput } from '@/lib/content/carousel-render-contract'
import {
  loadSelectedStyleReferences,
  referenceSetContentOrdinal,
  type CarouselReferenceSlideClass,
} from '@/lib/content/carousel-style-profile'
import type { CarouselAiReferenceMode } from '@/lib/content/carousel-ai-models'
import { DEFAULT_CAROUSEL_LOGO_BOX, fitLogoInNormalizedBox } from '@/lib/content/carousel-safe-areas'
import type { NormalizedBox } from '@/lib/content/carousel-photo-window-geometry'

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
  /**
   * ENG-1877 — this STYLE entry is another, kept slide of the same deck, handed to a repainted slide
   * only for its BODY lettering, when the kept cover (the DECK ANCHOR) has no body text to copy.
   */
  bodyType?: true
}

/** A reference that is the deck's own painted slide, never this slide's own STYLE reference. PURE. */
export function isDeckReference(entry: Pick<CarouselReferenceManifestEntry, 'deckAnchor' | 'bodyType'>): boolean {
  return Boolean(entry.deckAnchor || entry.bodyType)
}

/**
 * ENG-1877 — the manifest with a kept slide of the deck added as its BODY TYPE reference, last: only
 * beside a DECK ANCHOR, and only when it is among the `maxReferences` the model is sent (review of
 * #2276: a 5th reference is dropped, and a label for an image the model never sees misleads it). PURE.
 */
export function withBodyTypeReference(manifest: CarouselReferenceManifest, url: string, maxReferences: number): CarouselReferenceManifest {
  if (manifest.entries.some((entry) => entry.url === url)) return manifest
  if (!manifest.entries.some((entry) => entry.deckAnchor) || manifest.entries.length >= maxReferences) return manifest
  return { ...manifest, entries: [...manifest.entries, { role: 'style', url, bodyType: true }] }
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
  /** ENG-979 — the stamped logo is the one the operator attached for this piece (`withOperatorLogoStamped`). */
  operatorLogo?: true
  /**
   * ENG-979 follow-up — the operator asked for the logo on every slide and this slide's style has no
   * logo spot, so a corner logo is stamped here (`withLogoOnEverySlide`).
   */
  everySlideCorner?: true
  /** Where the painted logo goes on this slide, read from its own STYLE reference (`withStyleLogoPlacement`). */
  logo?: CarouselManifestLogo
  /**
   * ENG-995 — this slide is the deck's closing call to action (`CarouselRenderSlide.endCard`), and the
   * look it is painted in: `set_ending` — the set's own Ending, as the set's designer made it;
   * `cover` — a set with no Ending, so the card takes the cover's look (its STYLE is the set's Cover),
   * never a middle slide's picture layout.
   */
  endCard?: 'set_ending' | 'cover'
}


/**
 * Staging, 29 Sep (Torchlight 10, Design 3) — where a painted slide's logo goes:
 *  - `style_mark`: this slide's STYLE reference shows a publisher's mark (its layout's `logoSlot`),
 *    so the logo goes there, at about that size;
 *  - `corner`: none of the references this piece is painted from shows a mark, so the logo stays a
 *    small corner mark on every slide;
 *  - `none`: the piece's references show a mark, but not this slide's, so the slide has no logo.
 */
export type CarouselManifestLogo =
  | { placement: 'style_mark'; box: NormalizedBox }
  | { placement: 'corner'; box: NormalizedBox }
  | { placement: 'none' }

/**
 * Review, round 2 — does this slide carry the brand's mark at all? A slide whose own style reference
 * shows none (`logo.placement === 'none'`) does not: its safe-area contract has no brand-mark region, so
 * no word there is waved through as the brand's.
 */
export function slideShowsBrandMark(
  theme: { brandMarkUrl?: string },
  manifest: Pick<CarouselReferenceManifest, 'logo'> | undefined,
): boolean {
  return Boolean(theme.brandMarkUrl?.trim()) && manifest?.logo?.placement !== 'none'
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
  targetCount: number,
): { cover: number[]; content: number[]; closing: number[] } | null {
  if (referenceCount === 0) return null
  // ENG-1081 — a complete deck STRETCHED past its own length is routed by role too: positional
  // sampling would paint the deck's closer onto a middle slide (7 slides from 4: slides 6 and 7
  // both drew the closer). Equal or shorter decks keep their exact positions.
  const stretched = profile?.referenceKind === 'complete_carousel' && targetCount > referenceCount
  if (profile?.referenceKind !== 'reference_set' && !stretched) return null
  const byRole = { cover: [] as number[], content: [] as number[], closing: [] as number[] }
  for (let index = 0; index < referenceCount; index += 1) {
    const slideClass = profile.referenceSequence.find((entry) => entry.position === index + 1)?.slideClass ?? 'content'
    byRole[slideClass].push(index)
  }
  return byRole
}

function referenceSetStyleIndex(
  byRole: { cover: number[]; content: number[]; closing: number[] },
  slide: { kind: string; position: number; endCard?: true },
  index: number,
  targetCount: number,
  referenceCount: number,
): number {
  const slideClass: CarouselReferenceSlideClass = slide.kind === 'cover' ? 'cover' : slide.kind === 'close' ? 'closing' : 'content'
  if (slideClass === 'cover' && byRole.cover.length > 0) return byRole.cover[0]
  if (slideClass === 'closing' && byRole.closing.length > 0) return byRole.closing[0]
  // ENG-995 — an end card on a set with no Ending is drawn in the deck's own look: its cover's.
  if (slide.endCard && byRole.cover.length > 0) return byRole.cover[0]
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
  const byRole = referenceSetRoleIndexes(params.input.styleProfile, params.styleReferences.length, targetCount)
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

    // ENG-2330 — a closing product slide carries the product (no end-card look: it has a picture), or the name alone
    // with no picture, whatever the set's Ending shows.
    const endCard = !slide.endCard || (slide.productClose && slide.asset?.brandProduct) ? undefined
      : slide.productClose ? 'cover' : rawEndCardLook(byRole)
    return {
      version: 1,
      slidePosition: slide.position,
      entries,
      ...(logoStamped ? { logoStamped } : {}),
      ...(endCard ? { endCard } : {}),
    }
  })
}

/**
 * ENG-995 — the look a raw-routed end card is painted in: a reference set with an Ending keeps it; one
 * with none takes its Cover (`referenceSetStyleIndex`). Any other kind of reference is sampled by
 * position and its last slide is the deck's own closing design.
 */
function rawEndCardLook(byRole: { cover: number[]; closing: number[] } | null): CarouselReferenceManifest['endCard'] {
  if (!byRole || byRole.closing.length > 0 || byRole.cover.length === 0) return 'set_ending'
  return 'cover'
}

/**
 * Staging, 29 Sep (Torchlight 10, Design 3 "Full-Bleed Hero") — the painted logo follows each slide's
 * OWN STYLE reference. Every raw manifest carried the LOGO and the prompt said nothing of where or how
 * big, so the painter set the workspace's torch mark large and centred between photo and headline on
 * all four slides (and shrank each photo window to make room), where the set shows a small masthead on
 * its cover only. Now, when the brand has a mark it has not placed itself (no `logo_placement`: that
 * setting still wins, stamped on every slide, ENG-803):
 *  - a slide whose routed STYLE reference shows a publisher's mark (its layout's `logoSlot`) keeps the
 *    LOGO, placed there at about that size;
 *  - a slide whose reference shows none, in a piece whose references show one, gets no LOGO;
 *  - a piece none of whose ROUTED references shows a mark keeps the LOGO on every slide as a small
 *    corner mark — decided per piece, never per set (review, round 1): a mark only on a reference this
 *    piece does not use must not take the logo off every slide. A piece never ends with no logo.
 * A profile that measured no layouts (an operator's attached reference) is left exactly as it was, and
 * so is a slide routed to a reference that was never measured.
 */
export function withStyleLogoPlacement(
  manifests: CarouselReferenceManifest[],
  input: Pick<CarouselRenderInput, 'styleProfile' | 'theme'>,
): CarouselReferenceManifest[] {
  const profile = input.styleProfile
  if (!profile || !input.theme.brandMarkUrl?.trim()) return manifests
  if (!profile.referenceSequence.some((entry) => entry.layout)) return manifests
  const ownLayout = (manifest: CarouselReferenceManifest) => {
    const own = manifest.entries.find((entry) => (entry.role === 'style' || entry.role === 'layout') && !isDeckReference(entry))
    return own?.position === undefined ? undefined : profile.referenceSequence.find((entry) => entry.position === own.position)?.layout
  }
  // The references THIS piece is painted from: a mark elsewhere in the set does not count.
  const pieceShowsMark = manifests.some((manifest) => ownLayout(manifest)?.logoSlot)
  return manifests.map((manifest) => {
    if (manifest.logoStamped || !manifest.entries.some((entry) => entry.role === 'logo')) return manifest
    if (!pieceShowsMark) return { ...manifest, logo: { placement: 'corner', box: { ...DEFAULT_CAROUSEL_LOGO_BOX } } }
    const layout = ownLayout(manifest)
    // Routed to no reference, or to one never measured: nothing is known of its mark, as before.
    if (!layout) return manifest
    const slot = layout.logoSlot
    if (slot) return { ...manifest, logo: { placement: 'style_mark', box: slot.box } }
    return { ...manifest, entries: manifest.entries.filter((entry) => entry.role !== 'logo'), logo: { placement: 'none' } }
  })
}

/**
 * ENG-979 — a logo the operator attached for this piece is STAMPED, never painted: the painter
 * re-letters a logo reference (ENG-758: Torchlight 10's wordmark came back as "TORCHLIGHT 10"), and
 * the operator asked for their exact file. Every slide that shows a logo keeps its placement (the
 * style's mark box, the piece's corner mark; the corner default where the style says nothing), drops
 * the LOGO reference so the painter never sees the file, and is stamped after the crop
 * (`stampLogo`), so the crop cannot cut it. A slide whose style shows no mark (`none`) stays without
 * one. The brand's own placement (`logo_placement`) already stamps every slide: left as it is, and
 * only the file differs.
 */
export function withOperatorLogoStamped(
  manifests: CarouselReferenceManifest[],
  theme: Pick<CarouselRenderInput['theme'], 'brandMarkUrl' | 'operatorLogo' | 'logoPlacement'>,
): CarouselReferenceManifest[] {
  if (!theme.operatorLogo || !theme.brandMarkUrl?.trim()) return manifests
  return stampedWhereShown(manifests, true)
}

/**
 * ENG-1501 (Amna, 20 Oct: "the logo was never placed right", so the team added it in Canva) — the
 * brand kit's own logo is STAMPED too, never painted: the exact file in the same box the painted mark
 * was asked for (the style's mark box, fitted to the logo's proportions; the corner mark where the
 * piece's style shows none), after the crop. A slide whose style shows no mark stays without one.
 * Raw mode only, where each slide's box is known (`withStyleLogoPlacement`).
 */
export function withBrandLogoStamped(
  manifests: CarouselReferenceManifest[],
  theme: Pick<CarouselRenderInput['theme'], 'brandMarkUrl'>,
): CarouselReferenceManifest[] {
  if (!theme.brandMarkUrl?.trim()) return manifests
  return stampedWhereShown(manifests, false)
}

function stampedWhereShown(manifests: CarouselReferenceManifest[], operatorLogo: boolean): CarouselReferenceManifest[] {
  return manifests.map((manifest) => {
    if (manifest.logo?.placement === 'none') return manifest
    if (manifest.logoStamped) return operatorLogo ? { ...manifest, operatorLogo: true } : manifest
    return {
      ...manifest,
      entries: manifest.entries.filter((entry) => entry.role !== 'logo'),
      logoStamped: true,
      ...(operatorLogo ? { operatorLogo: true as const } : {}),
      logo: manifest.logo ?? { placement: 'corner', box: { ...DEFAULT_CAROUSEL_LOGO_BOX } },
    }
  })
}

/**
 * ENG-979 follow-up (Andre, 3 Oct) — the operator asked for the logo on EVERY slide: a slide whose
 * style shows no logo spot (`none`) gets a small corner logo instead of none. It is STAMPED (the
 * exact file, after the crop, moved off any painted words by `brandLogoOverlay`), the attached logo
 * when there is one, else the brand kit's; the painter is told to leave that corner clear
 * (`stampedLogoRule`) and the crop keeps it in frame (ENG-993). Slides that already show a logo keep
 * it as it is. The brand's own placement (`logo_placement`) already stamps every slide: untouched.
 */
export function withLogoOnEverySlide(
  manifests: CarouselReferenceManifest[],
  theme: Pick<CarouselRenderInput['theme'], 'brandMarkUrl' | 'operatorLogo' | 'logoPlacement' | 'logoEverySlide'>,
): CarouselReferenceManifest[] {
  if (!theme.logoEverySlide || !theme.brandMarkUrl?.trim() || theme.logoPlacement) return manifests
  return manifests.map((manifest) => manifest.logo?.placement !== 'none'
    ? manifest
    : {
        ...manifest,
        entries: manifest.entries.filter((entry) => entry.role !== 'logo'),
        logoStamped: true,
        ...(theme.operatorLogo ? { operatorLogo: true as const } : {}),
        everySlideCorner: true,
        logo: { placement: 'corner', box: { ...DEFAULT_CAROUSEL_LOGO_BOX } },
      })
}

/**
 * ENG-891 (staging run 51373c39) — every style-mark placement fitted to the brand's mark at its own
 * proportions: a tall or stacked mark at the masthead slot's HEIGHT, never its width (Torchlight 10's
 * stacked mark was painted ~200 px tall into Design 3's 84 px masthead and ate the photo band). The
 * same fit, aspect source and centring the stamp and the template use (`fitLogoInBoxPx`), so a deck's
 * painted and template slides size the mark alike. `logoAspect` is width / height of the logo file.
 */
export function fitStyleMarksToLogo(
  manifests: CarouselReferenceManifest[],
  logoAspect: number,
  slide: { width: number; height: number },
): CarouselReferenceManifest[] {
  return manifests.map((manifest) => manifest.logo?.placement === 'style_mark'
    ? { ...manifest, logo: { placement: 'style_mark', box: fitLogoInNormalizedBox(manifest.logo.box, logoAspect, slide) } }
    : manifest)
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
        // The slide's own STYLE reference shows no mark: left off on purpose, not missing.
        : manifest.logo?.placement === 'none'
          ? ['workspace_logo_omitted_by_style']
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
  /** ENG-2238 — the asset id of each `signedStyleReferenceUrls` entry, same order. */
  signedStyleReferenceIds?: string[]
  mode?: CarouselAiReferenceMode
}): Promise<CarouselReferenceManifest[]> {
  const adHocStyleUrls = (params.adHocStyleReferenceUrls ?? []).filter(Boolean)
  const usingAdHocStyle = adHocStyleUrls.length > 0
  // ENG-2238 — loaded here, each URL keeps its asset id: a picture that failed to load drops out of the list, so its
  // neighbours' positions shift and the selection's index no longer names them.
  const loaded = usingAdHocStyle || params.signedStyleReferenceUrls?.length
    ? null
    : await loadSelectedStyleReferences(params.styleReferenceAssetIds, params.client)
  const styleUrls = usingAdHocStyle
    ? adHocStyleUrls
    : loaded
      ? loaded.map((reference) => reference.url)
      : params.signedStyleReferenceUrls ?? []
  // Provenance must not borrow the brand's ids for an operator's upload: a chat attachment has no
  // `brand_kit_assets` row, and labelling it with one would misattribute every downstream record.
  // Pre-signed URLs are named by the ids signed with them; without those, by the selection only when none dropped
  // out, else not at all (a count never says WHICH picture dropped out).
  const presignedIds = params.signedStyleReferenceIds?.length === styleUrls.length
    ? params.signedStyleReferenceIds
    : styleUrls.length === params.styleReferenceAssetIds.length ? params.styleReferenceAssetIds : null
  const styleAssetIdAt = (index: number): string | undefined =>
    usingAdHocStyle
      ? undefined
      : loaded
        ? loaded[index]?.id
        : presignedIds?.[index]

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
    ...(manifest.operatorLogo ? { operator_logo: true } : {}),
    ...(manifest.everySlideCorner ? { every_slide_corner: true } : {}),
    ...(manifest.logo ? { logo_placement: manifest.logo.placement } : {}),
    // ENG-995 — which look the end card was painted in (the set's Ending, or its Cover).
    ...(manifest.endCard ? { end_card: manifest.endCard } : {}),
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
      ...(entry.bodyType ? { body_type: true } : {}),
    })),
  }
}
