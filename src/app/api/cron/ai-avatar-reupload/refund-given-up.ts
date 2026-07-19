/**
 * Give-up-and-refund helper for the AI-avatar reupload cron.
 *
 * Extracted out of `route.ts` because Next 16 rejects any non-handler export from a Route module
 * ("… is not a valid Route export field" — it fails the build type-check). This is the only place it
 * lived, and the cron GET handler + its test both import it from here.
 */
import { createServiceClient } from '@/lib/supabase/server'
import { refundAvatarCredits } from '@/lib/credits/refund-avatar-credits'
import { syncGenerationFeedRow } from '@/lib/agent/media-bridge'

const REUPLOAD_GIVEUP_MS = 7 * 24 * 60 * 60 * 1000 // HeyGen CDN gone after ~7 days

/**
 * Give up on reuploads whose HeyGen CDN URL is surely expired (>7 days) and
 * refund the user for the lost video (#275).
 *
 * The flip-to-`failed` and the give-up set are ONE atomic statement: an
 * `UPDATE … WHERE reupload_status='pending' AND completed_at<expired RETURNING …`
 * so the rows we refund are EXACTLY the rows this run claimed (flipped). A
 * separate SELECT-then-UPDATE would let a row whose status changes between the two
 * queries (e.g. a concurrent reupload succeeding, or another row newly expiring)
 * desync the refunded set from the failed set — refunding a row that was never
 * failed, or failing one that was never refunded. `refundAvatarCredits` is also
 * idempotent (RPC -1 sentinel = already refunded), so a cron re-run is a safe
 * no-op; a `false` return means "already refunded or a logged RPC error" — NOT a
 * hard failure — so we only count successes and never throw out of the cron.
 */
export async function refundGivenUpReuploads(
  sc: Awaited<ReturnType<typeof createServiceClient>>,
): Promise<{ gaveUp: number; refunded: number }> {
  const expiredBefore = new Date(Date.now() - REUPLOAD_GIVEUP_MS).toISOString()

  // Atomic claim: flip pending→failed AND return exactly the rows this run flipped.
  const { data: flipped } = await sc
    .from('ai_avatar_generations')
    .update({ reupload_status: 'failed' })
    .eq('reupload_status', 'pending')
    .lt('completed_at', expiredBefore)
    .select('id, publisher_id, credits_charged, client_workspace_id')

  const rows = flipped ?? []
  if (rows.length === 0) return { gaveUp: 0, refunded: 0 }

  let refunded = 0
  for (const row of rows) {
    const ok = await refundAvatarCredits(
      sc,
      row.id as string,
      row.publisher_id as string,
      row.credits_charged as number,
      '7-day CDN URL expiry give-up',
    )
    if (ok) refunded++
    // The avatar render completed but the CDN video is gone and we've refunded — the deliverable is
    // lost. Mark the agent feed row + its run terminally failed (markFailed) so it can't sit at
    // 'processing' forever.
    if (row.client_workspace_id) {
      await syncGenerationFeedRow(sc, {
        table: 'ai_avatar_generations',
        id: row.id as string,
        workspaceId: row.client_workspace_id as string,
        actorUserId: row.publisher_id as string,
        markFailed: true,
      }).catch((e) => console.warn('[ai-avatar-reupload] feed sync (give-up) miss', row.id, e instanceof Error ? e.message : e))
    }
  }

  console.log(
    `[ai-avatar-reupload] gave up on ${rows.length} expired reupload(s), refunded ${refunded}`,
  )
  return { gaveUp: rows.length, refunded }
}
