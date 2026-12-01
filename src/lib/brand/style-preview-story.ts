/**
 * ENG-2510 — the one approved post a picture round is previewed on. The round reads it before it
 * paints (`style-generation-run`), and the Start step and the start route use the same lookup to
 * refuse a round before it opens, so "has an approved post" means one thing everywhere.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { isAllowedImageHost } from '@/lib/ai/ai-image-models'
import { approvedPreviewFromPiece, pickPreviewStory } from '@/lib/brand/style-generation-plan'
import type { StyleGenerationInputs } from '@/lib/brand/style-generation-contract'

/** What the Start step shows, and what the start route answers, when a brand has no approved post. */
export const NO_APPROVED_POST = 'Approve a post first. Style sets are previewed on one of your approved posts.'

export async function loadPreviewStory(service: SupabaseClient, workspaceId: string): Promise<StyleGenerationInputs['story']> {
  const { data, error } = await service
    .from('content_outputs')
    .select('id, carousel_copy, hero_image, content, generated_image_urls, reviewed_at')
    .eq('client_workspace_id', workspaceId)
    .eq('is_current', true)
    .in('review_status', ['approved', 'published'])
    .order('reviewed_at', { ascending: false, nullsFirst: false })
    .limit(8)
  if (error) throw new Error(`style generations: could not read an approved piece: ${error.message}`)
  // A link outside the hosts the painter may fetch is no photo: signPath would drop it.
  return pickPreviewStory((data ?? []) as Array<Parameters<typeof approvedPreviewFromPiece>[0]>, (photo) => !/^https?:\/\//i.test(photo) || isAllowedImageHost(photo))
}
