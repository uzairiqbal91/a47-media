import type { SupabaseClient } from '@supabase/supabase-js'
import type { ClientListItem, LensStatus } from './client-crud'

/**
 * Soft-delete helpers for `client_workspaces` (May 2026).
 *
 * `archived_at` is the existing soft-delete column already honored everywhere
 * that reads workspace rows:
 *   - `listClientWorkspaces` filters `archived_at IS NULL` → hidden from index
 *   - `createStaffWorkspaceSession` filters → every /api/clients/[id]/* route
 *     responds 403 for archived workspaces (its `workspace_missing_or_archived`
 *     branch)
 *   - `/dashboard/clients/[workspaceId]/page.tsx` filters → 404 on the detail
 *     page
 *
 * So archiving is just an UPDATE; unarchiving is just clearing the column.
 * Audit attribution rides on the existing `updated_by` column (no separate
 * `archived_by` column — we keep the audit surface minimal).
 *
 * Both helpers no-op gracefully on the wrong end state: archiving an already-
 * archived workspace returns `already_archived`; unarchiving a non-archived
 * one returns `not_archived`. Callers can ignore those statuses or surface
 * them as toasts.
 */

export type ArchiveResult =
  | { status: 'ok'; workspaceId: string; archivedAt: string }
  | { status: 'not_found' }
  | { status: 'already_archived' }

export type UnarchiveResult =
  | { status: 'ok'; workspaceId: string; unarchivedAt: string }
  | { status: 'not_found' }
  | { status: 'not_archived' }

export async function archiveWorkspace(
  client: SupabaseClient,
  params: { workspaceId: string; actorUserId: string }
): Promise<ArchiveResult> {
  // Read first so we can distinguish not_found from already_archived. The
  // table is small (single-tenant CRM) so the extra round trip is fine.
  const { data: row, error: readErr } = await client
    .from('client_workspaces')
    .select('id, archived_at')
    .eq('id', params.workspaceId)
    .eq('workspace_kind', 'standard')
    .maybeSingle()

  if (readErr) {
    throw new Error(
      `archiveWorkspace: failed to read ${params.workspaceId}: ${readErr.message}`
    )
  }
  if (!row) return { status: 'not_found' }
  const existing = row as { id: string; archived_at: string | null }
  if (existing.archived_at) return { status: 'already_archived' }

  const now = new Date().toISOString()
  // The `.is('archived_at', null)` predicate gives us CAS-style semantics:
  // a concurrent archiver who got here first will leave the row with a
  // non-null archived_at, and this UPDATE will affect zero rows. The
  // `.select('id')` returns the affected rows so we can distinguish "we won
  // the race" (one row) from "someone else won" (empty array) — without that
  // the second writer would overwrite updated_by with a meaningless audit
  // attribution after the actual archiver already recorded theirs.
  const { data: updatedRows, error: updateErr } = await client
    .from('client_workspaces')
    .update({
      archived_at: now,
      updated_by: params.actorUserId,
      updated_at: now,
    })
    .eq('id', params.workspaceId)
    .is('archived_at', null)
    .select('id')

  if (updateErr) {
    throw new Error(
      `archiveWorkspace: failed to set archived_at on ${params.workspaceId}: ${updateErr.message}`
    )
  }
  if (!updatedRows || updatedRows.length === 0) {
    // Someone else archived us between the read and the UPDATE — they own
    // the audit attribution. Don't touch updated_by.
    return { status: 'already_archived' }
  }

  return { status: 'ok', workspaceId: params.workspaceId, archivedAt: now }
}

export async function unarchiveWorkspace(
  client: SupabaseClient,
  params: { workspaceId: string; actorUserId: string }
): Promise<UnarchiveResult> {
  const { data: row, error: readErr } = await client
    .from('client_workspaces')
    .select('id, archived_at')
    .eq('id', params.workspaceId)
    .eq('workspace_kind', 'standard')
    .maybeSingle()

  if (readErr) {
    throw new Error(
      `unarchiveWorkspace: failed to read ${params.workspaceId}: ${readErr.message}`
    )
  }
  if (!row) return { status: 'not_found' }
  const existing = row as { id: string; archived_at: string | null }
  if (!existing.archived_at) return { status: 'not_archived' }

  const now = new Date().toISOString()
  // Mirror archiveWorkspace's CAS: only update rows that were archived when
  // the UPDATE hit Postgres. If a racing unarchiver beat us, we leave the
  // updated_by alone.
  const { data: updatedRows, error: updateErr } = await client
    .from('client_workspaces')
    .update({
      archived_at: null,
      updated_by: params.actorUserId,
      updated_at: now,
    })
    .eq('id', params.workspaceId)
    .not('archived_at', 'is', null)
    .select('id')

  if (updateErr) {
    throw new Error(
      `unarchiveWorkspace: failed to clear archived_at on ${params.workspaceId}: ${updateErr.message}`
    )
  }
  if (!updatedRows || updatedRows.length === 0) {
    return { status: 'not_archived' }
  }

  return { status: 'ok', workspaceId: params.workspaceId, unarchivedAt: now }
}

/**
 * Mirror of `listClientWorkspaces` but flipped: returns archived workspaces
 * only, sorted by archived_at DESC (most-recently archived first — usually
 * what staff want when looking for one to unarchive).
 *
 * Lighter shape than the live list — no AM-overdue calc, no Definitive lookup
 * (archived lenses are inaccessible anyway). We surface the bare minimum the
 * archived-clients table needs: name, slug, AM name, when it was archived.
 */
export type ArchivedClientListItem = Pick<
  ClientListItem,
  'id' | 'name' | 'slug' | 'am_user_id' | 'am_name'
> & {
  archived_at: string
  lens_status: LensStatus
}

interface RawArchivedRow {
  id: string
  name: string
  slug: string
  am_user_id: string | null
  archived_at: string
  lens_id: string | null
}

export async function listArchivedWorkspaces(
  client: SupabaseClient
): Promise<ArchivedClientListItem[]> {
  const { data: workspaces, error } = await client
    .from('client_workspaces')
    .select('id, name, slug, am_user_id, archived_at, lens_id')
    .eq('workspace_kind', 'standard')
    .not('archived_at', 'is', null)
    .order('archived_at', { ascending: false })

  if (error) {
    throw new Error(`Failed to list archived workspaces: ${error.message}`)
  }
  if (!workspaces || workspaces.length === 0) return []

  const rows = workspaces as RawArchivedRow[]

  // ─── Batch AM name lookup ───
  // PostgREST URL limit (~50 IDs per `.in()`) — at scale (Q3 2026+ archived
  // count) the un-chunked call returns 414 silently. Chunk into 50s.
  const amIds = new Set<string>()
  for (const r of rows) {
    if (r.am_user_id) amIds.add(r.am_user_id)
  }
  const amNames = new Map<string, string>()
  if (amIds.size > 0) {
    const amIdsArr = Array.from(amIds)
    for (let i = 0; i < amIdsArr.length; i += 50) {
      const chunk = amIdsArr.slice(i, i + 50)
      const { data: pubs, error: pubError } = await client
        .from('publishers')
        .select('id, name, display_name')
        .in('id', chunk)
      if (pubError) {
        throw new Error(`Failed to resolve AM names: ${pubError.message}`)
      }
      for (const p of pubs ?? []) {
        const row = p as { id: string; name: string | null; display_name: string | null }
        const label = row.display_name ?? row.name ?? null
        if (label) amNames.set(row.id, label)
      }
    }
  }

  // ─── Lens status: only check for a Definitive master, otherwise 'none' ───
  const lensIds = rows.map(r => r.lens_id).filter((id): id is string => !!id)
  const definitiveLensIds = new Set<string>()
  const draftLensIds = new Set<string>()
  if (lensIds.length > 0) {
    for (let i = 0; i < lensIds.length; i += 50) {
      const chunk = lensIds.slice(i, i + 50)
      const { data: versions, error: vErr } = await client
        .from('lens_versions')
        .select('lens_id, is_definitive')
        .in('lens_id', chunk)
        .eq('lens_type', 'master')
        .eq('is_current', true)
      if (vErr) {
        throw new Error(`Failed to resolve archived lens versions: ${vErr.message}`)
      }
      for (const v of versions ?? []) {
        const row = v as { lens_id: string | null; is_definitive: boolean | null }
        if (!row.lens_id) continue
        if (row.is_definitive) definitiveLensIds.add(row.lens_id)
        else draftLensIds.add(row.lens_id)
      }
    }
  }

  return rows.map(r => ({
    id: r.id,
    name: r.name,
    slug: r.slug,
    am_user_id: r.am_user_id,
    am_name: r.am_user_id ? amNames.get(r.am_user_id) ?? null : null,
    archived_at: r.archived_at,
    lens_status: r.lens_id
      ? definitiveLensIds.has(r.lens_id)
        ? 'definitive'
        : draftLensIds.has(r.lens_id)
          ? 'draft'
          : 'none'
      : 'none',
  }))
}
