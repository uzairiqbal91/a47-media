import { scanWorkspacePassiveNap } from './run-nap'
import { loadUnarchivedWorkspaceOwners } from './store'
import { createServiceClient } from '@/lib/supabase/service'

/** Four-hour UTC buckets (00, 04, 08, 12, 16, 20). Every live desk hashes
 *  into one bucket so a large fleet does not all dream in the same run. */
export const DREAM_SLOT_COUNT = 6
/** Open threads glanced per desk in a run. */
export const DREAM_THREAD_CAP = 10
/** Leave headroom under Vercel maxDuration=800. */
export const DREAM_DEADLINE_MS = 750_000

export interface OvernightDreamWorkspaceResult {
  workspaceId: string
  checked: number
  recorded: number
  error?: string
}

export interface OvernightDreamResult {
  slot: number
  eligible: number
  workspaces: OvernightDreamWorkspaceResult[]
  scannedWorkspaces: number
  recorded: number
  errors: number
  truncated: boolean
}

export function dreamSlotForNow(now: Date): number {
  return Math.floor(now.getUTCHours() / 4) % DREAM_SLOT_COUNT
}

export function dreamSlotForWorkspace(workspaceId: string): number {
  const hex = workspaceId.replace(/-/g, '').slice(0, 8)
  const n = Number.parseInt(hex, 16)
  if (!Number.isFinite(n)) return 0
  return n % DREAM_SLOT_COUNT
}

export function utcDayOfYear(now: Date): number {
  const start = Date.UTC(now.getUTCFullYear(), 0, 0)
  return Math.floor((now.getTime() - start) / 86_400_000)
}

export function workspacesForDreamSlot<T extends { id: string }>(
  workspaces: T[],
  slot: number,
): T[] {
  return workspaces.filter((row) => dreamSlotForWorkspace(row.id) === slot)
}

/** Rotate the slot list daily so a fat slot cannot starve the same tail forever. */
export function rotateForDay<T>(items: T[], now: Date): T[] {
  if (items.length <= 1) return items
  const start = utcDayOfYear(now) % items.length
  return [...items.slice(start), ...items.slice(0, start)]
}

/**
 * Dream pass: every live workspace, spread across the day. Insert-only.
 * Never deletes. Quality bar is A47 newsroom production habits only.
 *
 * New because: unsupervised overnight learning must cover all desks without
 * a 300s timeout, and must not auto-delete Memory.
 */
export async function runOvernightDream(input?: {
  now?: Date
  deadlineMs?: number
  nowMs?: () => number
}): Promise<OvernightDreamResult> {
  const now = input?.now ?? new Date()
  const deadlineMs = input?.deadlineMs ?? DREAM_DEADLINE_MS
  const nowMs = input?.nowMs ?? Date.now
  const started = nowMs()
  const slot = dreamSlotForNow(now)

  const client = await createServiceClient()
  const owners = await loadUnarchivedWorkspaceOwners(client)
  const eligible = rotateForDay(workspacesForDreamSlot(owners, slot), now)

  const results: OvernightDreamWorkspaceResult[] = []
  let recorded = 0
  let errors = 0
  let truncated = false

  for (const owner of eligible) {
    if (nowMs() - started >= deadlineMs) {
      truncated = true
      break
    }
    try {
      const scan = await scanWorkspacePassiveNap({
        workspaceId: owner.id,
        actorUserId: owner.created_by,
        dryRun: false,
        conversationLimit: DREAM_THREAD_CAP,
        quality: 'dream',
      })
      recorded += scan.keeps.length
      results.push({
        workspaceId: owner.id,
        checked: scan.checked,
        recorded: scan.keeps.length,
      })
    } catch (err) {
      errors += 1
      const message = err instanceof Error ? err.message : 'dream failed'
      console.error(`[preference-dream] workspace ${owner.id}:`, message)
      results.push({ workspaceId: owner.id, checked: 0, recorded: 0, error: message })
    }
  }

  return {
    slot,
    eligible: eligible.length,
    workspaces: results,
    scannedWorkspaces: results.length,
    recorded,
    errors,
    truncated,
  }
}
