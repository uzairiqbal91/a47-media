import type { SupabaseClient } from '@supabase/supabase-js'

import type { EditorialRoutineRow } from '@/types/database'

import { ROUTINE_DEFAULTS, routinePatchSchema, type RoutinePatch, type RoutineStatus } from './types'

/**
 * ENG-531 (ENG-529 U1) — reads and writes for `editorial_routines`.
 *
 * ── The client is always the SERVICE client ──
 * Every table in this migration is `REVOKE ALL … FROM anon, authenticated`, so there is no
 * RLS-dependent read to fall back on: a browser-scoped client returns 42501 here, not an empty list.
 * That is deliberate. These rows reach a screen through an API route that has already reauthorised
 * the human actor with `resolveWorkspaceActor`; the service identity is never user authorisation,
 * and nothing in this file checks who is asking.
 *
 * ── Reads throw, they never return "empty" on failure ──
 * "We could not check" is not "there is no routine" (the ENG-421 R8/AE8 rule). A read that swallowed
 * its error would make a broken database look exactly like a workspace that has not set up a
 * newsroom, and the Today page would offer the setup interview to a client who already has one.
 */

const UNIQUE_VIOLATION = '23505'

/**
 * Every column, spelled out.
 *
 * `select('*')` would silently start returning columns a later migration adds, which is how a
 * projection type and the row it describes drift apart. It also makes the embedded-join select
 * below (`listActiveRoutines`) and the plain ones return the same shape.
 */
const ROUTINE_COLUMNS = `
  id, client_workspace_id, owner_user_id, status, timezone,
  morning_time, deadline_time, slot_times,
  max_pieces, silence_cap, weekend_max_pieces,
  publish_enabled, platforms, scan_platforms,
  format_preferences, off_limits, cleared_footage_accounts,
  paused_at, paused_by, pause_reason,
  created_by, updated_by, created_at, updated_at,
  last_morning_run_date, last_weekly_review_week
`

/** The one routine belonging to a workspace, or `null` if the client has not set one up. */
export async function getRoutineForWorkspace(
  client: SupabaseClient,
  workspaceId: string,
): Promise<EditorialRoutineRow | null> {
  const { data, error } = await client
    .from('editorial_routines')
    .select(ROUTINE_COLUMNS)
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()

  if (error) throw new Error(`editorial_routines read failed: ${error.message}`)
  return (data as EditorialRoutineRow | null) ?? null
}

export async function getRoutineById(
  client: SupabaseClient,
  routineId: string,
): Promise<EditorialRoutineRow | null> {
  const { data, error } = await client
    .from('editorial_routines')
    .select(ROUTINE_COLUMNS)
    .eq('id', routineId)
    .maybeSingle()

  if (error) throw new Error(`editorial_routines read failed: ${error.message}`)
  return (data as EditorialRoutineRow | null) ?? null
}

/**
 * Every routine a cron should act on this minute.
 *
 * An ARCHIVED WORKSPACE never runs, whatever the routine's own status says. `client_workspaces!inner`
 * makes the join a FILTER (the `scheduler.ts:86-90` shape) rather than a decoration: a routine whose
 * workspace was archived drops out of the result instead of being returned with an archived flag
 * that some caller forgets to read. The DB has no trigger pausing routines on archive, so this join
 * is the whole of that guarantee, not a backstop to one.
 *
 * The embedded `client_workspaces` object is stripped before returning, so callers get plain routine
 * rows and cannot accidentally depend on a join shape that a later query does not produce.
 */
export async function listActiveRoutines(client: SupabaseClient): Promise<EditorialRoutineRow[]> {
  const { data, error } = await client
    .from('editorial_routines')
    .select(`${ROUTINE_COLUMNS}, client_workspaces!inner(archived_at)`)
    .eq('status', 'active')
    .is('client_workspaces.archived_at', null)

  if (error) throw new Error(`editorial_routines list failed: ${error.message}`)

  return ((data ?? []) as (EditorialRoutineRow & { client_workspaces?: unknown })[]).map((row) => {
    const { client_workspaces: _joined, ...routine } = row
    return routine as EditorialRoutineRow
  })
}

/**
 * Create or update the workspace's one routine.
 *
 * ── Why a PATCH and not a whole row ──
 * The setup interview (U7), the pause switch (U3) and the footage-accounts editor all write
 * different subsets of the same row. A wholesale write from any of them would drop whatever the
 * others had set — the jsonb-column data-loss shape, applied to a whole table. So `patch` is
 * validated `.strict()` (a typo'd key is an error, not a field that quietly does nothing) and only
 * the keys actually present are sent.
 *
 * ── owner_user_id ──
 * Set ONCE, at creation, from the workspace's `created_by`. It is the publisher/credit account the
 * routine acts as and the user its notifications are addressed to. A workspace with no `created_by`
 * falls back to the actor performing the setup, because `owner_user_id` is NOT NULL and a routine
 * with no owner would notify nobody.
 *
 * A concurrent create loses to `client_workspace_id` UNIQUE (23505) and is retried as an update, so
 * two setup submissions in the same second produce one routine rather than an error page.
 */
export async function upsertRoutine(
  client: SupabaseClient,
  workspaceId: string,
  patch: RoutinePatch,
  actorUserId: string,
): Promise<EditorialRoutineRow> {
  const parsed = routinePatchSchema.parse(patch)

  const existing = await getRoutineForWorkspace(client, workspaceId)
  if (existing) return applyPatch(client, existing.id, parsed, actorUserId)

  const ownerUserId = parsed.owner_user_id ?? (await resolveOwnerUserId(client, workspaceId, actorUserId))

  const insert = await client
    .from('editorial_routines')
    .insert({
      client_workspace_id: workspaceId,
      owner_user_id: ownerUserId,
      // The column defaults in the migration already carry these, but an explicit row makes the
      // created routine independent of which defaults happened to be live when it was written —
      // and `ROUTINE_DEFAULTS` is the copy the card and the setup interview also read.
      timezone: parsed.timezone ?? ROUTINE_DEFAULTS.timezone,
      morning_time: parsed.morning_time ?? ROUTINE_DEFAULTS.morning_time,
      deadline_time: parsed.deadline_time ?? ROUTINE_DEFAULTS.deadline_time,
      slot_times: parsed.slot_times ?? [...ROUTINE_DEFAULTS.slot_times],
      max_pieces: parsed.max_pieces ?? ROUTINE_DEFAULTS.max_pieces,
      silence_cap: parsed.silence_cap ?? ROUTINE_DEFAULTS.silence_cap,
      weekend_max_pieces: parsed.weekend_max_pieces ?? ROUTINE_DEFAULTS.weekend_max_pieces,
      publish_enabled: parsed.publish_enabled ?? ROUTINE_DEFAULTS.publish_enabled,
      platforms: parsed.platforms ?? [...ROUTINE_DEFAULTS.platforms],
      scan_platforms: parsed.scan_platforms ?? [...ROUTINE_DEFAULTS.scan_platforms],
      format_preferences: parsed.format_preferences ?? { ...ROUTINE_DEFAULTS.format_preferences },
      off_limits: parsed.off_limits ?? { ...ROUTINE_DEFAULTS.off_limits },
      cleared_footage_accounts: parsed.cleared_footage_accounts ?? [],
      status: parsed.status ?? 'active',
      created_by: actorUserId,
      updated_by: actorUserId,
    })
    .select(ROUTINE_COLUMNS)
    .single()

  if (!insert.error) return insert.data as unknown as EditorialRoutineRow

  // Lost the race on `client_workspace_id` UNIQUE. The other writer created it; apply our patch to
  // theirs rather than reporting a conflict the client can do nothing about.
  if (insert.error.code === UNIQUE_VIOLATION) {
    const winner = await getRoutineForWorkspace(client, workspaceId)
    if (winner) return applyPatch(client, winner.id, parsed, actorUserId)
  }
  throw new Error(`editorial_routines insert failed: ${insert.error.message}`)
}

async function resolveOwnerUserId(
  client: SupabaseClient,
  workspaceId: string,
  actorUserId: string,
): Promise<string> {
  const { data, error } = await client
    .from('client_workspaces')
    .select('id, created_by')
    .eq('id', workspaceId)
    .maybeSingle()

  if (error) throw new Error(`client_workspaces read failed: ${error.message}`)
  if (!data) throw new Error(`workspace ${workspaceId} not found`)
  return ((data as { created_by: string | null }).created_by) ?? actorUserId
}

async function applyPatch(
  client: SupabaseClient,
  routineId: string,
  parsed: RoutinePatch,
  actorUserId: string,
): Promise<EditorialRoutineRow> {
  const update: Record<string, unknown> = { updated_by: actorUserId }
  for (const [key, value] of Object.entries(parsed)) {
    if (value !== undefined) update[key] = value
  }

  // A patch that carried only keys we drop would be a bare `updated_by` write. That is still
  // correct — it records who looked at the settings — and it keeps the return value a real row.
  const { data, error } = await client
    .from('editorial_routines')
    .update(update)
    .eq('id', routineId)
    .select(ROUTINE_COLUMNS)
    .single()

  if (error) throw new Error(`editorial_routines update failed: ${error.message}`)
  return data as unknown as EditorialRoutineRow
}

export interface SetRoutineStatusOptions {
  /** Who did it. NULL for a system action (a cron archiving a routine whose workspace went away). */
  actorUserId?: string | null
  /** Shown on the Today page while the routine is stopped. */
  reason?: string | null
}

/**
 * Pause, resume or archive a routine.
 *
 * §7's first cheap protection lives here: pausing is what makes "I'm away this week" different from
 * "I did not open the card", and the difference matters because the second one PUBLISHES.
 *
 * Resuming CLEARS `paused_at`/`paused_by`/`pause_reason` rather than leaving them as history. They
 * are the answer to "why is this stopped right now", and a stale reason under a running routine
 * would be read as a live one on the Today page. The durable history of pauses is
 * `daily_plan_events` (`paused` / `resumed`), which the caller writes against the day's plan — this
 * function does not, because a routine can be paused on a day that has no plan row at all.
 *
 * Returns `null` when no row matched, so a caller cannot report success for a routine that was
 * deleted between its read and this write.
 */
export async function setRoutineStatus(
  client: SupabaseClient,
  routineId: string,
  status: RoutineStatus,
  options: SetRoutineStatusOptions = {},
): Promise<EditorialRoutineRow | null> {
  const actorUserId = options.actorUserId ?? null
  const stopping = status === 'paused' || status === 'archived'

  const update: Record<string, unknown> = {
    status,
    updated_by: actorUserId,
    paused_at: stopping ? new Date().toISOString() : null,
    paused_by: stopping ? actorUserId : null,
    pause_reason: stopping ? (options.reason?.trim() || null) : null,
  }

  const { data, error } = await client
    .from('editorial_routines')
    .update(update)
    .eq('id', routineId)
    .select(ROUTINE_COLUMNS)
    .maybeSingle()

  if (error) throw new Error(`editorial_routines status write failed: ${error.message}`)
  return (data as EditorialRoutineRow | null) ?? null
}
