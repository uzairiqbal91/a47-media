import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  EditorialGuideline,
  EditorialGuidelineVersion,
} from '@/types/database'

/**
 * Editorial-guideline persistence helpers (U3).
 *
 * Mirrors `src/lib/clients/lens-persistence.ts` for the new
 * `editorial_guidelines` parent + `editorial_guideline_versions` log shipped
 * in U1. The two tables hold one parent row per workspace (partial unique on
 * `client_workspace_id WHERE archived_at IS NULL`) and an append-only
 * version log.
 *
 * Every export takes an already-verified service-role client — caller is
 * expected to have run `createStaffWorkspaceClient(...)` first. Never pass a
 * raw service client straight from `createServiceClient()` here.
 *
 * The "version" column on a version row is the CAS optimistic-lock token,
 * bumped on every in-place draft edit. `version_number` is the human-facing
 * monotonic counter — only bumped on generation, extraction-merge, or
 * rollback.
 */

/** Subset of `editorial_guideline_versions` returned by the helpers. */
export type GuidelineVersionRow = EditorialGuidelineVersion

/**
 * Get-or-create the per-workspace `editorial_guidelines` parent row.
 *
 * Returns `{ id, created }`. The partial unique index on
 * `(client_workspace_id) WHERE archived_at IS NULL` is the safety net against
 * concurrent inserters; we recover via re-select on 23505.
 */
export async function upsertEditorialGuideline(
  client: SupabaseClient,
  params: { workspaceId: string; createdByUserId: string },
): Promise<{ id: string; created: boolean }> {
  const { workspaceId } = params

  // Fast path — does the parent row already exist?
  const existing = await client
    .from('editorial_guidelines')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .is('archived_at', null)
    .maybeSingle()

  if (existing.data?.id) {
    return { id: existing.data.id as string, created: false }
  }

  // Slow path — INSERT.
  const inserted = await client
    .from('editorial_guidelines')
    .insert({
      client_workspace_id: workspaceId,
    })
    .select('id')
    .single()

  if (inserted.data?.id) {
    return { id: inserted.data.id as string, created: true }
  }

  // 23505 = unique violation. A concurrent caller beat us; re-select.
  const errCode = (inserted.error as { code?: string } | null)?.code
  if (errCode === '23505') {
    const retry = await client
      .from('editorial_guidelines')
      .select('id')
      .eq('client_workspace_id', workspaceId)
      .is('archived_at', null)
      .single()
    if (retry.data?.id) {
      return { id: retry.data.id as string, created: false }
    }
  }

  throw new Error(
    `Failed to upsert editorial_guideline for workspace ${workspaceId}: ${
      inserted.error?.message || 'unknown error'
    }`,
  )
}

/**
 * Append a new version to a guideline. Marks prior `is_current=true` rows
 * stale in a single UPDATE; computes `version_number = MAX + 1`; INSERTs the
 * new row with `is_current=true`, `is_approved=false`, `version=1`.
 *
 * Known minor race (same as `insertLensVersion`): SELECT MAX + INSERT is not
 * transactional through the JS client. The `(editorial_guideline_id,
 * version_number)` unique index in U1 prevents data corruption — a concurrent
 * insert would 23505 and surface here as a thrown error rather than a silent
 * duplicate.
 */
export async function insertGuidelineVersion(
  client: SupabaseClient,
  params: {
    guidelineId: string
    jsonPayload: Record<string, unknown>
    createdByUserId: string
  },
): Promise<GuidelineVersionRow> {
  const { guidelineId, jsonPayload, createdByUserId } = params

  // Step 1: mark prior versions stale.
  const { error: updateError } = await client
    .from('editorial_guideline_versions')
    .update({ is_current: false })
    .eq('editorial_guideline_id', guidelineId)
    .eq('is_current', true)

  if (updateError) {
    throw new Error(
      `Failed to mark prior guideline versions stale for guideline ${guidelineId}: ${updateError.message}`,
    )
  }

  // Step 2: compute next version_number.
  const { data: maxRow, error: maxError } = await client
    .from('editorial_guideline_versions')
    .select('version_number')
    .eq('editorial_guideline_id', guidelineId)
    .order('version_number', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (maxError) {
    throw new Error(
      `Failed to read max version_number for guideline ${guidelineId}: ${maxError.message}`,
    )
  }

  const nextVersionNumber =
    typeof maxRow?.version_number === 'number' ? maxRow.version_number + 1 : 1

  // Step 3: INSERT the new version.
  const { data: inserted, error: insertError } = await client
    .from('editorial_guideline_versions')
    .insert({
      editorial_guideline_id: guidelineId,
      version_number: nextVersionNumber,
      json_payload: jsonPayload,
      is_current: true,
      is_approved: false,
      version: 1,
      created_by: createdByUserId,
    })
    .select('*')
    .single()

  if (insertError || !inserted) {
    throw new Error(
      `Failed to insert editorial_guideline_version for guideline ${guidelineId}: ${
        insertError?.message || 'unknown error'
      }`,
    )
  }

  return inserted as GuidelineVersionRow
}

/**
 * Look up the current version (`is_current = true`) of the editorial
 * guideline for `workspaceId`. Returns `null` if either the parent row or its
 * current version is missing.
 *
 * Two-query path matches `getCurrentLensVersion` — keeps the failure modes
 * (parent missing vs version missing) easy to reason about.
 */
export async function getCurrentGuidelineVersion(
  client: SupabaseClient,
  params: { workspaceId: string },
): Promise<GuidelineVersionRow | null> {
  const parent = await client
    .from('editorial_guidelines')
    .select('id')
    .eq('client_workspace_id', params.workspaceId)
    .is('archived_at', null)
    .maybeSingle()

  if (!parent.data?.id) return null

  const version = await client
    .from('editorial_guideline_versions')
    .select('*')
    .eq('editorial_guideline_id', parent.data.id as string)
    .eq('is_current', true)
    .maybeSingle()

  if (!version.data) return null
  return version.data as GuidelineVersionRow
}

/**
 * Look up the row that is BOTH current AND approved — the export endpoint's
 * happy-path response. If no such row exists (e.g. rolled-back-from-approved
 * where the prior approval was lost), falls back to the most recent
 * `is_approved = true` row in the version log (R20 nuance).
 *
 * Returns `null` if no version has ever been approved.
 */
export async function getCurrentApprovedVersion(
  client: SupabaseClient,
  params: { workspaceId: string },
): Promise<GuidelineVersionRow | null> {
  const parent = await client
    .from('editorial_guidelines')
    .select('id')
    .eq('client_workspace_id', params.workspaceId)
    .is('archived_at', null)
    .maybeSingle()

  if (!parent.data?.id) return null
  const guidelineId = parent.data.id as string

  // Fast path — current AND approved.
  const currentApproved = await client
    .from('editorial_guideline_versions')
    .select('*')
    .eq('editorial_guideline_id', guidelineId)
    .eq('is_current', true)
    .eq('is_approved', true)
    .maybeSingle()

  if (currentApproved.data) return currentApproved.data as GuidelineVersionRow

  // Fallback — most recent approved row (even if no longer current).
  const fallback = await client
    .from('editorial_guideline_versions')
    .select('*')
    .eq('editorial_guideline_id', guidelineId)
    .eq('is_approved', true)
    .order('version_number', { ascending: false })
    .limit(1)
    .maybeSingle()

  if (!fallback.data) return null
  return fallback.data as GuidelineVersionRow
}

/**
 * One history entry: a version row plus its resolved creator display name.
 * Shape mirrors `GET /api/clients/[workspaceId]/lens-versions`.
 */
export interface GuidelineVersionHistoryEntry {
  id: string
  version_number: number
  is_current: boolean
  is_approved: boolean
  approved_by_name: string | null
  approved_at: string | null
  version_at_approval: number | null
  version: number
  json_payload: Record<string, unknown>
  rendered_markdown: string | null
  created_at: string
  created_by: string | null
  created_by_name: string | null
}

/**
 * Return the full version history for the workspace's editorial guideline,
 * sorted `version_number DESC`, with creator display names batch-resolved via
 * a single `.in()` lookup on `publishers`. Mirrors the shape used by
 * `/api/clients/[workspaceId]/lens-versions/route.ts` (but data-only — no
 * HTTP framing).
 *
 * Returns an empty array when no parent row exists yet.
 */
export async function getGuidelineVersionHistory(
  client: SupabaseClient,
  params: { workspaceId: string },
): Promise<GuidelineVersionHistoryEntry[]> {
  const parent = await client
    .from('editorial_guidelines')
    .select('id')
    .eq('client_workspace_id', params.workspaceId)
    .is('archived_at', null)
    .maybeSingle()

  if (!parent.data?.id) return []

  const { data: versions, error } = await client
    .from('editorial_guideline_versions')
    .select(
      'id, version_number, json_payload, rendered_markdown, is_current, is_approved, approved_by_name, approved_at, version_at_approval, version, created_at, created_by',
    )
    .eq('editorial_guideline_id', parent.data.id as string)
    .order('version_number', { ascending: false })

  if (error) {
    throw new Error(
      `Failed to load editorial_guideline_versions for workspace ${params.workspaceId}: ${error.message}`,
    )
  }

  const rows = (versions ?? []) as Array<{
    id: string
    version_number: number
    json_payload: Record<string, unknown> | null
    rendered_markdown: string | null
    is_current: boolean
    is_approved: boolean
    approved_by_name: string | null
    approved_at: string | null
    version_at_approval: number | null
    version: number
    created_at: string
    created_by: string | null
  }>

  // Batched creator-name resolution — single `.in()` on publishers.
  const creatorIds = Array.from(
    new Set(rows.map(r => r.created_by).filter((id): id is string => !!id)),
  )
  let nameMap = new Map<string, string>()
  if (creatorIds.length > 0) {
    const { data: publishers } = await client
      .from('publishers')
      .select('id, name, display_name')
      .in('id', creatorIds)
    nameMap = new Map(
      (publishers ?? []).map(p => {
        const row = p as {
          id: string
          name: string | null
          display_name: string | null
        }
        return [row.id, row.display_name || row.name || 'Unknown']
      }),
    )
  }

  return rows.map(r => ({
    id: r.id,
    version_number: r.version_number,
    is_current: r.is_current,
    is_approved: r.is_approved,
    approved_by_name: r.approved_by_name,
    approved_at: r.approved_at,
    version_at_approval: r.version_at_approval,
    version: r.version,
    json_payload: r.json_payload ?? {},
    rendered_markdown: r.rendered_markdown,
    created_at: r.created_at,
    created_by: r.created_by,
    created_by_name: r.created_by ? nameMap.get(r.created_by) ?? 'Unknown' : null,
  }))
}

// Re-export the row type for callers that want to type-narrow returned rows.
export type { EditorialGuideline }
