import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Lens-persistence helpers for the Clients section House Lens pipeline (U4+).
 *
 * The Clients pipeline keeps one `lenses` row per (workspace, type) — sample,
 * qa, master — with N versions in `lens_versions`. The legacy publisher lenses
 * (created by the retired `/dashboard/lens` UI, removed 2026-07-20) live in the
 * same `lenses` table but keep `client_workspace_id` and `lens_type` NULL (see
 * migration `20260511_link_lenses_to_client_workspaces.sql`).
 *
 * All four exports take an already-verified service-role client — caller is
 * expected to have run `createStaffWorkspaceClient(...)` first. Never pass a
 * raw service client straight from `createServiceClient()` here.
 */

export type LensType = 'sample' | 'qa' | 'master'

/** Master-lens payload includes the raw markdown synthesis output. */
interface MasterLensPayload {
  master_lens_md?: string
}

/**
 * Get-or-create the (client_workspace_id, lens_type) lens row.
 *
 * Returns the lens row id. The name follows the convention
 * `<workspaceName> — <lensType>` so it's recognisable in admin tooling; the
 * uniqueness contract is the partial unique index on
 * (client_workspace_id, lens_type), not the name.
 *
 * Concurrent inserters race on the partial unique index — we handle 23505 by
 * re-selecting (the winner already inserted; we just want their id).
 */
export async function upsertLensForType(
  client: SupabaseClient,
  params: {
    workspaceId: string
    workspaceName: string
    lensType: LensType
    createdByUserId: string
  }
): Promise<{ lensId: string }> {
  const { workspaceId, workspaceName, lensType, createdByUserId } = params

  // Fast path — does the lens already exist?
  // Excludes soft-deleted rows so a freshly-upserted lens is created rather
  // than resurrecting an archived one (CLAUDE.md soft-delete invariant).
  const existing = await client
    .from('lenses')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .eq('lens_type', lensType)
    .is('archived_at', null)
    .maybeSingle()

  if (existing.data?.id) {
    return { lensId: existing.data.id as string }
  }

  // Slow path — INSERT. `publisher_id` is the legacy owner column; we set it
  // to the acting staff user (this preserved attribution for the now-retired
  // operator `/dashboard/lens` listing, which filtered by publisher_id, and
  // still keeps these rows owned by a real staff user rather than a client).
  const inserted = await client
    .from('lenses')
    .insert({
      publisher_id: createdByUserId,
      name: `${workspaceName} — ${lensType}`,
      client_workspace_id: workspaceId,
      lens_type: lensType,
    })
    .select('id')
    .single()

  if (inserted.data?.id) {
    return { lensId: inserted.data.id as string }
  }

  // 23505 = unique violation. A concurrent caller beat us to the insert; the
  // partial unique index on (client_workspace_id, lens_type) prevents the
  // duplicate. Re-select to grab their row's id.
  const errCode = (inserted.error as { code?: string } | null)?.code
  if (errCode === '23505') {
    // Same soft-delete filter as the fast path — if the colliding row is
    // archived, fall through to the throw rather than returning a
    // soft-deleted lens id.
    const retry = await client
      .from('lenses')
      .select('id')
      .eq('client_workspace_id', workspaceId)
      .eq('lens_type', lensType)
      .is('archived_at', null)
      .single()
    if (retry.data?.id) return { lensId: retry.data.id as string }
  }

  throw new Error(
    `Failed to upsert lens for workspace ${workspaceId} type ${lensType}: ${
      inserted.error?.message || 'unknown error'
    }`
  )
}

/**
 * Append a new version to a lens. Marks all prior versions of the same lens
 * `is_current = false`, then INSERTs the new version with
 * `version_number = MAX(version_number) + 1` for the lens.
 *
 * `is_definitive` is `false` on insert; promotion happens via the Definitive
 * route (U7) for master-type lenses. For sample/qa, `is_definitive` stays
 * `false`.
 *
 * Known minor race: the SELECT MAX + INSERT pair is not transactional through
 * the Supabase JS client. A concurrent insert could 23505 on the
 * (lens_id, version_number) unique index. For v1 we accept this; the
 * "regenerate twice in the same second" case is rare in the operator UI.
 */
export async function insertLensVersion(
  client: SupabaseClient,
  params: {
    lensId: string
    jsonPayload: Record<string, unknown>
    createdByUserId: string
    lensType: LensType
    /**
     * Extra row columns for THIS insert, merged under the fields above.
     *
     * Deliberately opaque: the master generator uses it to carry
     * `writer_target_article_words` onto a regenerated version (ENG-317 R9), and this helper stays
     * generic rather than learning about that column — sample and Q&A lenses have no such field,
     * and a lens-type-specific branch here is a shared helper acquiring one caller's schema.
     *
     * Merged FIRST, so the identity fields below (`lens_id`, `is_current`, `lens_type`, …) cannot
     * be overridden by a caller. Those are this helper's contract, not a parameter.
     */
    columns?: Record<string, unknown>
  }
): Promise<{
  versionId: string
  versionNumber: number
  jsonPayload: Record<string, unknown>
}> {
  const { lensId, jsonPayload, createdByUserId, lensType, columns } = params

  const { error: updateError } = await client
    .from('lens_versions')
    .update({ is_current: false })
    .eq('lens_id', lensId)
    .eq('is_current', true)

  if (updateError) {
    throw new Error(
      `Failed to mark prior lens versions stale for lens ${lensId}: ${updateError.message}`
    )
  }

  // (lens_id, version_number) unique index guards against races.
  const { data: maxRow, error: maxError } = await client
    .from('lens_versions')
    .select('version_number')
    .eq('lens_id', lensId)
    .order('version_number', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (maxError) {
    throw new Error(
      `Failed to read max version_number for lens ${lensId}: ${maxError.message}`
    )
  }

  const nextVersion =
    typeof maxRow?.version_number === 'number' ? maxRow.version_number + 1 : 1

  const { data: inserted, error: insertError } = await client
    .from('lens_versions')
    .insert({
      ...columns,
      lens_id: lensId,
      version_number: nextVersion,
      json_payload: jsonPayload,
      is_current: true,
      is_definitive: false,
      created_by: createdByUserId,
      lens_type: lensType,
    })
    .select('id, version_number, json_payload')
    .single()

  if (insertError || !inserted) {
    throw new Error(
      `Failed to insert lens_version for lens ${lensId}: ${
        insertError?.message || 'unknown error'
      }`
    )
  }

  return {
    versionId: inserted.id as string,
    versionNumber: inserted.version_number as number,
    jsonPayload: (inserted.json_payload ?? jsonPayload) as Record<
      string,
      unknown
    >,
  }
}

/**
 * Look up the current version (`is_current = true`) of the lens for
 * `(workspaceId, lensType)`. Returns `null` if either the lens row or its
 * current version is missing.
 *
 * Two-query path: (1) find the lens row, (2) find its current version. A
 * nested select would work too, but two queries keeps the failure modes
 * (lens missing vs. version missing) easier to reason about.
 */
export async function getCurrentLensVersion(
  client: SupabaseClient,
  params: { workspaceId: string; lensType: LensType }
): Promise<{
  lensId: string
  versionId: string
  versionNumber: number
  jsonPayload: Record<string, unknown>
} | null> {
  const { workspaceId, lensType } = params

  const lens = await client
    .from('lenses')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .eq('lens_type', lensType)
    .is('archived_at', null)
    .maybeSingle()

  if (!lens.data?.id) return null

  const version = await client
    .from('lens_versions')
    .select('id, version_number, json_payload')
    .eq('lens_id', lens.data.id)
    .eq('is_current', true)
    .maybeSingle()

  if (!version.data?.id) return null

  return {
    lensId: lens.data.id as string,
    versionId: version.data.id as string,
    versionNumber: version.data.version_number as number,
    jsonPayload: (version.data.json_payload ?? {}) as Record<string, unknown>,
  }
}

/**
 * Extract `master_lens_md` from a master-type version's `json_payload`. Used
 * by U7's save route, U11's editor, and U12's print view. Defensive against
 * missing payloads or wrong lens_type — returns `null` rather than throwing.
 */
export function getMasterLensMarkdown(version: {
  lens_type?: string | null
  json_payload?: unknown
}): string | null {
  if (version.lens_type !== 'master') return null
  const payload = version.json_payload as MasterLensPayload | null | undefined
  if (!payload || typeof payload !== 'object') return null
  const md = payload.master_lens_md
  return typeof md === 'string' && md.length > 0 ? md : null
}
