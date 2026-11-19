/**
 * A video carousel saved before `carousel_frame_height` has no cut height of its own.
 * The client preview reads that field. This fills it from the carousel the piece was made
 * from: the selected variant's saved height, or the first slide's pixels. Nothing is stored.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { videoCarouselOf } from '@/lib/clip-reel/video-carousel-source'
import { snapCarouselFrameHeight } from '@/lib/content/carousel-render-contract'
import { probedCarouselFrameHeight } from '@/lib/content/carousel-slide-canvas'
import { readVariantCanvas, variantCanvasIsStored } from '@/lib/content/variant-canvas'

function firstUrl(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value
  if (!Array.isArray(value)) return null
  const url = value.find((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
  return url ?? null
}

/**
 * The frame to show for a legacy video carousel, 1350 or 1440.
 * Null when the piece already recorded a cut, is not a video carousel, or the slides could not be read.
 */
export async function legacyVideoCarouselFrameHeight(
  service: SupabaseClient,
  content: unknown,
  pieceImageUrls: readonly unknown[],
  workspaceId: string,
): Promise<number | null> {
  if (!content || typeof content !== 'object') return null
  const stored = (content as { carousel_frame_height?: unknown }).carousel_frame_height
  if (typeof stored === 'number' && Number.isInteger(stored) && stored > 0) return null
  const carouselId = videoCarouselOf(content)
  if (!carouselId || !workspaceId) return null
  const { data, error } = await service.from('content_render_variants')
    .select('render_metadata, image_urls')
    .eq('content_output_id', carouselId)
    .eq('client_workspace_id', workspaceId)
    .eq('is_selected', true)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) return null
  const variant = data as { render_metadata?: Record<string, unknown> | null; image_urls?: unknown } | null
  const metadata = variant?.render_metadata ?? null
  if (variantCanvasIsStored(metadata)) return snapCarouselFrameHeight(readVariantCanvas(metadata).height)
  const first = firstUrl(variant?.image_urls) ?? firstUrl(pieceImageUrls)
  if (!first) return null
  return probedCarouselFrameHeight(first)
}
