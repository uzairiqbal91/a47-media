import type { SupabaseClient } from '@supabase/supabase-js'
import type { CarouselRenderInput } from '@/lib/content/carousel-render-contract'
import {
  loadSelectedStyleReferenceUrls,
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
}

export interface CarouselReferenceManifest {
  version: 1
  slidePosition: number
  entries: CarouselReferenceManifestEntry[]
}

export interface RawCarouselStyleReference {
  url: string
  sourceAssetId?: string
}

/**
 * Pure raw-reference routing shared by production and the ENG-375 audit harness.
 * Equal counts preserve positions; mismatched counts sample the complete reference sequence.
 */
export function buildRawCarouselReferenceManifests(params: {
  input: CarouselRenderInput
  styleReferences: RawCarouselStyleReference[]
  contentReferenceUrls?: Array<string | undefined>
}): CarouselReferenceManifest[] {
  const targetCount = params.input.slides.length
  return params.input.slides.map((slide, index) => {
    const entries: CarouselReferenceManifestEntry[] = []
    if (params.styleReferences.length > 0) {
      const styleIndex = params.styleReferences.length === 1 || targetCount <= 1
        ? 0
        : Math.round(index * (params.styleReferences.length - 1) / (targetCount - 1))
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

    const logoUrl = safeReferenceUrl(params.input.theme.brandMarkUrl)
    if (logoUrl && !entries.some((entry) => entry.url === logoUrl)) {
      entries.push({ role: 'logo', url: logoUrl })
    }

    return { version: 1, slidePosition: slide.position, entries }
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
    ...(hasWorkspaceLogo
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
  mode?: CarouselAiReferenceMode
}): Promise<CarouselReferenceManifest[]> {
  const styleUrls = await loadSelectedStyleReferenceUrls(params.styleReferenceAssetIds, params.client)

  if (params.mode === 'raw') {
    return buildRawCarouselReferenceManifests({
      input: params.input,
      styleReferences: styleUrls.map((url, index) => ({
        url,
        sourceAssetId: params.styleReferenceAssetIds[index],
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
    if (
      matchingReferences.length > 0
      && (profile?.referenceKind !== 'single_image_seed' || !singleSeedLayoutUsed)
    ) {
      const cursorKey = slideRole ?? slideClass
      const cursor = roleCursors.get(cursorKey) ?? 0
      layoutIndex = matchingReferences[cursor % matchingReferences.length].referenceIndex
      roleCursors.set(cursorKey, cursor + 1)
      if (profile?.referenceKind === 'single_image_seed') singleSeedLayoutUsed = true
    } else if (profile?.referenceKind !== 'single_image_seed' && styleUrls[index]) {
      layoutIndex = index
    }
    const layoutUrl = layoutIndex !== undefined ? styleUrls[layoutIndex] : undefined
    if (layoutUrl && layoutIndex !== undefined) {
      entries.push({
        role: 'layout',
        url: layoutUrl,
        sourceAssetId: params.styleReferenceAssetIds[layoutIndex],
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
        sourceAssetId: params.styleReferenceAssetIds[echo.referenceIndex],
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

    const logoUrl = safeReferenceUrl(params.input.theme.brandMarkUrl)
    if (logoUrl && !entries.some((entry) => entry.url === logoUrl)) {
      entries.push({ role: 'logo', url: logoUrl })
    }

    return { version: 1, slidePosition: slide.position, entries: entries.slice(0, 4) }
  })
}

export function sanitizeCarouselReferenceManifest(manifest: CarouselReferenceManifest): Record<string, unknown> {
  return {
    version: manifest.version,
    slide_position: manifest.slidePosition,
    entries: manifest.entries.map((entry, index) => ({
      index,
      role: entry.role,
      source_asset_id: entry.sourceAssetId,
      source_host: (() => {
        try { return new URL(entry.url).hostname } catch { return undefined }
      })(),
      source_url: entry.sourceUrl,
      position: entry.position,
    })),
  }
}
