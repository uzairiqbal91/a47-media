import type { SupabaseClient } from '@supabase/supabase-js'
import {
  AD_VIDEO_FORCE_COPYRIGHT_MESSAGE,
  AD_VIDEO_FORCE_FAIL_OPTION,
  AD_VIDEO_FORCE_FAIL_VALUE,
  adVideoForceFailEnabled,
  forceAdWorkspaceFromHeaders,
} from '@/lib/ads/force-ad-video-fail'
import { reconcileGenerationFailure } from '@/lib/ai/reconcile-generation-failure'

/** True when this video start must skip BytePlus and sit in processing for the failure path. */
export async function forcedAdCopyrightApplies(
  client: SupabaseClient,
  headers: Headers,
): Promise<boolean> {
  const workspaceId = forceAdWorkspaceFromHeaders(headers)
  if (!workspaceId) return false
  const { data, error } = await client
    .from('client_workspaces')
    .select('is_test')
    .eq('id', workspaceId)
    .maybeSingle()
  if (error) {
    console.error('[ai-videos] force-fail workspace read failed', error.message)
    return false
  }
  return data?.is_test === true
}

/**
 * After the automation has saved last_result_id and its A47 ledger row, fail the
 * parked generation through the same processing → failed path as a real Seedance miss.
 */
export async function failParkedAdVideo(
  client: SupabaseClient,
  generationId: string,
): Promise<void> {
  if (!adVideoForceFailEnabled()) return
  try {
    const { data, error } = await client
      .from('ai_video_generations')
      .select('id, status, credit_cost, publisher_id, options')
      .eq('id', generationId)
      .maybeSingle()
    if (error || !data || data.status !== 'processing') return
    const options = data.options
    if (!options || typeof options !== 'object' || Array.isArray(options)) return
    if ((options as Record<string, unknown>)[AD_VIDEO_FORCE_FAIL_OPTION] !== AD_VIDEO_FORCE_FAIL_VALUE) return
    await reconcileGenerationFailure(
      client,
      { id: data.id as string, credit_cost: data.credit_cost as number },
      data.publisher_id as string,
      undefined,
      AD_VIDEO_FORCE_COPYRIGHT_MESSAGE,
    )
  } catch (error) {
    console.error('[automation] parked ad video was not failed', generationId, error instanceof Error ? error.message : 'unknown')
  }
}
