import { start } from 'workflow/api'

import { loadUnarchivedWorkspaceOwners } from './store'
import { createServiceClient } from '@/lib/supabase/service'
import { preferenceDreamWorkflow } from '@/workflows/preference-dream'

const START_BATCH = 50

export interface OvernightDreamWorkspaceResult {
  workspaceId: string
  started: boolean
  runId?: string
  error?: string
}

export interface OvernightDreamResult {
  eligible: number
  started: number
  errors: number
  workspaces: OvernightDreamWorkspaceResult[]
}

/**
 * Kick one durable dream pipeline per live desk. The cron must not scan
 * chats itself — each workspace owns its own Workflow DevKit run, which
 * then walks that desk's open threads. Dynamic: 6 desks today, 20 later,
 * still one `start()` each.
 *
 * New because: a shared 800s cron loop let one slow desk starve the others.
 */
export async function dispatchOvernightDreams(): Promise<OvernightDreamResult> {
  const client = await createServiceClient()
  const owners = await loadUnarchivedWorkspaceOwners(client)
  const workspaces: OvernightDreamWorkspaceResult[] = []
  let started = 0
  let errors = 0

  for (let i = 0; i < owners.length; i += START_BATCH) {
    const batch = owners.slice(i, i + START_BATCH)
    const settled = await Promise.allSettled(
      batch.map(async (owner) => {
        const run = await start(preferenceDreamWorkflow, [
          { workspaceId: owner.id, actorUserId: owner.created_by },
        ])
        return { workspaceId: owner.id, runId: run.runId }
      }),
    )
    for (let j = 0; j < settled.length; j++) {
      const owner = batch[j]
      const result = settled[j]
      if (!owner || !result) continue
      if (result.status === 'fulfilled') {
        started += 1
        workspaces.push({
          workspaceId: owner.id,
          started: true,
          runId: result.value.runId,
        })
        continue
      }
      errors += 1
      const message =
        result.reason instanceof Error ? result.reason.message : 'dream start failed'
      console.error(`[preference-dream] start ${owner.id}:`, message)
      workspaces.push({ workspaceId: owner.id, started: false, error: message })
    }
  }

  return {
    eligible: owners.length,
    started,
    errors,
    workspaces,
  }
}
