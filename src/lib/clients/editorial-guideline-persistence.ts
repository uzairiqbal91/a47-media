import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  EditorialGuideline,
  EditorialGuidelineVersion,
} from '@/types/database'
import { renderGuidelineMarkdown } from './editorial-guideline-markdown-renderer'
import type { EditorialGuidelinePayload } from './editorial-guideline-types'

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
 * Append a new version to a guideline atomically. Delegates to the Postgres
 * function `replace_current_editorial_guideline_version` which, in one
 * transaction:
 *
 *   - computes `version_number = MAX + 1` under a row lock on the parent
 *   - flips prior `is_current=true` rows to `is_current=false`
 *   - INSERTs the new row with `is_current=true`, `is_approved=false`,
 *     `version=1`
 *
 * Either both writes happen or neither does. This eliminates the
 * zero-is_current window the previous JS-side two-statement sequence opened
 * up when an INSERT failed after the UPDATE committed (C-005). The
 * `(editorial_guideline_id, version_number)` unique index in U1 and the
 * dm-2 unique `is_current` partial index (B1) both still apply.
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

  const { data: rpcRow, error: rpcErr } = await client.rpc(
    'replace_current_editorial_guideline_version',
    {
      p_guideline_id: guidelineId,
      p_json_payload: jsonPayload,
      p_created_by: createdByUserId,
      p_is_approved: false,
      p_version_number: null,
    },
  )

  if (rpcErr || !rpcRow) {
    throw new Error(
      `Failed to insert editorial_guideline_version for guideline ${guidelineId}: ${
        rpcErr?.message || 'unknown error'
      }`,
    )
  }

  const inserted = (Array.isArray(rpcRow) ? rpcRow[0] : rpcRow) as GuidelineVersionRow

  // O2: a freshly-inserted version ships with rendered_markdown = NULL (the
  // `replace_current_editorial_guideline_version` RPC only takes the payload). Render it now so
  // the invariant "the current version always carries fresh markdown" holds from creation — the
  // saver keeps it in lock-step thereafter, and approval re-renders. Changing the RPC signature
  // would be a SECURITY DEFINER migration; a post-insert UPDATE avoids that and covers every
  // insert caller. Best-effort: a render failure must not fail the generate — the saver/approve
  // paths will populate it on the next write. Only a payload with a `sections` object can render;
  // a degenerate payload has nothing to render (and never reaches here in prod — generate always
  // produces a validated payload).
  const payload = jsonPayload as { sections?: unknown }
  if (payload && typeof payload.sections === 'object' && payload.sections !== null) {
    try {
      const rendered = renderGuidelineMarkdown(
        jsonPayload as unknown as EditorialGuidelinePayload,
      )
      const { error: renderErr } = await client
        .from('editorial_guideline_versions')
        .update({ rendered_markdown: rendered })
        .eq('id', inserted.id)
      if (renderErr) {
        console.warn(
          '[editorial-guideline-persistence] failed to write rendered_markdown on insert',
          { versionId: inserted.id, error: renderErr.message },
        )
      } else {
        inserted.rendered_markdown = rendered
      }
    } catch (err) {
      console.warn(
        '[editorial-guideline-persistence] renderGuidelineMarkdown threw on insert',
        { versionId: inserted.id, error: (err as Error).message },
      )
    }
  }

  return inserted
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
/**
 * ENG-404 U9 (R13, R14; KTD7) — the CURRENT SAVED version, approved or not. What the writer reads.
 *
 * ─── This deliberately reverses a documented invariant ───
 *
 * "Approval is the gate" was the rule: only an approved version reached any model. It produced a
 * third state nobody could see — saved, not approved, not live — and an instrumented trace found
 * guideline edits after approval reaching no model at all until re-approved. "My change did nothing"
 * was frequently true and always invisible. KD7 settles the reversal: steering speed wins, and the
 * publish-time compliance gate remains the backstop that approval was standing in for.
 *
 * Approval is now a recorded MILESTONE (`is_approved`, `approved_at`, `approved_by_name`), not a
 * precondition for being read. {@link getCurrentApprovedVersion} still exists and is still correct
 * for anything that genuinely wants the approved snapshot — a compliance record, an audit view. It
 * is simply no longer what the writer reads.
 *
 * Before this shipped, every current version's rendered columns were recomputed from `json_payload`
 * (`scripts/eng404-guideline-liveness-census.ts`). Without that, a row edited after approval still
 * carried its approval-time render, and serving THAT under a live stamp would have recreated the
 * very bug this change exists to kill.
 */
export async function getCurrentLiveVersion(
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

  const current = await client
    .from('editorial_guideline_versions')
    .select('*')
    .eq('editorial_guideline_id', parent.data.id as string)
    .eq('is_current', true)
    .is('archived_at', null)
    .maybeSingle()

  return (current.data as GuidelineVersionRow | null) ?? null
}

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
 *
 * B3 / api-004: `created_by` (raw UUID) is intentionally NOT exposed — the
 * sibling lens-versions route resolves it to `created_by_name` and drops the
 * UUID. Mirroring that posture keeps `auth.users.id` out of staff-facing
 * payloads (defense-in-depth — the route is staff-only today, but a future
 * widening shouldn't accidentally expose user IDs).
 */
export interface GuidelineVersionHistoryEntry {
  id: string
  // FK back to the parent `editorial_guidelines` row. Surfaced because the
  // client hook (use-editorial-guideline-actions.ts) uses it to build mutation
  // URLs after refetchEverything() refreshes the version state — without it,
  // the next "generate questions" / "extract" / "approve" / "rollback" POST
  // interpolates `undefined` into the path and gets 403'd at the route.
  editorial_guideline_id: string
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
      'id, editorial_guideline_id, version_number, json_payload, rendered_markdown, is_current, is_approved, approved_by_name, approved_at, version_at_approval, version, created_at, created_by',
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
    editorial_guideline_id: string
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

  // B3 / api-004: do NOT expose `created_by` raw UUID — only the resolved
  // `created_by_name`. Mirrors the lens-versions route shape.
  return rows.map(r => ({
    id: r.id,
    editorial_guideline_id: r.editorial_guideline_id,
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
    created_by_name: r.created_by ? nameMap.get(r.created_by) ?? 'Unknown' : null,
  }))
}

// Re-export the row type for callers that want to type-narrow returned rows.
export type { EditorialGuideline }
