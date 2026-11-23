/**
 * ENG-2202 — `start_image` with a brand. The brand is chosen (`chooseImageBrand`) before anything is
 * charged, then the picture is made with `startImage` (without the brand fields) and saved under it.
 * Kept apart from brand-images.ts so `my_brand` does not load the image start route.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { MediaLinkResult } from '@/lib/mcp/b2c-media-links'
import type { BrandVideoDeps } from '@/lib/mcp/brand-videos'
import { chooseImageBrand, saveImagesUnderBrand, type ImageBrandChoice } from '@/lib/mcp/brand-images'
import { openBrandImagePieces } from '@/lib/social/brand-image-piece'
import { startImage, type ImageStart } from '@/lib/mcp/start-media'

function withLine(result: MediaLinkResult, line: string): MediaLinkResult {
  return { ...result, text: `${line}\n${result.text}` }
}

/** `start_image` with a brand: the brand is chosen before any charge, and the pictures saved under it after. */
export async function startImageForBrand(
  service: SupabaseClient,
  publisherId: string,
  input: ImageStart & ImageBrandChoice,
  deps: BrandVideoDeps & { start?: typeof startImage; save?: typeof saveImagesUnderBrand; openPieces?: typeof openBrandImagePieces } = {},
): Promise<MediaLinkResult> {
  const { workspaceId, library, ...image } = input
  const brand = await chooseImageBrand(service, publisherId, { workspaceId, library }, deps)
  if (!brand.ok) return brand.isError ? { text: brand.text, error: true } : { text: brand.text }

  const started = await (deps.start ?? startImage)(publisherId, image)
  if (brand.workspaceId === null) return brand.note ? withLine(started, brand.note) : started

  const ids = started.startedIds ?? (started.item?.id ? [started.item.id] : [])
  // A refusal, a start that made nothing, or a picture that failed: there is nothing to file.
  if (started.error || ids.length === 0 || started.item?.status === 'failed') return started
  let saved: string[]
  try {
    saved = await (deps.save ?? saveImagesUnderBrand)(service, { publisherId, workspaceId: brand.workspaceId, ids })
  } catch (error) {
    console.error('[mcp/brand-images] picture was not filed', { count: ids.length, message: error instanceof Error ? error.message : 'unknown' })
    return withLine(
      started,
      `Brand: ${brand.name}. The picture could not be filed under it just now, so it is in your library. Move it with my_brand, workspaceId and fileImages.`,
    )
  }
  // Each picture's post, so it can be posted from the Ads page, Mission Control and post_it. Best effort.
  if (saved.length > 0) await (deps.openPieces ?? openBrandImagePieces)(service, brand.workspaceId, saved)
  // A replayed start returns earlier pictures. One already filed under another brand stays there.
  if (saved.length === 0) {
    return withLine(started, `This picture is already filed under another brand, so it stays there. It was not filed under ${brand.name}.`)
  }
  if (saved.length < ids.length) {
    return withLine(started, `Brand: ${brand.name}. Some of these pictures were already filed under another brand, so they stay there. The others show on ${brand.name}'s Ads page, where they can be posted.`)
  }
  return withLine(started, `Brand: ${brand.name}. ${ids.length === 1 ? 'It shows' : 'They show'} on ${brand.name}'s Ads page, where ${ids.length === 1 ? 'it' : 'they'} can be posted.`)
}
