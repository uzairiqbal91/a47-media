import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import type { OnboardingStatus } from './workspace-types'

/**
 * Creates a service client scoped for staff access to any workspace.
 *
 * Counterpart to createWorkspaceScopedClient: that helper verifies single-owner
 * (created_by = userId). This one verifies the caller is staff via the
 * is_staff() SQL helper added in U1, allowing cross-staff collaboration on
 * any non-archived client workspace.
 *
 * The staff bypass happens at the API route boundary via this verified service
 * client — RLS on client_workspaces stays single-owner, so direct queries from
 * authenticated role still respect ownership.
 *
 * ─── Discriminated result (B4 / rel-005) ───
 *
 * Earlier versions of this helper returned `null` for every failure mode —
 * "infra failed", "not staff", "workspace missing", "workspace archived"
 * all collapsed into the same value. Callers mapped null to 403, so a
 * transient `is_staff` RPC failure surfaced as a permission error to the
 * AM, blocking the route until the AM gave up (or the on-call noticed the
 * 500s that never came). The discriminated result below lets callers map
 * `infra_error` to 500 (with logging) while keeping 403 for genuine
 * permission denials.
 *
 * The `createStaffWorkspaceClient` thin wrapper retains the old
 * "null-or-session" return for backward compatibility with tests; the new
 * `createStaffWorkspaceSession` exports the discriminated result. Routes
 * should migrate to the new helper as they're touched.
 */

export interface StaffWorkspaceSession {
  /** The verified workspace record. */
  workspace: WorkspaceRow
  /** The Supabase service client (RLS bypassed — staff already verified). */
  client: SupabaseClient
  /** The verified workspaceId for query filters. */
  workspaceId: string
}

export type StaffWorkspaceClientResult =
  | ({ ok: true } & StaffWorkspaceSession)
  | { ok: false; reason: 'not_staff' }
  | { ok: false; reason: 'workspace_not_found' }
  | { ok: false; reason: 'infra_error'; error: string }

type WorkspaceRow = {
  id: string
  workspace_kind: 'standard'
  name: string
  slug: string
  created_by: string
  lens_id: string | null
  brand_kit_id: string | null
  agent_config: unknown
  am_user_id: string | null
  editorial_owner_name: string | null
  interview_date: string | null
  primary_beats: string[] | null
  next_refresh_due: string | null
  updated_by: string | null
  version: number
  created_at: string
  updated_at: string
  archived_at: string | null
  // Onboarding lifecycle (O1) — selected above; lets staff routes gate on / read it.
  onboarding_status: OnboardingStatus
  content_language: string | null
  // ENG-404 U1 — the language MENU (content_language stays the MAIN language) and the client
  // website, both server-managed by client_workspaces_block_client_writes.
  content_languages: string[] | null
  website_url: string | null
}

/**
 * Discriminated-result variant of `createStaffWorkspaceClient` (B4 / rel-005).
 * Lets callers map infra failures to 500 while keeping 403 for "not staff"
 * or "workspace missing". See module JSDoc for the rationale.
 *
 * @returns
 *   - `{ ok: true, workspace, client, workspaceId }` — staff + workspace OK
 *   - `{ ok: false, reason: 'not_staff' }` — is_staff RPC returned `false`
 *   - `{ ok: false, reason: 'workspace_not_found' }` — workspace missing or archived
 *   - `{ ok: false, reason: 'infra_error', error }` — RPC threw or returned an error
 */
export async function createStaffWorkspaceSession(
  workspaceId: string,
  staffUserId: string,
): Promise<StaffWorkspaceClientResult> {
  const client = await createServiceClient()

  // Verify staff membership via the is_staff() SQL helper (U1).
  // Parameter name matches the migration signature: is_staff(uid uuid).
  const { data: staffCheck, error: rpcErr } = await client.rpc('is_staff', {
    uid: staffUserId,
  })
  if (rpcErr) {
    // Transient DB/network failure on the RPC. Surface as infra_error so
    // the route maps to 500 (not 403) and the on-call sees the right
    // signal in error monitoring.
    return {
      ok: false,
      reason: 'infra_error',
      error: rpcErr.message ?? 'is_staff RPC failed',
    }
  }
  if (staffCheck !== true) {
    return { ok: false, reason: 'not_staff' }
  }

  // Verify workspace exists and is not archived.
  // Select the full row shape that staff routes need — lens/brand-kit FKs,
  // editorial metadata, optimistic-lock version, audit timestamps.
  const { data: workspace, error } = await client
    .from('client_workspaces')
    .select(
      'id, workspace_kind, name, slug, created_by, lens_id, brand_kit_id, agent_config, am_user_id, editorial_owner_name, interview_date, primary_beats, next_refresh_due, updated_by, version, created_at, updated_at, archived_at, onboarding_status, content_language, content_languages, website_url, is_test',
    )
    .eq('id', workspaceId)
    .eq('workspace_kind', 'standard')
    .is('archived_at', null)
    .single()

  if (error) {
    // PGRST116 ("no rows") is the expected "not found / archived" shape
    // from .single(). Map it to workspace_not_found. Other error codes
    // are infra issues — surface them.
    const code = (error as { code?: string }).code
    if (code === 'PGRST116') {
      return { ok: false, reason: 'workspace_not_found' }
    }
    return {
      ok: false,
      reason: 'infra_error',
      error: error.message ?? 'workspace lookup failed',
    }
  }
  if (!workspace) {
    return { ok: false, reason: 'workspace_not_found' }
  }

  return {
    ok: true,
    workspace: workspace as WorkspaceRow,
    client,
    workspaceId,
  }
}

/**
 * Backwards-compatible wrapper that returns `null` for every failure mode
 * (legacy callers + existing tests still work). New callers should prefer
 * `createStaffWorkspaceSession` so they can distinguish infra failures
 * from permission denials (B4 / rel-005).
 *
 * Returns null if the workspace is missing/archived OR the caller is not staff
 * OR the RPC/DB lookup transiently failed.
 */
export async function createStaffWorkspaceClient(
  workspaceId: string,
  staffUserId: string,
): Promise<StaffWorkspaceSession | null> {
  const result = await createStaffWorkspaceSession(workspaceId, staffUserId)
  if (!result.ok) {
    // Log infra errors so they show up in monitoring even when the route
    // collapses them to 403. New routes that care about the distinction
    // should call createStaffWorkspaceSession directly.
    if (result.reason === 'infra_error') {
      console.error(
        '[staff-workspace-client] infra error fell through legacy null return — caller will surface as 403',
        { workspaceId, error: result.error },
      )
    }
    return null
  }
  const { workspace, client, workspaceId: id } = result
  return { workspace, client, workspaceId: id }
}

/**
 * Map a `StaffWorkspaceClientResult` failure case to a NextResponse with
 * the appropriate HTTP status (B4 / rel-005).
 *
 *   - `not_staff` / `workspace_not_found` → 403 with the legacy generic
 *     message. We intentionally collapse both to the same response body so
 *     a probing attacker can't enumerate workspace IDs.
 *   - `infra_error` → 500 with logging. The error detail is included in
 *     the response so the front-end can render a "try again" with the
 *     specifics, but the canonical signal is server-side log lines.
 *
 * Callers use this when they've branched on `!result.ok`:
 * ```ts
 * const session = await createStaffWorkspaceSession(workspaceId, user.id)
 * if (!session.ok) return staffSessionErrorResponse(session)
 * // session is narrowed to ok=true here
 * ```
 */
export function staffSessionErrorResponse(
  result: Exclude<StaffWorkspaceClientResult, { ok: true }>,
): NextResponse {
  if (result.reason === 'infra_error') {
    // Log so on-call sees the right signal even though the response body
    // also carries the detail. Keep the route's catch path clear of this.
    console.error('[staff-workspace-client] infra error surfacing as 500', {
      error: result.error,
    })
    return NextResponse.json(
      { error: 'staff_check_failed', detail: result.error },
      { status: 500 },
    )
  }
  // not_staff + workspace_not_found collapse to the same 403 message so
  // workspace IDs aren't enumerable via response-body diffing.
  return NextResponse.json(
    { error: 'Workspace not found or staff access denied' },
    { status: 403 },
  )
}
