import { scanWorkspacePassiveNap } from './run-nap'
import {
  deleteExpiredDreamedPreferences,
  loadActiveWorkspaceOwners,
  loadRecentlyActiveConversations,
  loadRecentlyActiveWorkspaceIds,
} from './store'
import { createServiceClient } from '@/lib/supabase/service'

/** How far back overnight dream looks for user chat. */
export const DREAM_LOOKBACK_HOURS = 36
/** Desks per nightly run. Sequential Haiku; keep inside Vercel maxDuration. */
export const DREAM_WORKSPACE_CAP = 8
/** Recently active threads per desk. */
export const DREAM_THREAD_CAP = 10
/** Dreamed lines older than this are forgotten. Typed remember is never expired. */
export const DREAMED_TTL_DAYS = 30

export interface OvernightDreamWorkspaceResult {
  workspaceId: string
  checked: number
  recorded: number
  error?: string
}

export interface OvernightDreamResult {
  forgotten: number
  workspaces: OvernightDreamWorkspaceResult[]
  scannedWorkspaces: number
  recorded: number
  errors: number
}

function sinceIso(now: Date, hours: number): string {
  return new Date(now.getTime() - hours * 60 * 60 * 1000).toISOString()
}

function cutoffIso(now: Date, days: number): string {
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString()
}

/**
 * Overnight dream: forget stale dreamed lines, then learn from recently
 * active desks. Chat-turn nap stays per-thread. Config check stays dry-run.
 *
 * New because: no cron learned desk habits; existing crons are video/feed/reconcile.
 */
export async function runOvernightDream(now = new Date()): Promise<OvernightDreamResult> {
  const client = await createServiceClient()
  let forgotten = 0
  try {
    forgotten = await deleteExpiredDreamedPreferences(client, cutoffIso(now, DREAMED_TTL_DAYS))
  } catch (err) {
    console.error(
      '[preference-dream] forget failed:',
      err instanceof Error ? err.message : err,
    )
  }

  const recentIds = await loadRecentlyActiveWorkspaceIds(client, sinceIso(now, DREAM_LOOKBACK_HOURS))
  const owners = await loadActiveWorkspaceOwners(client, recentIds)
  const ownerById = new Map(owners.map((row) => [row.id, row]))
  const workspaces = recentIds.filter((id) => ownerById.has(id)).slice(0, DREAM_WORKSPACE_CAP)

  const results: OvernightDreamWorkspaceResult[] = []
  let recorded = 0
  let errors = 0

  for (const workspaceId of workspaces) {
    const owner = ownerById.get(workspaceId)
    if (!owner) continue
    try {
      const conversations = await loadRecentlyActiveConversations(
        client,
        workspaceId,
        sinceIso(now, DREAM_LOOKBACK_HOURS),
        DREAM_THREAD_CAP,
      )
      if (conversations.length === 0) {
        results.push({ workspaceId, checked: 0, recorded: 0 })
        continue
      }
      const scan = await scanWorkspacePassiveNap({
        workspaceId,
        actorUserId: owner.created_by,
        dryRun: false,
        conversations,
      })
      recorded += scan.keeps.length
      results.push({
        workspaceId,
        checked: scan.checked,
        recorded: scan.keeps.length,
      })
    } catch (err) {
      errors += 1
      const message = err instanceof Error ? err.message : 'dream failed'
      console.error(`[preference-dream] workspace ${workspaceId}:`, message)
      results.push({ workspaceId, checked: 0, recorded: 0, error: message })
    }
  }

  return {
    forgotten,
    workspaces: results,
    scannedWorkspaces: results.length,
    recorded,
    errors,
  }
}
