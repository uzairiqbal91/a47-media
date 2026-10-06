import { start } from 'workflow/api'

import {
  claimPreferenceDream,
  EMPTY_PREFERENCE_DREAM_HASH,
  finishPreferenceDream,
  loadPreferenceDreamFingerprints,
  loadPreferenceDreamStates,
  preferenceDreamShouldSkip,
} from './dream-state'
import { loadUnarchivedWorkspaceOwners } from './store'
import { createServiceClient } from '@/lib/supabase/service'
import { preferenceDreamWorkflow } from '@/workflows/preference-dream'

const START_BATCH = 50

export interface OvernightDreamWorkspaceResult {
  workspaceId: string
  started: boolean
  skipped?: boolean
  runId?: string
  error?: string
}

export interface OvernightDreamResult {
  eligible: number
  skipped: number
  started: number
  errors: number
  /** User-message windows on desks this tick did not re-distill. */
  skippedWindows: number
  /** User-message windows on desks this tick started. Each window is one Haiku call. */
  startedWindows: number
  workspaces: OvernightDreamWorkspaceResult[]
}

/**
 * Kick one durable dream pipeline per live desk whose user-message windows
 * changed since its last dream. Unchanged desks are claimed as skipped and
 * never call the model. The cron still only `start()`s work; each changed
 * desk runs `preferenceDreamWorkflow` on its own.
 */
export async function dispatchOvernightDreams(): Promise<OvernightDreamResult> {
  const client = await createServiceClient()
  const [owners, fingerprints, states] = await Promise.all([
    loadUnarchivedWorkspaceOwners(client),
    loadPreferenceDreamFingerprints(client),
    loadPreferenceDreamStates(client),
  ])
  const fingerprintById = new Map(fingerprints.map((row) => [row.workspaceId, row]))
  const stateById = new Map(states.map((row) => [row.workspaceId, row]))
  const now = Date.now()

  const due: Array<{
    id: string
    created_by: string
    inputHash: string
    windows: number
  }> = []
  const results = new Map<string, OvernightDreamWorkspaceResult>()
  let skipped = 0
  let skippedWindows = 0

  for (const owner of owners) {
    const fingerprint = fingerprintById.get(owner.id)
    const inputHash = fingerprint?.inputHash ?? EMPTY_PREFERENCE_DREAM_HASH
    const windows = fingerprint?.windows ?? 0
    if (preferenceDreamShouldSkip(stateById.get(owner.id) ?? null, inputHash, now)) {
      skipped += 1
      skippedWindows += windows
      results.set(owner.id, { workspaceId: owner.id, started: false, skipped: true })
      continue
    }
    due.push({ id: owner.id, created_by: owner.created_by, inputHash, windows })
  }

  let started = 0
  let errors = 0
  let startedWindows = 0

  for (let i = 0; i < due.length; i += START_BATCH) {
    const batch = due.slice(i, i + START_BATCH)
    const settled = await Promise.allSettled(
      batch.map(async (desk) => {
        await claimPreferenceDream(client, {
          workspaceId: desk.id,
          inputHash: desk.inputHash,
          windows: desk.windows,
        })
        try {
          const run = await start(preferenceDreamWorkflow, [
            {
              workspaceId: desk.id,
              actorUserId: desk.created_by,
              inputHash: desk.inputHash,
            },
          ])
          return run.runId
        } catch (err) {
          await finishPreferenceDream(client, {
            workspaceId: desk.id,
            inputHash: desk.inputHash,
            status: 'failed',
          }).catch(() => undefined)
          throw err
        }
      }),
    )
    for (const [index, result] of settled.entries()) {
      const desk = batch[index]
      if (!desk) continue
      if (result.status === 'fulfilled') {
        started += 1
        startedWindows += desk.windows
        results.set(desk.id, { workspaceId: desk.id, started: true, runId: result.value })
        continue
      }
      errors += 1
      const message =
        result.reason instanceof Error ? result.reason.message : 'dream start failed'
      console.error(`[preference-dream] start ${desk.id}:`, message)
      results.set(desk.id, { workspaceId: desk.id, started: false, error: message })
    }
  }

  return {
    eligible: owners.length,
    skipped,
    started,
    errors,
    skippedWindows,
    startedWindows,
    workspaces: owners.flatMap((owner) => {
      const row = results.get(owner.id)
      return row ? [row] : []
    }),
  }
}
