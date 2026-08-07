import type { SupabaseClient } from '@supabase/supabase-js'
import type { CarouselRenderInput } from '@/lib/content/carousel-render-contract'
import { loadSelectedStyleReferenceUrls } from '@/lib/content/carousel-style-profile'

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
}): Promise<CarouselReferenceManifest[]> {
  const styleUrls = await loadSelectedStyleReferenceUrls(params.styleReferenceAssetIds, params.client)
  return params.input.slides.map((slide, index) => {
    const entries: CarouselReferenceManifestEntry[] = []
    const layoutUrl = styleUrls[index]
    if (layoutUrl) {
      entries.push({
        role: 'layout',
        url: layoutUrl,
        sourceAssetId: params.styleReferenceAssetIds[index],
        position: index + 1,
      })
    }

    const adjacentIndex = styleUrls.length > 1 ? (index + 1) % styleUrls.length : -1
    const adjacentUrl = adjacentIndex >= 0 ? styleUrls[adjacentIndex] : undefined
    if (adjacentUrl && adjacentUrl !== layoutUrl) {
      entries.push({
        role: 'style',
        url: adjacentUrl,
        sourceAssetId: params.styleReferenceAssetIds[adjacentIndex],
        position: adjacentIndex + 1,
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
