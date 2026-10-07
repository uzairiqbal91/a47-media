import type { SupabaseClient } from '@supabase/supabase-js'

import type {
  EditorialRoutineEventInsert,
  EditorialRoutineRow,
  Json,
} from '@/types/database'

import { MERGED_JSONB_COLUMNS, type RoutineEventActorKind, type RoutineEventType } from './types'

/**
 * ENG-560 (ENG-553 U7) — what changed in a routine's settings, and who changed it.
 *
 * ── One row per SETTING, not per save ──
 *
 * A save that moves the deadline and removes a feed is two facts. A client reading their history
 * wants "the deadline moved to 12:00" as its own line; a single row holding a diff of the whole row
 * would need a reader that re-derives the same comparison, and two implementations of "what
 * changed" is how a history starts disagreeing with the thing it describes.
 *
 * ── A save that changes nothing writes nothing ──
 *
 * {@link diffRoutineSettings} compares VALUES, never "was this key in the patch". The setup screen
 * submits every answer on every save, so a client who opens their settings, reads them and saves
 * would otherwise stamp twenty "changed" rows recording no change at all — and a history that fills
 * with noise is one nobody reads when it finally matters. This mirrors the no-op guard
 * `writePrimaryBeats` already applies for the same reason.
 *
 * ── Merged jsonb is diffed PER KEY ──
 *
 * `off_limits` is one column holding four independent client decisions. "Off limits changed" is not
 * a sentence anyone can act on; "war and conflict is no longer off limits" is. So those columns
 * produce dotted fields — `off_limits.war_conflict` — and a column whose other three keys were
 * untouched produces exactly one row.
 *
 * ── Never throws ──
 *
 * {@link recordRoutineChanges} is called AFTER the settings have already been written. The house
 * posture for a record-about-a-write (`recordEvents`, `writePatchAuditEntries`) is to log and carry
 * on, because failing the save the client just made in order to report that the save happened is
 * strictly worse than an incomplete history.
 */

/** A `Json`-safe view of a routine column. */
type SettingValue = Json | undefined

export interface RoutineSettingChange {
  /** `deadline_time`, `slot_times`, `off_limits.war_conflict`. */
  field: string
  before: Json | null
  after: Json | null
}

/**
 * Columns that never belong in a history.
 *
 * `updated_by`/`updated_at` are stamped by every save including a no-op one, and recording them
 * would defeat the no-op guard above. The run bookkeeping columns are written by crons many times a
 * day and are not settings anybody chose.
 */
const NOT_A_SETTING = new Set([
  'id',
  'client_workspace_id',
  'owner_user_id',
  'created_by',
  'created_at',
  'updated_by',
  'updated_at',
  'last_morning_run_date',
  'last_weekly_review_week',
])

/**
 * Order-insensitive for objects, order-SENSITIVE for arrays.
 *
 * `slot_times` is `['13:00','17:00','21:00']` and reordering it genuinely changes which piece goes
 * out when, so an array comparison that sorted first would call a real change no change. Object key
 * order carries no meaning, and Postgres does not preserve it in jsonb anyway, so `{a:1,b:2}` and
 * `{b:2,a:1}` must compare equal or every save of an untouched jsonb column looks like an edit.
 */
/**
 * The stand-in for "this key was not present at all".
 *
 * It has to be a string no JSON value can produce, because `canonical` compares serialised forms
 * and `undefined` has no serialisation. The first version used a literal NUL byte inside a string
 * literal, which made git classify this whole module as BINARY: `gh pr diff` and GitHub rendered
 * "Binary files differ" for the most important new file in the change, and `git grep` answered
 * "Binary file matches" instead of the line, so every grep-based search and source-scanning guard
 * skipped it silently. The repo's only NUL guard covers `*.md`.
 *
 * A named constant with an escaped code point does the same job and stays readable in a diff.
 */
const ABSENT = '\u0000undefined'

/**
 * `08:30:00` and `08:30` are the same time, and the row and the form disagree about which.
 *
 * ⚠ THIS IS THE WHOLE NO-OP GUARANTEE. `morning_time` and `deadline_time` are `time`, `slot_times`
 * is `time[]`, and Postgres reads them back WITH seconds — verified against production:
 * `10:00:00`, `{13:00:00,17:00:00,21:00:00}`. The setup screen renders and submits `HH:MM`
 * (`displayTime` strips the seconds, because an `<input type="time">` cannot parse them).
 *
 * So a raw comparison sees a change in all three on EVERY save. A client who opened their settings
 * and pressed Save without touching anything got three rows reading "What time the card arrives:
 * was 08:30, now 08:30" — `valueLabel` slices both sides for display, so the history contradicted
 * itself on its own line. Forever, because the column always reads back with seconds.
 */
function canonicalTime(value: string): string {
  return /^\d{2}:\d{2}(:\d{2})?$/.test(value) ? value.slice(0, 5) : value
}

function canonical(value: SettingValue): string {
  if (value === undefined) return ABSENT
  return JSON.stringify(value, (_key, inner) => {
    if (typeof inner === 'string') return canonicalTime(inner)
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
      return Object.fromEntries(Object.entries(inner as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
    }
    return inner
  })
}

function sameValue(before: SettingValue, after: SettingValue): boolean {
  return canonical(before) === canonical(after)
}

/**
 * `null` and `undefined` both mean "no value" to a reader, and the column is nullable.
 * Normalising here keeps `before: undefined` out of the insert, where it would drop the key.
 */
function asJson(value: SettingValue): Json | null {
  return value === undefined ? null : value
}

/**
 * The settings that actually changed between the stored row and the update about to be applied.
 *
 * `update` is the object `applyPatch` built — merged jsonb already merged — so this compares the
 * OLD row against what the row is about to BECOME, not against the raw patch. A patch key whose
 * value already equals the stored one produces nothing.
 */

/**
 * What a history row may KEEP of a value.
 *
 * `cleared_footage_accounts` is the §8 licence record. Its `permission_note` is free text a human
 * wrote about how consent was obtained — "DM from the owner, 4 Sept", potentially naming a person
 * or quoting a message — and `added_by` is a user id.
 *
 * Storing the column whole put that in a SECOND permanent append-only table with its own lifetime,
 * and `listRoutineChanges` selects `before`/`after`, so it also reached the browser on every
 * settings load. `valueLabel` declining to RENDER the notes ("2 accounts") is a display choice; it
 * does nothing about either.
 *
 * So the projection happens at the WRITE. Handles and the two permission flags are what a history
 * line is about — "we stopped watching @x", "we may no longer use @y's clips" — and the note itself
 * lives on the routine, where it is the record it was written to be.
 */
function redactForHistory(column: string, value: Json | null): Json | null {
  if (column !== 'cleared_footage_accounts' || !Array.isArray(value)) return value

  return value.map((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry
    const account = entry as Record<string, Json>
    return {
      handle: typeof account.handle === 'string' ? account.handle : null,
      // ENG-1034 — the same handle on Instagram and TikTok is two accounts; the trail must tell them apart.
      platform: typeof account.platform === 'string' ? account.platform : 'instagram',
      read_for_ideas: account.read_for_ideas ?? null,
      clips_allowed: account.clips_allowed ?? null,
      // ENG-1034 — the switch is the auditable fact a takedown leaves behind.
      repost_videos: account.repost_videos ?? null,
      // Whether a note EXISTS is the auditable fact; its text is not.
      has_permission_note:
        typeof account.permission_note === 'string' && account.permission_note.trim().length > 0,
    } as Json
  }) as Json
}

/** The trail's view of the watch list, with a missing switch read as ON (its default). */
function historyComparable(value: Json | null): SettingValue {
  const redacted = redactForHistory('cleared_footage_accounts', value)
  if (!Array.isArray(redacted)) return redacted as SettingValue
  return redacted.map((entry) =>
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? { ...entry, repost_videos: entry.repost_videos !== false }
      : entry) as SettingValue
}

export function diffRoutineSettings(
  existing: EditorialRoutineRow,
  update: Record<string, unknown>,
): RoutineSettingChange[] {
  const changes: RoutineSettingChange[] = []
  const merged = new Set<string>(MERGED_JSONB_COLUMNS)

  for (const [column, incoming] of Object.entries(update)) {
    if (NOT_A_SETTING.has(column)) continue

    const stored = (existing as unknown as Record<string, SettingValue>)[column]

    if (merged.has(column)) {
      // Per key, so an untouched sibling key produces no row. Union of both sides: a key REMOVED
      // from the object is as much a change as one added, and iterating only the incoming object
      // would silently miss it.
      const before = (stored ?? {}) as Record<string, SettingValue>
      const after = (incoming ?? {}) as Record<string, SettingValue>
      for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (sameValue(before[key], after[key])) continue
        changes.push({
          field: `${column}.${key}`,
          before: asJson(before[key]),
          after: asJson(after[key]),
        })
      }
      continue
    }

    if (sameValue(stored, incoming as SettingValue)) continue
    // ENG-1034 — the first save after the switch existed adds `repost_videos: true` to every stored
    // account. That is not a change anybody made; compare what the trail would show instead.
    if (column === 'cleared_footage_accounts'
      && sameValue(historyComparable(asJson(stored)), historyComparable(asJson(incoming as SettingValue)))) continue
    changes.push({
      field: column,
      before: redactForHistory(column, asJson(stored)),
      after: redactForHistory(column, asJson(incoming as SettingValue)),
    })
  }

  // Stable output so a test can assert a list rather than a set, and so the history reads in the
  // same order twice.
  return changes.sort((a, b) => (a.field < b.field ? -1 : a.field > b.field ? 1 : 0))
}

/** One line on the history list, with the actor already resolved to a person's name. */
export interface RoutineChangeEntry {
  id: string
  eventType: string
  field: string | null
  before: Json | null
  after: Json | null
  actorKind: string
  /** The person's display name, or null for a system write or a deleted account. */
  actorName: string | null
  createdAt: string
}

/**
 * How many changes the screen shows.
 *
 * Enough to cover "what did we change last week" without paging. The table is the durable record;
 * this is the readable window onto it.
 */
export const MAX_ROUTINE_HISTORY = 50

/**
 * The routine's recent changes, newest first.
 *
 * Reads are best-effort and return `[]` on failure, matching `listPlanEvents`. A history panel that
 * threw would take the settings screen down with it, and the settings are the thing a client came
 * for — the history is context beside them.
 */
export async function listRoutineChanges(
  client: SupabaseClient,
  routineId: string,
  limit: number = MAX_ROUTINE_HISTORY,
): Promise<RoutineChangeEntry[]> {
  const { data, error } = await client
    .from('editorial_routine_events')
    .select('id, event_type, field, before, after, actor_kind, actor_user_id, created_at')
    .eq('routine_id', routineId)
    .order('created_at', { ascending: false })
    // Every row from one save shares `created_at` — it is the transaction timestamp, and
    // `recordRoutineChanges` writes the batch in a single insert. Without a tiebreaker Postgres may
    // return them in any order, which discards the deliberate sort in `diffRoutineSettings` and
    // makes the same save read differently on each reload.
    .order('field', { ascending: true })
    .limit(limit)

  if (error) {
    console.error('[routine-history] could not read the change history:', {
      routineId,
      error: error.message,
    })
    return []
  }

  const rows = (data ?? []) as unknown as {
    id: string
    event_type: string
    field: string | null
    before: Json | null
    after: Json | null
    actor_kind: string
    actor_user_id: string | null
    created_at: string
  }[]

  const names = await resolveActorNames(client, rows.map((row) => row.actor_user_id))

  return rows.map((row) => ({
    id: row.id,
    eventType: row.event_type,
    field: row.field,
    before: row.before,
    after: row.after,
    actorKind: row.actor_kind,
    actorName: row.actor_user_id ? (names.get(row.actor_user_id) ?? null) : null,
    createdAt: row.created_at,
  }))
}

/**
 * Ids → display names, in one read.
 *
 * A name that cannot be resolved stays absent rather than becoming "Unknown" here: the copy layer
 * decides how to say it, and baking the word into the data would put it in the database's mouth.
 */
async function resolveActorNames(
  client: SupabaseClient,
  ids: (string | null)[],
): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))]
  if (wanted.length === 0) return new Map()

  // `display_name || name`, the order `resolvePublisherDisplayName` already uses. A second
  // ordering here would render one person under two names on two screens.
  const { data, error } = await client
    .from('publishers')
    .select('id, name, display_name')
    .in('id', wanted)

  if (error) {
    console.error('[routine-history] could not resolve who made a change:', error.message)
    return new Map()
  }

  const out = new Map<string, string>()
  for (const row of (data ?? []) as { id: string; name: string | null; display_name: string | null }[]) {
    const name = row.display_name?.trim() || row.name?.trim()
    if (name) out.set(row.id, name)
  }
  return out
}

export interface RecordRoutineChangesParams {
  routineId: string
  workspaceId: string
  eventType: RoutineEventType
  actorKind: RoutineEventActorKind
  /** The human `resolveWorkspaceActor` verified. Null only for a genuine system write. */
  actorUserId: string | null
  changes?: RoutineSettingChange[]
  payload?: Record<string, unknown>
}

/**
 * Append the history rows. Best-effort: logs and returns `false`, never throws.
 *
 * Returns whether anything was written, so a caller under test can assert the no-op case without
 * reaching into the table.
 */
export async function recordRoutineChanges(
  client: SupabaseClient,
  params: RecordRoutineChangesParams,
): Promise<boolean> {
  const { routineId, workspaceId, eventType, actorKind, actorUserId, payload } = params
  const changes = params.changes ?? []

  // A whole-row event (`routine_created`, `routine_reset`) carries no field and must still write
  // one row; a `setting_changed` call with an empty diff must write none.
  // Typed against the TABLE. The Insert type existed with zero callers, so nothing checked these
  // literals against the columns — and with the migration unapplied the insert fails, the error is
  // swallowed by design, and the screen shows "No changes recorded yet" forever. A renamed column
  // would have looked identical.
  const rows: EditorialRoutineEventInsert[] =
    changes.length > 0
      ? changes.map((change) => ({
          routine_id: routineId,
          client_workspace_id: workspaceId,
          event_type: eventType,
          field: change.field,
          before: change.before,
          after: change.after,
          actor_kind: actorKind,
          actor_user_id: actorUserId,
          payload: (payload ?? {}) as Json,
        }))
      : eventType === 'setting_changed'
        ? []
        : [
            {
              routine_id: routineId,
              client_workspace_id: workspaceId,
              event_type: eventType,
              field: null,
              before: null,
              after: null,
              actor_kind: actorKind,
              actor_user_id: actorUserId,
              payload: (payload ?? {}) as Json,
            },
          ]

  if (rows.length === 0) return false

  try {
    const { error } = await client.from('editorial_routine_events').insert(rows)
    if (error) {
      console.error('[routine-history] could not record the change:', {
        routineId,
        eventType,
        fields: rows.map((row) => row.field),
        error: error.message,
      })
      return false
    }
    return true
  } catch (err) {
    console.error('[routine-history] threw recording the change:', err)
    return false
  }
}
