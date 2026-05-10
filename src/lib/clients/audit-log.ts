import type { SupabaseClient } from '@supabase/supabase-js'
import type { ClientWorkspaceAuditField } from '@/types/database'

/**
 * App-level audit log for protected fields on `client_workspaces`.
 *
 * The migration `20260511_create_client_workspace_audit_log.sql` restricts the
 * `field` CHECK constraint to four values:
 *   `am_user_id`, `editorial_owner_name`, `next_refresh_due`,
 *   `definitive_transition`.
 *
 * This helper handles the first three — PATCH writes. The `definitive_transition`
 * row is written by U7's Definitive route (one row per promotion event, not
 * derived from a field diff).
 *
 * Best-effort by design: the primary UPDATE has already succeeded by the time
 * we call this, so failure here logs but does not throw. Reverting the
 * primary mutation just because audit failed would be worse than the missing
 * audit row.
 */

const PROTECTED_FIELDS = [
  'am_user_id',
  'editorial_owner_name',
  'next_refresh_due',
] as const satisfies readonly ClientWorkspaceAuditField[]

type ProtectedField = (typeof PROTECTED_FIELDS)[number]

/** Subset of client_workspaces we diff for audit purposes. */
export type PatchableRow = {
  am_user_id?: string | null
  editorial_owner_name?: string | null
  next_refresh_due?: string | null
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
 * failure path (DB error) returns `{ written: 0 }` rather than throwing.
 */
export async function writePatchAuditEntries(
  client: SupabaseClient,
  params: WritePatchAuditEntriesParams
): Promise<{ written: number }> {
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
    console.error('[audit-log] write failed', error)
    return { written: 0 }
  }
  return { written: count ?? rows.length }
}

export { PROTECTED_FIELDS }
