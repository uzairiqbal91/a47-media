import type { SupabaseClient } from '@supabase/supabase-js'

import { mcImageRunOf, type McImageObject } from '@/lib/storage/mc-image-object'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * ENG-588 step 2 — may `userId` have this stored Mission Control picture (`A47`, `hero-images`) read
 * for them with the service client? The object's run, taken from its folder, decides, by the same
 * rule as the piece detail and the image-download routes: a workspace run needs workspace access
 * (`resolveWorkspaceActor`: the creator, staff, or an external reviewer allowlisted for THAT
 * workspace); a run with no workspace needs its publisher. Everything else is no: a path outside the
 * run folders (presenter portraits, legacy uploads), an unknown run, a lookup error.
 *
 * The run's `client_workspace_id` is the tenant anchor (owners cannot re-point it,
 * `20260723_runs_block_workspace_reanchor.sql`), so the answer cannot be steered by a caller.
 */
export async function viewerMayReadMcImage(
  service: SupabaseClient,
  userId: string,
  object: McImageObject,
): Promise<boolean> {
  const runId = mcImageRunOf(object.bucket, object.path)
  if (!runId || !RUN_ID.test(runId)) return false
  const { data, error } = await service
    .from('runs')
    .select('publisher_id, client_workspace_id')
    .eq('id', runId)
    .maybeSingle()
  if (error || !data) return false
  const run = data as { publisher_id?: string | null; client_workspace_id?: string | null }
  if (run.client_workspace_id) {
    const actor = await resolveWorkspaceActor(run.client_workspace_id, userId, service)
    return actor.ok
  }
  return typeof run.publisher_id === 'string' && run.publisher_id === userId
}
