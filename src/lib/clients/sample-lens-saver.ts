import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Business logic for `POST /api/clients/[workspaceId]/sample-lens/[lensId]/save` (U3).
 *
 * Sample-lens save mirrors `saveMasterLens` but is simpler:
 *   - No validator gate (sample lens has no strict structural contract in v1).
 *   - No `is_definitive` concept (only master lenses can be promoted).
 *   - No metadata-table or card-summary preservation — the sample lens
 *     `json_payload` only carries the raw markdown plus extraction stats.
 *
 * Concurrency uses the same row-level CAS as master save (C-004): one UPDATE
 * marks the prior `is_current=true, version_number=expectedVersion` row stale,
 * then we INSERT the new version. Two concurrent saves with the same
 * `expectedVersion` race on the CAS UPDATE — the loser sees zero rows updated
 * and falls through to a stale-recovery branch.
 */

export type SaveSampleResult =
  | {
      status: 'ok'
      versionId: string
      versionNumber: number
      sampleLensMd: string
    }
  | { status: 'not_found' }
  | { status: 'stale'; currentVersion: number }

export interface SaveSampleParams {
  workspaceId: string
  lensId: string
  expectedVersion: number
  sampleLensMd: string
  changedByUserId: string
}

interface CurrentVersionRow {
  id: string
  version_number: number
  json_payload: Record<string, unknown> | null
  lens_type: string
}

export async function saveSampleLens(
  client: SupabaseClient,
  params: SaveSampleParams
): Promise<SaveSampleResult> {
  // ─── Step 1: read the current sample version ───
  const { data: currentRow, error: readErr } = await client
    .from('lens_versions')
    .select('id, version_number, json_payload, lens_type')
    .eq('lens_id', params.lensId)
    .eq('is_current', true)
    .maybeSingle()

  if (readErr) {
    throw new Error(
      `Failed to read current sample version for lens ${params.lensId}: ${readErr.message}`
    )
  }
  if (!currentRow) {
    return { status: 'not_found' }
  }

  const current = currentRow as CurrentVersionRow
  if (current.lens_type !== 'sample') {
    // Defensive — this route is sample-only. If the wrong lensId is wired
    // in we want a 404, not a silent overwrite of a different lens type.
    return { status: 'not_found' }
  }

  // ─── Step 2: build new json_payload ───
  // Preserve the prior payload's extraction metadata (sample_count,
  // total_words_analyzed, etc.) and only overwrite `sample_lens_md` plus the
  // `extracted_at` timestamp.
  const priorPayload = { ...((current.json_payload ?? {}) as Record<string, unknown>) }
  // This is a WHOLESALE spread, so it would faithfully carry a legacy
  // `is_definitive` copy forward on every save and resurrect the key ENG-173
  // deleted. `lens_versions.is_definitive` is the column and the only source of
  // truth; sample lenses never have one at all. Drop it here rather than trusting
  // the one-shot data migration to have caught every row.
  delete priorPayload.is_definitive
  const jsonPayload: Record<string, unknown> = {
    ...priorPayload,
    sample_lens_md: params.sampleLensMd,
    extracted_at: new Date().toISOString(),
  }

  // ─── Step 3: CAS clear of prior is_current row (C-004) ───
  const { data: clearedRows, error: clearErr } = await client
    .from('lens_versions')
    .update({ is_current: false })
    .eq('lens_id', params.lensId)
    .eq('is_current', true)
    .eq('version_number', params.expectedVersion)
    .select('id, version_number')

  if (clearErr) {
    throw new Error(
      `Failed to mark prior sample version stale for lens ${params.lensId}: ${clearErr.message}`
    )
  }

  const clearedArr = Array.isArray(clearedRows) ? clearedRows : []
  if (clearedArr.length === 0) {
    // CAS miss — re-read to surface the actual current version_number.
    const { data: reread } = await client
      .from('lens_versions')
      .select('version_number')
      .eq('lens_id', params.lensId)
      .eq('is_current', true)
      .maybeSingle()
    const rereadRow = reread as { version_number?: number } | null
    return {
      status: 'stale',
      currentVersion: rereadRow?.version_number ?? current.version_number,
    }
  }

  // ─── Step 4: insert the new version ───
  const nextVersion = current.version_number + 1

  const { data: inserted, error: insertErr } = await client
    .from('lens_versions')
    .insert({
      lens_id: params.lensId,
      version_number: nextVersion,
      json_payload: jsonPayload,
      is_current: true,
      is_definitive: false,
      created_by: params.changedByUserId,
      lens_type: 'sample',
    })
    .select('id, version_number')
    .single()

  if (insertErr || !inserted) {
    throw new Error(
      `Failed to insert new sample version for lens ${params.lensId}: ${
        insertErr?.message ?? 'unknown error'
      }`
    )
  }

  return {
    status: 'ok',
    versionId: inserted.id as string,
    versionNumber: inserted.version_number as number,
    sampleLensMd: params.sampleLensMd,
  }
}
