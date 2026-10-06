import type { SupabaseClient } from '@supabase/supabase-js'

import { isUniqueViolation } from '@/lib/supabase/pg-errors'
import type { EditorialRoutineRow } from '@/types/database'

import { diffRoutineSettings, recordRoutineChanges } from './routine-history'
import {
  MERGED_JSONB_COLUMNS,
  ROUTINE_DEFAULTS,
  routinePatchSchema,
  type FormatPreferencesPatch,
  type OffLimitsPatch,
  type RoutinePatch,
  type RoutineStatus,
} from './types'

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
 *
 * ── Archived is TERMINAL ──
 * A routine is never brought back; a new one is made. Both write paths enforce it — `upsertRoutine`
 * refuses an archived routine outright and `setRoutineStatus` CASes on `status <> 'archived'` — for
 * the reason `20260830_01` gives about unarchiving a workspace: resuming is a SPENDING decision, and
 * nothing here can know whether the settings on an archived routine are the ones anyone still wants.
 */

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
  max_pieces, silence_cap, deadline_silence_action, weekend_max_pieces,
  audience_label, audience_region,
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
 * that some caller forgets to read.
 *
 * The archive TRIGGER (extended in `20260905_01`) archives these routines at the moment a workspace
 * is archived, so in practice both guards agree. This join is still the one that has to hold: the
 * trigger fires only on the transition, so a routine created against an already-archived workspace
 * would otherwise be due.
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

export type UpsertRoutineResult =
  | { ok: true; routine: EditorialRoutineRow }
  /** Archived is terminal. Make a new routine; do not resurrect this one. */
  | { ok: false; reason: 'routine_archived'; routine: EditorialRoutineRow }

/**
 * Create or update the workspace's one routine.
 *
 * ── Why a PATCH and not a whole row ──
 * The setup interview (U7), the pause switch (U3) and the footage-accounts editor all write
 * different subsets of the same row. A wholesale write from any of them would drop whatever the
 * others had set — the jsonb-column data-loss shape, applied to a whole table. So `patch` is
 * validated `.strict()` (a typo'd key is an error, not a field that quietly does nothing) and only
 * the keys actually present are sent. `format_preferences` and `off_limits` are merged onto the
 * stored object rather than replacing it, so toggling one topic class cannot re-assert the rest.
 *
 * ── owner_user_id ──
 * Set ONCE, at creation, from the workspace's `created_by` — which is `NOT NULL`, so there is no
 * fallback to write. It is the publisher/credit account the routine acts as and the user its
 * notifications are addressed to, and `routinePatchSchema` does not accept it: a settings PATCH
 * that could move it would let a staff member point a client's routine at a different publisher.
 *
 * A concurrent create loses to `client_workspace_id` UNIQUE (23505) and is retried as an update, so
 * two setup submissions in the same second produce one routine rather than an error page.
 */
export async function upsertRoutine(
  client: SupabaseClient,
  workspaceId: string,
  patch: RoutinePatch,
  actorUserId: string,
): Promise<UpsertRoutineResult> {
  const parsed = routinePatchSchema.parse(patch)

  const existing = await getRoutineForWorkspace(client, workspaceId)
  if (existing) {
    if (existing.status === 'archived') {
      return { ok: false, reason: 'routine_archived', routine: existing }
    }
    return { ok: true, routine: await applyPatch(client, existing, parsed, actorUserId) }
  }

  const ownerUserId = await resolveOwnerUserId(client, workspaceId)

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
      deadline_silence_action: parsed.deadline_silence_action ?? ROUTINE_DEFAULTS.deadline_silence_action,
      weekend_max_pieces: parsed.weekend_max_pieces ?? ROUTINE_DEFAULTS.weekend_max_pieces,
      // ENG-641 — no default: NULL means "read the inference", which is what a routine created
      // before the columns existed also does.
      audience_label: parsed.audience_label ?? null,
      audience_region: parsed.audience_region ?? null,
      publish_enabled: parsed.publish_enabled ?? ROUTINE_DEFAULTS.publish_enabled,
      platforms: parsed.platforms ?? [...ROUTINE_DEFAULTS.platforms],
      scan_platforms: parsed.scan_platforms ?? [...ROUTINE_DEFAULTS.scan_platforms],
      // On CREATE the patch forms carry no defaults, so they are merged onto the full defaults here
      // — the same merge `applyPatch` does, so a first write and a second write agree.
      format_preferences: { ...ROUTINE_DEFAULTS.format_preferences, ...(parsed.format_preferences ?? {}) },
      off_limits: { ...ROUTINE_DEFAULTS.off_limits, ...(parsed.off_limits ?? {}) },
      cleared_footage_accounts: parsed.cleared_footage_accounts ?? [],
      status: 'active',
      created_by: actorUserId,
      updated_by: actorUserId,
    })
    .select(ROUTINE_COLUMNS)
    .single()

  if (!insert.error) {
    const created = insert.data as unknown as EditorialRoutineRow
    // ENG-560: ONE row, with no `field`. A newly created routine has twenty settings and none of
    // them changed from anything — "was nothing, now is 08:30" twenty times is not a history, it is
    // the defaults table written out longhand.
    await recordRoutineChanges(client, {
      routineId: created.id,
      workspaceId: created.client_workspace_id,
      eventType: 'routine_created',
      actorKind: 'human',
      actorUserId: actorUserId,
    })
    return { ok: true, routine: created }
  }

  // Lost the race on `client_workspace_id` UNIQUE. The other writer created it; apply our patch to
  // theirs rather than reporting a conflict the client can do nothing about.
  if (isUniqueViolation(insert.error)) {
    const winner = await getRoutineForWorkspace(client, workspaceId)
    if (winner) {
      if (winner.status === 'archived') {
        return { ok: false, reason: 'routine_archived', routine: winner }
      }
      return { ok: true, routine: await applyPatch(client, winner, parsed, actorUserId) }
    }
  }
  throw new Error(`editorial_routines insert failed: ${insert.error.message}`)
}

/** `client_workspaces.created_by` is `NOT NULL` in the baseline, so this has no fallback branch. */
async function resolveOwnerUserId(client: SupabaseClient, workspaceId: string): Promise<string> {
  const { data, error } = await client
    .from('client_workspaces')
    .select('id, created_by')
    .eq('id', workspaceId)
    .maybeSingle()

  if (error) throw new Error(`client_workspaces read failed: ${error.message}`)
  if (!data) throw new Error(`workspace ${workspaceId} not found`)
  return (data as { created_by: string }).created_by
}

async function applyPatch(
  client: SupabaseClient,
  existing: EditorialRoutineRow,
  parsed: RoutinePatch,
  actorUserId: string,
): Promise<EditorialRoutineRow> {
  const update: Record<string, unknown> = { updated_by: actorUserId }

  for (const [key, value] of Object.entries(parsed)) {
    if (value === undefined) continue
    // Belt and braces: `routinePatchSchema` is `.strict()` and declares neither of these, so this
    // can only fire if someone widens the schema without reading why they are absent. `status`
    // belongs to `setRoutineStatus` (which records who and why); `owner_user_id` is set once.
    if (key === 'status' || key === 'owner_user_id') continue
    update[key] = value
  }

  // The MERGE. `off_limits: { war_conflict: false }` must switch off one class, not switch on the
  // other three by omission — and `format_preferences: { max_carousel_slides: 5 }` must not drop a
  // `prefer_clip_reel: false` the client set last week. A wholesale jsonb write is silent data loss
  // that looks like a successful save.
  for (const column of MERGED_JSONB_COLUMNS) {
    const incoming = parsed[column] as FormatPreferencesPatch | OffLimitsPatch | undefined
    if (incoming === undefined) continue
    const stored = (existing[column] ?? {}) as Record<string, unknown>
    update[column] = { ...stored, ...incoming }
  }

  // A patch that carried only dropped keys is still a bare `updated_by` write. That is correct — it
  // records who looked at the settings — and it keeps the return value a real row.
  // ENG-560: diffed BEFORE the write, against the row we read, and recorded AFTER it lands. Diffing
  // afterwards would need a second read and would race a concurrent save; recording before the write
  // would claim a change that a failed update never made.
  const changes = diffRoutineSettings(existing, update)

  const { data, error } = await client
    .from('editorial_routines')
    .update(update)
    .eq('id', existing.id)
    .select(ROUTINE_COLUMNS)
    .single()

  if (error) throw new Error(`editorial_routines update failed: ${error.message}`)

  // Best-effort and deliberately unawaited-for-failure: `recordRoutineChanges` never throws. A save
  // the client already made must not be reported as failed because its history row did not land.
  // An empty diff writes nothing — opening the settings and saving is not a change.
  await recordRoutineChanges(client, {
    routineId: existing.id,
    workspaceId: existing.client_workspace_id,
    eventType: 'setting_changed',
    actorKind: 'human',
    actorUserId: actorUserId,
    changes,
  })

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
 * ARCHIVED IS TERMINAL, and the refusal is a CAS (`status <> 'archived'`) rather than a read: the
 * archive trigger writes this column too, so a check-then-write could resurrect a routine the
 * database archived a millisecond earlier.
 *
 * Returns `null` when no row matched — which means EITHER no such routine OR it is archived. Both
 * are "this write did not happen", and a caller must not report success for either.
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
    .neq('status', 'archived')
    .select(ROUTINE_COLUMNS)
    .maybeSingle()

  if (error) throw new Error(`editorial_routines status write failed: ${error.message}`)
  return (data as EditorialRoutineRow | null) ?? null
}

export type DeleteRoutineResult = 'deleted' | 'not_found' | 'piece_in_flight'

/**
 * ENG-1059 — delete a workspace's morning editorial so the client can start afresh.
 *
 * Everything the routine owns cascades with it: every past card (plans, items, events), routine runs,
 * routine events and weekly reviews. Made pieces stay in the Content Library. The check and the
 * delete are ONE locked statement in `delete_editorial_routine`: a piece that is being made or is
 * already handed to the poster refuses the delete rather than losing the record of an effect that is
 * out in the world.
 */
export async function deleteRoutineForWorkspace(
  client: SupabaseClient,
  workspaceId: string,
): Promise<DeleteRoutineResult> {
  const { data, error } = await client.rpc('delete_editorial_routine', { p_workspace_id: workspaceId })
  if (error) throw new Error(`delete_editorial_routine failed: ${error.message}`)
  if (data === 'deleted' || data === 'not_found' || data === 'piece_in_flight') return data
  throw new Error(`delete_editorial_routine returned an unknown result: ${String(data)}`)
}
