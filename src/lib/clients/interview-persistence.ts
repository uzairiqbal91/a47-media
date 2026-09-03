import type { SupabaseClient } from '@supabase/supabase-js'
import type { ClientInterview } from '@/types/database'

/**
 * Persistence helpers for `client_interviews` rows (U6).
 *
 * The Clients-section interview pipeline keeps one in-progress interview row
 * per workspace — refresh cycles add new rows (never overwrite) and archived
 * rows get filtered out of "current" lookups via `archived_at IS NULL`. AM
 * edits flow through `updateInterview` so question-set authoring, manual
 * answer capture, and transcript extraction all share the same write path.
 *
 * Callers must pass an already-verified service-role client — every U6 route
 * goes through `createStaffWorkspaceClient(workspaceId, userId)` first.
 */

/** Columns we select wherever we return a ClientInterview row to a caller. */
const INTERVIEW_COLUMNS =
  'id, client_workspace_id, am_user_id, interview_date, transcript, interview_question_set, captured_answers, field_origin_flags, created_at, updated_at, archived_at'

/**
 * Get the most recent non-archived interview row for the workspace, or null
 * if none exists yet. The `(client_workspace_id, created_at DESC)` partial
 * index on `archived_at IS NULL` makes this O(log n) per workspace.
 */
export async function getCurrentInterview(
  client: SupabaseClient,
  workspaceId: string
): Promise<ClientInterview | null> {
  const { data, error } = await client
    .from('client_interviews')
    .select(INTERVIEW_COLUMNS)
    .eq('client_workspace_id', workspaceId)
    .is('archived_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (error) {
    throw new Error(
      `Failed to read current interview for workspace ${workspaceId}: ${error.message}`
    )
  }

  return (data as ClientInterview | null) ?? null
}

/**
 * Get the most recent non-archived interview row, or INSERT one if none
 * exists. Returns the row. `amUserId` is recorded as the staff caller who
 * started the interview — it stays on the row even if the AM later changes
 * (per refresh cycle the next row will capture the next AM).
 */
export async function getOrCreateCurrentInterview(
  client: SupabaseClient,
  params: { workspaceId: string; amUserId: string }
): Promise<ClientInterview> {
  const existing = await getCurrentInterview(client, params.workspaceId)
  if (existing) return existing

  const { data, error } = await client
    .from('client_interviews')
    .insert({
      client_workspace_id: params.workspaceId,
      am_user_id: params.amUserId,
    })
    .select(INTERVIEW_COLUMNS)
    .single()

  if (error || !data) {
    throw new Error(
      `Failed to create interview row for workspace ${params.workspaceId}: ${
        error?.message ?? 'unknown error'
      }`
    )
  }

  return data as ClientInterview
}

/**
 * UPDATE the given interview row's mutable fields. Caller supplies the
 * delta — fields omitted are left unchanged. `field_origin_flags` is merged
 * SHALLOWLY with the existing JSONB: we read the current value, spread it,
 * apply the caller's overrides, and write back. One read-then-write is fine
 * for v1 — the in-progress interview row is single-AM at a time.
 *
 * ─── `captured_answers` REPLACES; `merge_captured_answers` MERGES (ENG-485) ───
 *
 * The two are mutually exclusive and the difference is the whole reason the second exists. A
 * caller writing the outcome of a whole transcript owns all six sections and replacing is correct.
 * A caller filling ONE missing section owns one key — and passing that one key through
 * `captured_answers` silently deletes the other five, because a jsonb column assignment is a whole-
 * object write, not a patch.
 *
 * The merge reads the CURRENT row rather than accepting a caller-supplied copy of the other five,
 * because a browser that loaded the page before an autosave landed holds stale values, and writing
 * them back would revert a save the operator already watched succeed. Absence has to mean
 * "unchanged", and only the server can honour that.
 */
export async function updateInterview(
  client: SupabaseClient,
  params: {
    interviewId: string
    /** Replaces the whole jsonb object. For a caller that owns every section. */
    captured_answers?: Record<string, unknown>
    /** Merges into the existing object. For a caller that owns only the keys it names. */
    merge_captured_answers?: Record<string, unknown>
    additional_notes?: string
    field_origin_flags?: Record<string, boolean>
    interview_question_set?: Record<string, unknown>
    interview_date?: string | null
    transcript?: string | null
  }
): Promise<ClientInterview> {
  if (params.captured_answers !== undefined && params.merge_captured_answers !== undefined) {
    throw new Error(
      'updateInterview: pass captured_answers (replace) or merge_captured_answers (merge), not both',
    )
  }

  const updates: Record<string, unknown> = {}

  if (params.merge_captured_answers !== undefined) {
    const { data: existing, error: readError } = await client
      .from('client_interviews')
      .select('captured_answers')
      .eq('id', params.interviewId)
      .maybeSingle()
    if (readError || !existing) {
      throw new Error(
        `Failed to read captured_answers for interview ${params.interviewId}: ${
          readError?.message ?? 'row not found'
        }`
      )
    }
    const current = (existing.captured_answers ?? {}) as Record<string, unknown>
    updates.captured_answers = {
      ...current,
      ...params.merge_captured_answers,
      ...(params.additional_notes !== undefined
        ? { additional_notes: params.additional_notes }
        : {}),
    }
  } else if (params.captured_answers !== undefined) {
    // `additional_notes` lives inside captured_answers (see migration
    // 20260511_create_client_interviews.sql line 42-43). If the caller passed
    // both, the explicit additional_notes wins.
    if (params.additional_notes !== undefined) {
      updates.captured_answers = {
        ...params.captured_answers,
        additional_notes: params.additional_notes,
      }
    } else {
      updates.captured_answers = params.captured_answers
    }
  } else if (params.additional_notes !== undefined) {
    // additional_notes-only update: merge with the existing captured_answers
    // so we don't blow the other fields away.
    const { data: existing, error: readError } = await client
      .from('client_interviews')
      .select('captured_answers')
      .eq('id', params.interviewId)
      .maybeSingle()
    if (readError || !existing) {
      throw new Error(
        `Failed to read captured_answers for interview ${params.interviewId}: ${
          readError?.message ?? 'row not found'
        }`
      )
    }
    const current = (existing.captured_answers ?? {}) as Record<string, unknown>
    updates.captured_answers = {
      ...current,
      additional_notes: params.additional_notes,
    }
  }

  if (params.interview_question_set !== undefined) {
    updates.interview_question_set = params.interview_question_set
  }

  if (params.interview_date !== undefined) {
    updates.interview_date = params.interview_date
  }

  if (params.transcript !== undefined) {
    updates.transcript = params.transcript
  }

  if (params.field_origin_flags !== undefined) {
    // Merge shallowly with existing JSONB. One read-then-write; the
    // in-progress interview row is single-AM at a time, so the race window
    // is irrelevant in practice.
    const { data: existing, error: readError } = await client
      .from('client_interviews')
      .select('field_origin_flags')
      .eq('id', params.interviewId)
      .maybeSingle()
    if (readError || !existing) {
      throw new Error(
        `Failed to read field_origin_flags for interview ${params.interviewId}: ${
          readError?.message ?? 'row not found'
        }`
      )
    }
    const current = (existing.field_origin_flags ?? {}) as Record<
      string,
      boolean
    >
    updates.field_origin_flags = {
      ...current,
      ...params.field_origin_flags,
    }
  }

  if (Object.keys(updates).length === 0) {
    // Nothing to update — re-read and return the row as-is.
    const { data, error } = await client
      .from('client_interviews')
      .select(INTERVIEW_COLUMNS)
      .eq('id', params.interviewId)
      .single()
    if (error || !data) {
      throw new Error(
        `Failed to read interview ${params.interviewId}: ${
          error?.message ?? 'row not found'
        }`
      )
    }
    return data as ClientInterview
  }

  const { data, error } = await client
    .from('client_interviews')
    .update(updates)
    .eq('id', params.interviewId)
    .select(INTERVIEW_COLUMNS)
    .single()

  if (error || !data) {
    throw new Error(
      `Failed to update interview ${params.interviewId}: ${
        error?.message ?? 'row not found'
      }`
    )
  }

  return data as ClientInterview
}
