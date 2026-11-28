import type { SupabaseClient } from '@supabase/supabase-js'
import { linkGenerationToWorkspace } from '@/lib/agent/media-bridge'

/**
 * ENG-2194: files an ad video under a brand and opens its Mission Control card with the `creative`
 * class, so Post works there. Used by make_ad (chat and ad automations) and by the auto-check remake.
 *
 * The class is Andre's decision (18 Nov): an AI product ad posts after the normal approval in Mission
 * Control. It is written here, by the server, and never kept on the video row, which its owner can
 * write. Left to the save step's backfill, the card had no class and the publish gate refused it.
 *
 * Throws only when the brand could not be saved on the caller's own video. A card that could not be
 * opened is logged: the brand is saved, and the backfill opens the card later without a class.
 */
export async function fileAdUnderBrand(
  client: SupabaseClient,
  input: {
    publisherId: string
    generationId: string
    workspaceId: string
    title?: string
    /** ENG-2423: clip length for the feed card's format label (15s story → "30-second video"). */
    durationSec?: number
  },
): Promise<void> {
  const { publisherId, generationId, workspaceId } = input
  const { data, error } = await client
    .from('ai_video_generations')
    .update({ client_workspace_id: workspaceId })
    .eq('id', generationId)
    .eq('publisher_id', publisherId)
    .select('id')
    .maybeSingle()
  if (error) throw new Error(error.message)
  // No row means the video is not this caller's. Nothing else may then write to it.
  if (!data) throw new Error('the video is not this account\'s')
  try {
    const link = await linkGenerationToWorkspace({
      serviceClient: client,
      workspaceId,
      actorUserId: publisherId,
      generationRef: { table: 'ai_video_generations', id: generationId },
      modality: 'video',
      title: input.title?.trim() || 'Ad',
      contentClass: 'creative',
      ...(typeof input.durationSec === 'number' && input.durationSec > 0
        ? { durationSeconds: input.durationSec }
        : {}),
    })
    if (!link.linked) {
      console.error('[ads/brand-ad-card] card was not opened', { publisherId, id: generationId, reason: link.reason })
    }
  } catch (error) {
    console.error('[ads/brand-ad-card] card was not opened', {
      publisherId,
      id: generationId,
      message: error instanceof Error ? error.message : 'unknown',
    })
  }
}
