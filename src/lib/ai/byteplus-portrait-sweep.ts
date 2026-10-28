import type { SupabaseClient } from '@supabase/supabase-js'
import {
  notePortraitReleaseTry,
  PORTRAIT_RELEASE_RETRY_MS,
  releaseVirtualPortraits,
  sweepOrphanPortraits,
} from '@/lib/ai/byteplus-library'

/**
 * Releases the virtual portraits BytePlus still holds for videos that no longer need them.
 * It runs from its own cron: the reupload cron returns early whenever no video is waiting to be
 * saved, so a release sweep inside it could go days without running (ENG-1688).
 */
export async function sweepVirtualPortraits(client: SupabaseClient): Promise<{ released: number; orphans: number }> {
  // ENG-1688: oldest attempt first, and a release that could not finish waits 30 minutes before
  // its next try. Stuck videos cannot hold the 5 places every run, and a short BytePlus outage
  // is not given up after a few minutes.
  const releaseRetryCutoff = new Date(Date.now() - PORTRAIT_RELEASE_RETRY_MS).toISOString()
  const releaseDue = `options->>virtualPortraitReleaseTriedAt.is.null,options->>virtualPortraitReleaseTriedAt.lt.${releaseRetryCutoff}`
  // ENG-1691: a finished render needs its portrait no more, even when our own copy of the file
  // failed. A save still running is left to the save, which releases on success.
  const { data: heldPortraits } = await client
    .from('ai_video_generations')
    .select('id, publisher_id, options, account_index')
    .eq('status', 'completed')
    .in('reupload_status', ['completed', 'failed'])
    .contains('options', { virtualPortraitRelease: 'pending' })
    .or(releaseDue)
    .order('options->>virtualPortraitReleaseTriedAt', { ascending: true, nullsFirst: true })
    .limit(5)
  // ENG-1688: a video that failed or was cancelled never reaches the stored-copy release, so
  // its portraits used to stay on BytePlus for good and fill the asset room. Release them too.
  const { data: endedPortraits } = await client
    .from('ai_video_generations')
    .select('id, publisher_id, options, account_index')
    .in('status', ['failed', 'cancelled'])
    .contains('options', { virtualPortraitRelease: 'pending' })
    .or(releaseDue)
    .order('options->>virtualPortraitReleaseTriedAt', { ascending: true, nullsFirst: true })
    .limit(5)
  let released = 0
  for (const held of [...(heldPortraits ?? []), ...(endedPortraits ?? [])]) {
    try {
      await releaseVirtualPortraits(client, held.publisher_id, held.id, held.options, held.account_index ?? 0)
      released += 1
    } catch (err) {
      console.error('[portrait-sweep] virtual portrait release failed:', held.id, err instanceof Error ? err.message : err)
      await notePortraitReleaseTry(client, held.publisher_id, held.id, held.options)
        .catch(noteErr => console.error('[portrait-sweep] release attempt not recorded:', held.id, noteErr instanceof Error ? noteErr.message : noteErr))
    }
  }

  let orphans = 0
  try {
    orphans = await sweepOrphanPortraits(client)
  } catch (err) {
    console.error('[portrait-sweep] orphan sweep failed:', err instanceof Error ? err.message : err)
  }
  return { released, orphans }
}
