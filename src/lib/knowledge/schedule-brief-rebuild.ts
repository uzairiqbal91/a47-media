/**
 * ENG-1526 — what every shelf change calls: stamp the change and schedule the brief's rebuild for
 * after the response (`after()`, the pattern `rule-route.ts` uses — a bare promise is killed when
 * the function freezes). The rebuild waits for the shelf to settle (`rebuildWhenSettled`), so the
 * route that made the change must allow for that wait plus a build: shelf routes set `maxDuration`
 * to 300.
 *
 * If the function is stopped before the rebuild ends, nothing is lost: the brief shows "out of
 * date" (its shelf stamp is older than the change) and the next change, or Rebuild, catches up.
 */
import { after } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'

import { markShelfChanged, rebuildWhenSettled } from './knowledge-brief'

export async function shelfChanged(
  client: SupabaseClient,
  params: { workspaceId: string; actorUserId: string; clientName: string },
): Promise<void> {
  const changedAt = await markShelfChanged(client, params.workspaceId)
  after(async () => {
    const outcome = await rebuildWhenSettled(client, { ...params, changedAt })
    if (outcome.status === 'built' || outcome.status === 'failed' || outcome.status === 'capped') {
      console.log('[knowledge-brief] rebuild after a shelf change', { workspaceId: params.workspaceId, ...outcome })
    }
  })
}
