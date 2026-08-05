/**
 * The client-confirmation record on a Master Lens version (U9b · R35, KD14).
 *
 * An operator records that the CLIENT read the Master Lens and confirmed it sounds like them — who
 * confirmed, when, and against which version. It is **displayed and never gates**. Promotion and the
 * workspace unlock do not read it and must not: making the client's sign-off block go-live would
 * reverse KD11, and the point of KD14 is that onboarding keeps ONE finish line (promotion) while the
 * Voice Fidelity Sample keeps the purpose it was built for.
 *
 * ─── Version binding is the row itself ───
 *
 * The record lives on the `lens_versions` row, so "which version was confirmed" cannot drift — it is
 * that row's identity. `master-lens-saver` carries forward only `is_definitive` when it inserts a new
 * version, so editing the lens after a confirmation produces a new row with these columns NULL and
 * the confirmation stays visibly attached to the version that was actually confirmed. Required
 * behaviour, obtained by not writing code.
 *
 * ─── The read has NO currency filter ───
 *
 * Same rule as `approved-lens.ts`: after a re-generate the confirmed version is no longer
 * `is_current`, and filtering on currency would make a real confirmation vanish from the UI at
 * exactly the moment it matters most — when the operator is deciding whether the edit needs
 * re-confirming.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

export interface ClientConfirmation {
  versionId: string
  versionNumber: number
  confirmedAt: string
  confirmedByName: string
  recordedByName: string | null
  note: string | null
  /** True when a NEWER master version exists than the one confirmed — the operator's cue to re-ask. */
  supersededByNewerVersion: boolean
}

export type RecordConfirmationResult =
  | { status: 'ok'; confirmation: ClientConfirmation }
  | { status: 'not_found' }
  | { status: 'lens_workspace_mismatch' }

const CONFIRMATION_COLUMNS =
  'id, version_number, is_current, client_confirmed_at, client_confirmed_by_name, ' +
  'client_confirmation_recorded_by_name, client_confirmation_note'

/**
 * Verify the lens is a MASTER lens belonging to THIS workspace before touching it.
 *
 * The sibling promotion route shipped without this check and had to have it added in U9a: `lensId`
 * comes off the URL and a staff session is is_staff-WIDE, so it proves the caller may act on the
 * workspace, not that the lens has anything to do with it. Doing the same thing here from the start
 * rather than discovering it in review again.
 */
async function assertLensBelongsToWorkspace(
  client: SupabaseClient,
  lensId: string,
  workspaceId: string,
): Promise<boolean> {
  const { data, error } = await client
    .from('lenses')
    .select('id, client_workspace_id, lens_type')
    .eq('id', lensId)
    .is('archived_at', null)
    .maybeSingle()

  if (error) throw new Error(`lens lookup failed for ${lensId}: ${error.message}`)
  const lens = data as { client_workspace_id?: string | null; lens_type?: string | null } | null
  return Boolean(lens && lens.client_workspace_id === workspaceId && lens.lens_type === 'master')
}

/**
 * Record the client's confirmation against one master version.
 *
 * Every attribution field is server-derived: the timestamp is stamped here (labelled "recorded",
 * because the operator is reporting a conversation that happened earlier — claiming to know when it
 * happened would be an invention), and the recorder is the signed-in staff user, never a request
 * field. The client contact's NAME is the one genuinely operator-supplied value, because that person
 * has no account here.
 *
 * ─── The guard does NOT constrain this function (corrected in review) ───
 *
 * Callers reach here with a **service-role** client — including `session.client`, because
 * `createStaffWorkspaceSession` itself opens with `createServiceClient()`. The R35 trigger's
 * `auth.role() IS DISTINCT FROM 'service_role'` predicate therefore never fires on this path. The
 * guard's job is to refuse a **token-bearing workspace owner** writing these columns directly
 * through PostgREST; it is not a second line of defence behind this function.
 *
 * So the scoping below — lens-belongs-to-workspace, then `lens_id` + `lens_type` re-pinned on the
 * UPDATE itself — is the ONLY control on this path. Review it as if the trigger did not exist.
 */
export async function recordClientConfirmation(
  client: SupabaseClient,
  params: {
    workspaceId: string
    lensId: string
    versionId: string
    confirmedByName: string
    note: string | null
    recordedByUserId: string
    recordedByName: string | null
  },
): Promise<RecordConfirmationResult> {
  if (!(await assertLensBelongsToWorkspace(client, params.lensId, params.workspaceId))) {
    return { status: 'lens_workspace_mismatch' }
  }

  const { data, error } = await client
    .from('lens_versions')
    .update({
      client_confirmed_at: new Date().toISOString(),
      client_confirmed_by_name: params.confirmedByName,
      client_confirmation_recorded_by: params.recordedByUserId,
      client_confirmation_recorded_by_name: params.recordedByName,
      client_confirmation_note: params.note,
    })
    .eq('id', params.versionId)
    // Scoped to the verified lens AND to master, so a version id from another lens cannot be
    // confirmed by naming this workspace's lens in the URL.
    .eq('lens_id', params.lensId)
    .eq('lens_type', 'master')
    .select(CONFIRMATION_COLUMNS)
    .maybeSingle()

  if (error) {
    throw new Error(`client confirmation write failed for version ${params.versionId}: ${error.message}`)
  }
  if (!data) return { status: 'not_found' }

  const row = data as unknown as Record<string, unknown>

  // Supersession is read off the row we just wrote, NOT hardcoded false. `is_current` is already in
  // CONFIRMATION_COLUMNS, so the fact is in hand. It matters because the operator can open v2, a
  // re-generate can land v3 (which clears `is_current` on v2 — `lens-persistence.ts` demotes every
  // prior version), and this confirmation still writes to v2. Returning `false` there would tell the
  // caller the record is current when the row itself says otherwise, and the read path — computing
  // the same fact the same way — would contradict it on the very next page load.
  return {
    status: 'ok',
    confirmation: toConfirmation(row, row.is_current !== true),
  }
}

/**
 * The most recent confirmation on this workspace's master lens, or null.
 *
 * No `is_current` filter — see the module header. `supersededByNewerVersion` is computed instead, so
 * the UI can say "confirmed against v2, now on v3" rather than silently showing nothing.
 */
export async function loadClientConfirmation(
  client: SupabaseClient,
  workspaceId: string,
): Promise<ClientConfirmation | null> {
  const { data: lensRow, error: lensErr } = await client
    .from('lenses')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .eq('lens_type', 'master')
    .is('archived_at', null)
    .maybeSingle()

  if (lensErr) throw new Error(`lens lookup failed for workspace ${workspaceId}: ${lensErr.message}`)
  const lensId = (lensRow as { id?: string } | null)?.id
  if (!lensId) return null

  const { data, error } = await client
    .from('lens_versions')
    .select(CONFIRMATION_COLUMNS)
    .eq('lens_id', lensId)
    .eq('lens_type', 'master')
    .not('client_confirmed_at', 'is', null)
    .order('client_confirmed_at', { ascending: false })
    .limit(1)

  if (error) {
    throw new Error(`client confirmation read failed for workspace ${workspaceId}: ${error.message}`)
  }
  const row = (data ?? [])[0] as unknown as Record<string, unknown> | undefined
  if (!row) return null

  // Superseded when the confirmed row is no longer the current one. Read off the same row rather
  // than a second query: `is_current` is exactly this fact.
  return toConfirmation(row, row.is_current !== true)
}

function toConfirmation(row: Record<string, unknown>, superseded: boolean): ClientConfirmation {
  return {
    versionId: row.id as string,
    versionNumber: row.version_number as number,
    confirmedAt: row.client_confirmed_at as string,
    confirmedByName: (row.client_confirmed_by_name as string) ?? 'Unknown',
    recordedByName: (row.client_confirmation_recorded_by_name as string | null) ?? null,
    note: (row.client_confirmation_note as string | null) ?? null,
    supersededByNewerVersion: superseded,
  }
}
