import type { SupabaseClient } from '@supabase/supabase-js'
import { writePatchAuditEntries } from '@/lib/clients/audit-log'
import type { EditorialGuidelineVersion } from '@/types/database'

/**
 * Business logic for the Clients CRUD API (U5).
 *
 * Pulled out of `src/app/api/clients/route.ts` and
 * `src/app/api/clients/[workspaceId]/route.ts` so the route handlers stay thin
 * (auth + staff gate + map result to `NextResponse`) and the interesting
 * logic — sort order, lens-status derivation, optimistic CAS UPDATE plus
 * audit-log diffing — is testable without a NextRequest harness.
 *
 * All three exports take an already-verified service-role client; the caller
 * is responsible for staff verification via `createStaffWorkspaceClient` or
 * the `is_staff` RPC. Never pass a raw service client straight from
 * `createServiceClient()` here.
 */

// ────────────────────────────────────────────────────────────
// Types
// ────────────────────────────────────────────────────────────

export type LensStatus = 'none' | 'draft' | 'definitive'

/** Shape returned by `listClientWorkspaces` — one row per non-archived client. */
export interface ClientListItem {
  id: string
  name: string
  slug: string
  am_user_id: string | null
  am_name: string | null
  lens_id: string | null
  lens_status: LensStatus
  next_refresh_due: string | null
  last_edited_by_user_id: string | null
  last_edited_by_name: string | null
  last_edited_at: string
}

/** Mutable fields the PATCH route accepts. */
export interface ClientPatchUpdates {
  name?: string
  slug?: string
  am_user_id?: string | null
  editorial_owner_name?: string | null
  primary_beats?: string[]
  next_refresh_due?: string | null
  interview_date?: string | null
  sample_inputs?: string[]
  /** ENG-436 — the staff-set "test client" switch. Not server-managed (KTD4). */
  is_test?: boolean
}

export interface PatchClientWorkspaceParams {
  workspaceId: string
  expectedVersion: number
  updates: ClientPatchUpdates
  changedByUserId: string
}

export type PatchClientWorkspaceResult =
  | { status: 'ok'; workspace: Record<string, unknown> }
  | { status: 'stale'; currentVersion: number }
  | { status: 'not_found' }
  | { status: 'slug_conflict' }

// ────────────────────────────────────────────────────────────
// Lens status
// ────────────────────────────────────────────────────────────

/**
 * Compute the workspace's lens status without doing a join in the caller.
 *
 * - `'none'`        — workspace has no lens linked yet
 * - `'definitive'`  — there is a `lens_versions` row for the linked lens with
 *                     `lens_type='master'` AND `is_definitive=true` AND
 *                     `is_current=true`
 * - `'draft'`       — workspace has a lens but no Definitive master version
 *
 * Pure function — callers pass in the boolean `hasDefinitiveMaster` they
 * batch-fetched in `listClientWorkspaces`.
 */
export function computeLensStatus(
  workspace: { lens_id: string | null },
  hasDefinitiveMaster: boolean
): LensStatus {
  if (!workspace.lens_id) return 'none'
  return hasDefinitiveMaster ? 'definitive' : 'draft'
}

// ────────────────────────────────────────────────────────────
// List
// ────────────────────────────────────────────────────────────

const LIST_COLUMNS =
  'id, name, slug, am_user_id, lens_id, next_refresh_due, updated_at, updated_by, version, archived_at, origin'

interface RawWorkspaceRow {
  id: string
  name: string
  slug: string
  am_user_id: string | null
  lens_id: string | null
  next_refresh_due: string | null
  updated_at: string
  updated_by: string | null
  version: number
  archived_at: string | null
  /** ENG-2109: 'chat' for a brand made with add_brand. */
  origin?: string | null
}

/**
 * Fetch all non-archived client_workspaces with denormalised display fields:
 * AM name, last-editor name, and lens status (none/draft/definitive).
 *
 * Sort: overdue (next_refresh_due < today) first, then next_refresh_due
 * ascending, nulls last. Performed in JS so the SQL stays a single query.
 *
 * Two batched lookups follow the main SELECT:
 *   1. `publishers` for `{am_user_id} ∪ {updated_by}` → display names
 *   2. `lens_versions` for `{lens_id}` → which lenses have a Definitive
 *      current master version
 *
 * Both are `.in()` lookups — fine for v1 list sizes. If clients ever exceed
 * the PostgREST URL limit (~50 IDs), wrap in `queryInChunks`.
 */
export async function listClientWorkspaces(
  client: SupabaseClient
): Promise<ClientListItem[]> {
  const { data: workspaces, error } = await client
    .from('client_workspaces')
    .select(LIST_COLUMNS)
    .eq('workspace_kind', 'standard')
    .is('archived_at', null)

  if (error) {
    throw new Error(`Failed to list client workspaces: ${error.message}`)
  }
  if (!workspaces || workspaces.length === 0) return []

  // ENG-2109: brands made in chat are not agency clients; Mission Control lists them on their own.
  const rows = (workspaces as RawWorkspaceRow[]).filter((row) => row.origin !== 'chat')
  if (rows.length === 0) return []

  // ─── Batch lookup #1: publisher names (AM + last editor) ───
  const publisherIds = new Set<string>()
  for (const r of rows) {
    if (r.am_user_id) publisherIds.add(r.am_user_id)
    if (r.updated_by) publisherIds.add(r.updated_by)
  }
  const publisherNames = new Map<string, string>()
  if (publisherIds.size > 0) {
    const { data: pubs, error: pubError } = await client
      .from('publishers')
      .select('id, name, display_name')
      .in('id', Array.from(publisherIds))
    if (pubError) {
      throw new Error(`Failed to resolve publisher names: ${pubError.message}`)
    }
    for (const p of pubs ?? []) {
      const row = p as { id: string; name: string | null; display_name: string | null }
      const label = row.display_name ?? row.name ?? null
      if (label) publisherNames.set(row.id, label)
    }
  }

  // ─── Batch lookup #2: which lenses have a Definitive current master? ───
  const lensIds = rows.map(r => r.lens_id).filter((id): id is string => !!id)
  const definitiveLensIds = new Set<string>()
  if (lensIds.length > 0) {
    const { data: versions, error: vErr } = await client
      .from('lens_versions')
      .select('lens_id')
      .in('lens_id', lensIds)
      .eq('lens_type', 'master')
      .eq('is_definitive', true)
      .eq('is_current', true)
    if (vErr) {
      throw new Error(`Failed to resolve definitive lens versions: ${vErr.message}`)
    }
    for (const v of versions ?? []) {
      const row = v as { lens_id: string | null }
      if (row.lens_id) definitiveLensIds.add(row.lens_id)
    }
  }

  // ─── Map raw rows → list items ───
  const items: ClientListItem[] = rows.map(r => ({
    id: r.id,
    name: r.name,
    slug: r.slug,
    am_user_id: r.am_user_id,
    am_name: r.am_user_id ? publisherNames.get(r.am_user_id) ?? null : null,
    lens_id: r.lens_id,
    lens_status: computeLensStatus(
      { lens_id: r.lens_id },
      r.lens_id ? definitiveLensIds.has(r.lens_id) : false
    ),
    next_refresh_due: r.next_refresh_due,
    last_edited_by_user_id: r.updated_by,
    last_edited_by_name: r.updated_by
      ? publisherNames.get(r.updated_by) ?? null
      : null,
    last_edited_at: r.updated_at,
  }))

  // ─── Sort: overdue first, then next_refresh_due ASC, nulls last ───
  const today = new Date().toISOString().slice(0, 10)
  items.sort((a, b) => {
    const aOverdue = a.next_refresh_due !== null && a.next_refresh_due < today
    const bOverdue = b.next_refresh_due !== null && b.next_refresh_due < today
    if (aOverdue !== bOverdue) return aOverdue ? -1 : 1
    // Nulls last.
    if (a.next_refresh_due === null && b.next_refresh_due === null) return 0
    if (a.next_refresh_due === null) return 1
    if (b.next_refresh_due === null) return -1
    return a.next_refresh_due < b.next_refresh_due ? -1 : 1
  })

  return items
}

// ────────────────────────────────────────────────────────────
// Patch (optimistic CAS + audit)
// ────────────────────────────────────────────────────────────

const PATCH_SELECT_COLUMNS =
  'id, name, slug, created_by, lens_id, brand_kit_id, agent_config, am_user_id, editorial_owner_name, interview_date, primary_beats, next_refresh_due, updated_by, version, created_at, updated_at, archived_at, sample_inputs, is_test'

interface PatchableWorkspaceRow {
  id: string
  version: number
  am_user_id: string | null
  editorial_owner_name: string | null
  next_refresh_due: string | null
  [key: string]: unknown
}

/**
 * Optimistic-locking PATCH on `client_workspaces`. Returns a discriminated
 * result the route maps to the right HTTP status.
 *
 * Flow:
 *   1. SELECT the current row (need it for version check + audit diff).
 *   2. If `current.version !== expectedVersion` → `stale`.
 *   3. CAS UPDATE filtered by `(id, version)`. If 0 rows updated (PGRST116
 *      from `.single()`), re-SELECT the version and return `stale`.
 *   4. On success, write protected-field audit entries (best-effort).
 *
 * The `version` column is bumped by `trg_increment_client_workspace_version`,
 * so the returned row already has the new value.
 */
export async function patchClientWorkspace(
  client: SupabaseClient,
  params: PatchClientWorkspaceParams
): Promise<PatchClientWorkspaceResult> {
  const { workspaceId, expectedVersion, updates, changedByUserId } = params

  // ─── Step 1: read current row ───
  const currentResult = await client
    .from('client_workspaces')
    .select(PATCH_SELECT_COLUMNS)
    .eq('id', workspaceId)
    .is('archived_at', null)
    .maybeSingle()

  if (currentResult.error) {
    throw new Error(
      `Failed to read workspace ${workspaceId}: ${currentResult.error.message}`
    )
  }
  if (!currentResult.data) {
    return { status: 'not_found' }
  }
  const oldRow = currentResult.data as PatchableWorkspaceRow

  // ─── Step 2: version pre-check ───
  if (oldRow.version !== expectedVersion) {
    return { status: 'stale', currentVersion: oldRow.version }
  }

  // ─── Step 3: build payload + CAS UPDATE ───
  const payload: Record<string, unknown> = { ...updates, updated_by: changedByUserId }

  const updateResult = await client
    .from('client_workspaces')
    .update(payload)
    .eq('id', workspaceId)
    .eq('version', expectedVersion)
    .select(PATCH_SELECT_COLUMNS)
    .single()

  if (updateResult.error) {
    const code = (updateResult.error as { code?: string }).code
    if (code === 'PGRST116') {
      // 0 rows updated — version raced between our read and our UPDATE.
      // Re-read to surface the latest version to the caller.
      const recheck = await client
        .from('client_workspaces')
        .select('version')
        .eq('id', workspaceId)
        .maybeSingle()
      const latest = (recheck.data as { version?: number } | null)?.version
      return {
        status: 'stale',
        currentVersion: typeof latest === 'number' ? latest : oldRow.version,
      }
    }
    if (code === '23505') {
      return { status: 'slug_conflict' }
    }
    throw new Error(
      `Failed to update workspace ${workspaceId}: ${updateResult.error.message}`
    )
  }

  const newRow = updateResult.data as PatchableWorkspaceRow

  // ─── Step 4: audit (best-effort) ───
  await writePatchAuditEntries(client, {
    workspaceId,
    // Every field named here must also be in PROTECTED_FIELDS — and every field in PROTECTED_FIELDS
    // must be named HERE. This literal is the whole input to the differ, so a field the audit module
    // protects but this call omits is silently never audited. That is not hypothetical: `name` was
    // added to PROTECTED_FIELDS by ENG-266 along with a migration widening the CHECK to admit it,
    // and was never added here — production held ZERO `name` audit rows for the nineteen days
    // between that ship and this fix, while the rename UI worked perfectly.
    oldRow: {
      am_user_id: oldRow.am_user_id,
      editorial_owner_name: oldRow.editorial_owner_name,
      next_refresh_due: oldRow.next_refresh_due,
      name: oldRow.name as string | undefined,
      // ENG-436 — a test-flag flip removes the client from the launchpad grid, the health-check
      // counts and the by-the-numbers totals. The client is still there, just nowhere anyone looks,
      // which makes an unlogged flip harder to reconstruct than a rename, not easier.
      is_test: oldRow.is_test as boolean | undefined,
    },
    newRow: {
      am_user_id: newRow.am_user_id,
      editorial_owner_name: newRow.editorial_owner_name,
      next_refresh_due: newRow.next_refresh_due,
      name: newRow.name as string | undefined,
      is_test: newRow.is_test as boolean | undefined,
    },
    changedByUserId,
  })

  return { status: 'ok', workspace: newRow }
}

// ────────────────────────────────────────────────────────────
// Editorial guideline state loader (U8)
// ────────────────────────────────────────────────────────────

/**
 * Shape returned by `loadCurrentEditorialGuideline`. `currentVersion` is the
 * `is_current=true` row (or null if the AM hasn't generated yet). `history`
 * is every version for the parent guideline sorted `version_number DESC` —
 * matches the `LensVersionHistoryList` history shape.
 */
export interface EditorialGuidelineLoadedState {
  guidelineId: string
  currentVersion: EditorialGuidelineVersion | null
  versionHistory: EditorialGuidelineVersion[]
}

/**
 * Load the per-workspace editorial guideline parent + every version row.
 *
 * Returns `null` when no `editorial_guidelines` parent exists for the
 * workspace (AM has not run the seeder yet). When the parent exists but
 * no versions are present (rare race), returns a state with
 * `currentVersion: null` and `versionHistory: []`.
 *
 * Two-query path mirrors `getCurrentGuidelineVersion`: (1) look up the
 * parent row keyed on `(client_workspace_id, archived_at IS NULL)`; (2)
 * SELECT all versions sorted DESC. Used by the Server Component
 * `ClientDetailPage` to prefetch Step 5 state.
 */
export async function loadCurrentEditorialGuideline(
  workspaceId: string,
  client: SupabaseClient,
): Promise<EditorialGuidelineLoadedState | null> {
  const parent = await client
    .from('editorial_guidelines')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .is('archived_at', null)
    .maybeSingle()

  if (parent.error) {
    throw new Error(
      `Failed to load editorial_guidelines for workspace ${workspaceId}: ${parent.error.message}`,
    )
  }
  if (!parent.data?.id) return null

  const guidelineId = parent.data.id as string

  const { data: versions, error } = await client
    .from('editorial_guideline_versions')
    .select('*')
    .eq('editorial_guideline_id', guidelineId)
    .order('version_number', { ascending: false })

  if (error) {
    throw new Error(
      `Failed to load editorial_guideline_versions for workspace ${workspaceId}: ${error.message}`,
    )
  }

  const rows = (versions ?? []) as EditorialGuidelineVersion[]
  const currentVersion = rows.find(v => v.is_current === true) ?? null

  return {
    guidelineId,
    currentVersion,
    versionHistory: rows,
  }
}
