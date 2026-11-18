/**
 * ENG-2136 — `start_video` with a brand. The brand is chosen (`chooseVideoBrand`) before any quote or
 * charge, then the video is started with `startVideo` (without the brand fields) and filed under it.
 * Kept apart from brand-videos.ts so `my_brand` does not load the video start route.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { MediaLinkResult } from '@/lib/mcp/b2c-media-links'
import { fileAdUnderBrand } from '@/lib/ads/brand-ad-card'
import { cardTitle, chooseVideoBrand, type BrandVideoDeps, type VideoBrandChoice } from '@/lib/mcp/brand-videos'
import { startVideo } from '@/lib/mcp/start-media'
import type { McpVideoStartInput } from '@/lib/mcp/video-catalog'

/** The brand a video of this person's is filed under, or null (none, or not readable: filing then decides). */
async function videoBrandOf(service: SupabaseClient, publisherId: string, id: string): Promise<string | null> {
  const { data } = await service
    .from('ai_video_generations')
    .select('client_workspace_id')
    .eq('id', id)
    .eq('publisher_id', publisherId)
    .maybeSingle()
  const value = (data as { client_workspace_id?: unknown } | null)?.client_workspace_id
  return typeof value === 'string' ? value : null
}

function withLine(result: MediaLinkResult, line: string): MediaLinkResult {
  return { ...result, text: `${line}\n${result.text}` }
}

/** `start_video` with a brand: the brand is chosen before any quote or charge, and the video filed after it starts. */
export async function startVideoForBrand(
  service: SupabaseClient,
  publisherId: string,
  input: McpVideoStartInput & VideoBrandChoice,
  deps: BrandVideoDeps & { start?: typeof startVideo; filedBrand?: typeof videoBrandOf } = {},
): Promise<MediaLinkResult> {
  const { workspaceId: requested, library, ...video } = input
  const brand = await chooseVideoBrand(service, publisherId, { workspaceId: requested, library }, deps)
  if (!brand.ok) return brand.isError ? { text: brand.text, error: true } : { text: brand.text }

  const result = await (deps.start ?? startVideo)(publisherId, video)
  if (brand.workspaceId === null) return brand.note ? withLine(result, brand.note) : result

  const id = result.item?.id
  // A quote or a refusal: name the brand, so a yes is a yes for this brand.
  if (!id || result.error) return withLine(result, `Brand: ${brand.name}.`)
  // A replayed start returns an earlier video. One already filed under another brand stays there.
  const filedUnder = await (deps.filedBrand ?? videoBrandOf)(service, publisherId, id)
  if (filedUnder && filedUnder !== brand.workspaceId) {
    return withLine(result, `This video is already filed under another brand, so it stays there. It was not filed under ${brand.name}.`)
  }
  try {
    await (deps.file ?? fileAdUnderBrand)(service, {
      publisherId,
      generationId: id,
      workspaceId: brand.workspaceId,
      title: cardTitle(video.prompt),
    })
  } catch (error) {
    console.error('[mcp/brand-videos] video was not filed', { id, message: error instanceof Error ? error.message : 'unknown' })
    return withLine(
      result,
      `Brand: ${brand.name}. The video could not be filed under it just now, so it is in your library. Move it with my_brand, workspaceId and fileVideos.`,
    )
  }
  return withLine(result, `Brand: ${brand.name}. It shows on ${brand.name}'s Ads page and in Mission Control, where it can be posted.`)
}
