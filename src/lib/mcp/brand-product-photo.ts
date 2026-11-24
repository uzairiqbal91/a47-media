/**
 * ENG-2259 — the brand's product photo for a plan_ad → start_video ad.
 *
 * A brand has no product photo field. make_ad saves the product page's photo in the person's image
 * library (`source = 'mcp-product-photo'`, product-reference.ts) and sends it with the video, and the
 * video is filed under the brand. So the brand's product photo is the one on this person's newest
 * video for that brand (Ken, 23 Nov). Only the caller's own photos count: start_video only takes
 * library files the caller owns. Read-only. A failed read is "no photo", never an error.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AdBrief, AdPlanResult } from '@/lib/ads/plan-ad'
import type { McpVideoStartInput } from '@/lib/mcp/video-catalog'

/** How many of the brand's newest videos are looked through. A captioned copy has no references, so a few. */
const RECENT_VIDEOS = 20
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
/** start_video copies a library image to `{publisher}/uploads/mcp-ref-{id}.{ext}` (video-references.ts). */
const REFERENCE_COPY = new RegExp(`/uploads/mcp-ref-(${UUID})\\.[a-z0-9]+$`, 'i')

export const PRODUCT_PHOTO_SOURCE = 'mcp-product-photo'

export const PRODUCT_PHOTO_ATTACHED =
  'Product photo: this brand\'s product photo (from its last make_ad ad) goes in as @Image 1, so the video keeps the real product.'

export const NO_PRODUCT_PHOTO =
  'No product photo: none was attached and this brand has none saved yet, so the video model draws the product from the words alone and it may not match the real one. To use the real product, run make_ad with its product link once, or attach a product photo as reference_image.'

function referenceUrls(options: unknown): string[] {
  if (!options || typeof options !== 'object') return []
  const opts = options as Record<string, unknown>
  const urls: string[] = []
  if (Array.isArray(opts.references)) {
    for (const entry of opts.references as unknown[]) {
      const ref = entry && typeof entry === 'object' ? (entry as { url?: unknown; role?: unknown }) : null
      if (ref && ref.role === 'reference_image' && typeof ref.url === 'string') urls.push(ref.url)
    }
  }
  if (Array.isArray(opts.referenceImageUrls)) {
    urls.push(...opts.referenceImageUrls.filter((url): url is string => typeof url === 'string'))
  }
  return urls
}

/** The library ids of the reference images a video was sent with, in order. */
export function referenceImageIds(options: unknown): string[] {
  return referenceUrls(options).flatMap((url) => {
    const match = REFERENCE_COPY.exec(url.split('?')[0])
    return match ? [match[1].toLowerCase()] : []
  })
}

/** This person's product photo on their newest video for the brand, or null. */
export async function findBrandProductPhoto(
  service: SupabaseClient,
  publisherId: string,
  workspaceId: string,
): Promise<string | null> {
  try {
    const { data: videos, error } = await service
      .from('ai_video_generations')
      .select('id, options, created_at')
      .eq('publisher_id', publisherId)
      .eq('client_workspace_id', workspaceId)
      .order('created_at', { ascending: false })
      .limit(RECENT_VIDEOS)
    if (error || !Array.isArray(videos)) return null
    const ordered = [...new Set(videos.flatMap((video) => referenceImageIds((video as { options?: unknown }).options)))]
    if (ordered.length === 0) return null
    const { data: photos, error: photoError } = await service
      .from('ai_image_generations')
      .select('id')
      .in('id', ordered)
      .eq('publisher_id', publisherId)
      .eq('source', PRODUCT_PHOTO_SOURCE)
      .eq('status', 'completed')
      .is('deleted_at', null)
    if (photoError || !Array.isArray(photos)) return null
    const usable = new Set(photos.map((photo) => String((photo as { id: unknown }).id).toLowerCase()))
    return ordered.find((id) => usable.has(id)) ?? null
  } catch (error) {
    console.error('[mcp/brand-product-photo] lookup failed', error instanceof Error ? error.message : 'unknown')
    return null
  }
}

/**
 * plan_ad: when a video plan for a brand names no library image, the brand's product photo goes in as
 * @Image 1 (the brief gets `productImage` and `productPhotoId`, and is planned again). A plan with no
 * product image says so in its notes, before any quote. The image template and a plan that already
 * names its images are left as they are.
 */
export async function planWithBrandProductPhoto(input: {
  brief: AdBrief
  result: AdPlanResult
  workspaceId: string | undefined
  plan: (brief: AdBrief) => AdPlanResult
  find: (workspaceId: string) => Promise<string | null>
}): Promise<{ brief: AdBrief; result: AdPlanResult; note: string | null }> {
  const { brief, result, workspaceId } = input
  if (!result.ok || result.plan.medium !== 'video' || brief.productImage) return { brief, result, note: null }
  if (workspaceId && !brief.personImage) {
    const photoId = await input.find(workspaceId)
    if (photoId) {
      const withPhoto: AdBrief = { ...brief, productImage: true, productPhotoId: photoId }
      const again = input.plan(withPhoto)
      if (again.ok && again.plan.medium === 'video') return { brief: withPhoto, result: again, note: PRODUCT_PHOTO_ATTACHED }
    }
  }
  return { brief, result, note: NO_PRODUCT_PHOTO }
}

type VideoAsk = Pick<McpVideoStartInput, 'references' | 'photo' | 'photoToken' | 'referenceChoice'>

function attachedNothing(video: VideoAsk): boolean {
  return (video.references?.length ?? 0) === 0 && !video.photo && !video.photoToken && video.referenceChoice == null
}

/**
 * start_video with a saved plan: the plan's product photo goes in as the first reference_image when
 * the caller attached nothing, and the reply (the quote first) says whether the ad has a product photo.
 */
export function withPlanProductPhoto<T extends VideoAsk>(
  video: T,
  brief: Record<string, unknown>,
): { video: T; line: string | null } {
  if (!attachedNothing(video)) return { video, line: null }
  const photoId = typeof brief.productPhotoId === 'string' ? brief.productPhotoId : null
  if (photoId) return { video: { ...video, references: [{ id: photoId, role: 'reference_image' }] }, line: PRODUCT_PHOTO_ATTACHED }
  return { video, line: brief.productImage === true ? null : NO_PRODUCT_PHOTO }
}
