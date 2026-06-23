import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * After a reference image is regenerated, the shots that already CONSUMED it
 * (have a keyframe/render) are inconsistent with the new image: flag them stale
 * + dequeue any queued render so the user is prompted to regenerate. Not-yet-
 * keyframed shots pick up the new reference when they're generated, so they're
 * left alone. Returns the number of shots staled (the `affectedShots` count).
 *
 * Does NOT auto-regenerate (that would spend credits silently). Uses the
 * service client — callers must verify reference ownership first.
 */
export async function applyReferenceRegenCascade(
  serviceClient: SupabaseClient,
  referenceId: string,
): Promise<number> {
  const { data: linked } = await serviceClient
    .from('story_shot_references')
    .select('shot_id')
    .eq('reference_asset_id', referenceId)
  const shotIds = Array.from(new Set((linked ?? []).map(r => r.shot_id as string)))
  if (shotIds.length === 0) return 0

  const { data: staled } = await serviceClient
    .from('story_shots')
    .update({ stale: true })
    .in('id', shotIds)
    .neq('keyframe_status', 'none')
    .select('id')
  const staledIds = (staled ?? []).map(s => s.id as string)
  if (staledIds.length === 0) return 0

  // Dequeue only the shots we actually staled (not the full linked set) so the
  // code matches its intent. Surface a failure: a silent error here leaves a
  // stale shot still queued, so its render fires on the OLD reference.
  const { error: dequeueError } = await serviceClient
    .from('story_shots')
    .update({ video_status: 'none' })
    .in('id', staledIds)
    .eq('video_status', 'queued')
  if (dequeueError) {
    console.error('[story-studio] reference-regen dequeue failed', { referenceId, error: dequeueError.message })
  }
  return staledIds.length
}
