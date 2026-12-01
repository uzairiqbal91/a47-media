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
  const rows = (data ?? []) as Array<Parameters<typeof approvedPreviewFromPiece>[0]>
  const switchedOff = await switchedOffPhotos(service, workspaceId, rows)
  // A link outside the hosts the painter may fetch is no photo: signPath would drop it.
  return pickPreviewStory(rows, (photo) => (isWebLink(photo) ? isAllowedImageHost(photo) : !switchedOff(photo)))
}

const isWebLink = (photo: string) => /^https?:\/\//i.test(photo)

/**
 * ENG-2511 — a stored photo the owner switched off is not used for a preview either. When the check
 * cannot be read, no stored photo is used (the round paints flat colour, as it did before).
 */
async function switchedOffPhotos(
  service: SupabaseClient,
  workspaceId: string,
  rows: Array<Parameters<typeof approvedPreviewFromPiece>[0]>,
): Promise<(photo: string) => boolean> {
  const stored = [...new Set(rows.flatMap((row) => approvedPreviewFromPiece(row)?.photos ?? []).filter((photo) => !isWebLink(photo)))]
  if (stored.length === 0) return () => false
  const { data, error } = await service
    .from('brand_kit_assets')
    .select('storage_path')
    .eq('client_workspace_id', workspaceId)
    .eq('is_usable', false)
    .in('storage_path', stored)
  if (error) return () => true
  const off = new Set(((data ?? []) as Array<{ storage_path: string | null }>).map((row) => row.storage_path))
  return (photo) => off.has(photo)
}
