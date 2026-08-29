import type { SupabaseClient } from '@supabase/supabase-js'
import type { ClientWorkspaceAuditField } from '@/types/database'

/**
 * App-level audit log for protected fields on `client_workspaces`.
 *
 * The migration `20260511_create_client_workspace_audit_log.sql` initially
 * restricted the `field` CHECK constraint to four values:
 *   `am_user_id`, `editorial_owner_name`, `next_refresh_due`,
 *   `definitive_transition`.
 *
 * U1 of the editorial-guideline pipeline extended the CHECK with three more:
 *   `editorial_guideline_generated`, `editorial_guideline_approved`,
 *   `editorial_guideline_rolled_back`.
 *
 * ─── Two exported helpers — pick by call shape (M9) ───────────────────
 *
 * `writePatchAuditEntries(client, { workspaceId, oldRow, newRow,
 *                                   changedByUserId })`
 *   - Diffs the THREE `PROTECTED_FIELDS` on `client_workspaces`
 *     (`am_user_id`, `editorial_owner_name`, `next_refresh_due`) between
 *     `oldRow` and `newRow`.
 *   - Emits ONE audit row per changed field — so a PATCH that updates
 *     two fields produces two rows.
 *   - Used by EXACTLY ONE call site: `PATCH /api/clients/[workspaceId]`,
 *     which is the only path that does multi-field updates against the
 *     `client_workspaces` row.
 *
 * `writeAuditLog(client, { workspaceId, field, oldValue, newValue,
 *                          changedByUserId })`
 *   - Single-row helper for explicit, individually-named events that
 *     don't fit the "diff a row" model.
 *   - Used by everything else: `definitive_transition` (lens promotion),
 *     `editorial_guideline_generated` / `_approved` / `_rolled_back`,
 *     and any future single-event audit emitter.
 *
 * The `field` union (`ClientWorkspaceAuditField`) widens automatically
 * as the DB CHECK constraint is extended in migrations — DB is the
 * source of truth.
 *
 * Best-effort by design: the primary mutation has already succeeded by the
 * time these helpers run, so failure here logs but does not throw. Reverting
 * the primary mutation just because audit failed would be worse than the
 * missing audit row.
 */

const PROTECTED_FIELDS = [
  'am_user_id',
  'editorial_owner_name',
  'next_refresh_due',
  // ENG-266. `name` was mutable and accepted by both PATCH routes from the start, and every rename
  // was UNLOGGED — nothing had ever renamed a workspace, so the omission cost nothing until the
  // affordance existed. Requires 20260809_extend_audit_log_for_workspace_rename.sql: without it the
  // audit INSERT fails the CHECK and, because this emitter is best-effort, the rename still succeeds
  // with its record silently dropped.
  'name',
  // ENG-436. Flipping the test switch removes a client from the Mission Control launchpad grid,
  // the health-check counts and the by-the-numbers totals — the client is still there, it is just
  // no longer anywhere anyone looks, which makes an unlogged flip harder to reconstruct than a
  // rename. Requires 20260828_03_extend_audit_log_for_test_flag.sql: without it the audit INSERT fails
  // the CHECK and, because this emitter is best-effort, the flip still succeeds with its record
  // silently dropped — the exact trap the `name` comment above documents.
  'is_test',
] as const satisfies readonly ClientWorkspaceAuditField[]

type ProtectedField = (typeof PROTECTED_FIELDS)[number]

/** Subset of client_workspaces we diff for audit purposes. */
export type PatchableRow = {
  am_user_id?: string | null
  editorial_owner_name?: string | null
  next_refresh_due?: string | null
  /** ENG-266 — NOT NULL in the database, but optional here: a patch that omits it is not a rename. */
  name?: string | null
  /** ENG-436 — NOT NULL in the database; optional here for the same reason `name` is. */
  is_test?: boolean | null
}

export interface WritePatchAuditEntriesParams {
  workspaceId: string
  oldRow: PatchableRow
  newRow: PatchableRow
  changedByUserId: string
}

/**
 * Diff `oldRow` vs `newRow` on the three protected fields and INSERT one
 * audit row per changed field.
 *
 * Returns the count of rows written for visibility in tests. A best-effort
 * failure path (DB error) returns `{ written: 0, error }` rather than
 * throwing — callers can opt in to surfacing the audit drop if they care.
 */
export async function writePatchAuditEntries(
  client: SupabaseClient,
  params: WritePatchAuditEntriesParams
): Promise<{ written: number; error?: string }> {
  const rows: Array<{
    client_workspace_id: string
    field: ProtectedField
    old_value: unknown
    new_value: unknown
    changed_by: string
  }> = []

  for (const field of PROTECTED_FIELDS) {
    const oldVal = params.oldRow[field] ?? null
    const newVal = params.newRow[field] ?? null
    if (oldVal !== newVal) {
      rows.push({
        client_workspace_id: params.workspaceId,
        field,
        old_value: oldVal,
        new_value: newVal,
        changed_by: params.changedByUserId,
      })
    }
  }

  if (rows.length === 0) return { written: 0 }

  const { error, count } = await client
    .from('client_workspace_audit_log')
    .insert(rows, { count: 'exact' })

  if (error) {
    // C-008 — structured log so ops can filter/alert on audit drops without
    // grep'ing raw `console.error(_, error)` shapes. Field list is captured
    // up-front so the operator can see WHICH protected-field rows went
    // unrecorded — important for compliance forensics.
    const message =
      (error as { message?: string } | null)?.message ?? 'unknown error'
    console.error('[audit-log] failed to write patch audit rows', {
      client_workspace_id: params.workspaceId,
      fields: rows.map(r => r.field),
      error: message,
    })
    return { written: 0, error: message }
  }
  return { written: count ?? rows.length }
}

export { PROTECTED_FIELDS }

// ────────────────────────────────────────────────────────────
// writeAuditLog — generic single-row helper (U3+)
// ────────────────────────────────────────────────────────────
//
// Used by code paths that emit one explicit audit row per event (not a diff
// of a row). Examples: definitive promotion (in the RPC), editorial guideline
// generate / approve / rollback.
//
// The `field` type union widens automatically as `ClientWorkspaceAuditField`
// grows — DB CHECK extension is the source of truth (U1).

export interface WriteAuditLogParams {
  workspaceId: string
  field: ClientWorkspaceAuditField
  oldValue: unknown
  newValue: unknown
  changedByUserId: string
}

export async function writeAuditLog(
  client: SupabaseClient,
  params: WriteAuditLogParams,
): Promise<{ written: boolean; error?: string }> {
  const { error } = await client.from('client_workspace_audit_log').insert({
    client_workspace_id: params.workspaceId,
    field: params.field,
    old_value: params.oldValue,
    new_value: params.newValue,
    changed_by: params.changedByUserId,
  })

  if (error) {
    // C-008 — structured log so ops can filter/alert. The primary mutation
    // (approval, rollback, etc.) has already succeeded by the time we get
    // here, so we don't throw — but we DO surface a structured prefix so
    // the audit gap is greppable in logs.
    const message =
      (error as { message?: string } | null)?.message ?? 'unknown error'
    console.error('[audit-log] failed to write audit row', {
      field: params.field,
      client_workspace_id: params.workspaceId,
      error: message,
    })
    return { written: false, error: message }
  }
  return { written: true }
}
