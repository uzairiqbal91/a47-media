import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { approveCurrentVersion } from '@/lib/clients/editorial-guideline-approve'
import { EDITORIAL_GUIDELINE_SECTION_SPEC } from '@/lib/clients/editorial-guideline-schema'
import {
  requireNumber,
  requireUuid,
  invalidBodyResponse,
} from '@/lib/api/validate-body'

/**
 * Approving the guideline NO LONGER unlocks the workspace (U9a · R3, R15, KD10).
 *
 * The `markWorkspaceOnboarded` helper that used to live here, and its two call sites, are deleted.
 * The unlock now fires from `markMasterDefinitive` when a Master Lens reaches Definitive, which both
 * promotion routes pass through (KTD14).
 *
 * EVERYTHING ELSE ABOUT THIS ROUTE IS UNCHANGED, deliberately. KD10 keeps approval because it is the
 * sole writer of the snapshot the agent's brand document reads and the sole gate on the anti-slop
 * per-masthead declaration — removing it would switch both off silently. R21 requires both consumers
 * to behave exactly as they do today for a workspace whose guideline is approved, and to be inert
 * (as a defined steady state, not a transient) for one that never approves.
 */

/**
 * POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/approve
 *
 * Flips `is_approved=true` on the current draft via CAS UPDATE, snapshots
 * approver name + ISO timestamp + rendered markdown + `version_at_approval`,
 * and writes an audit row. Idempotent: already-approved → 200 with the same
 * row shape (not 409).
 *
 * Body: `{ expected_version: number, version_id: string }`
 *
 * 200 → updated version row (also returned on `already_approved` and on the
 *       U16 repair arm `generation_view_backfilled` — body includes
 *       `status: 'ok' | 'already_approved' | 'generation_view_backfilled'`
 *       so the AM UI can distinguish without parsing the payload. HTTP
 *       status remains the primary discriminator per B3 / api-008.)
 * 400 → bad body, or `{ error: 'not_current' }` (version exists in this
 *       guideline but is not the current draft — NOT a probe leak)
 * 401 → unauthenticated
 * 403 → not staff, workspace missing / archived, OR version_id doesn't
 *       belong to this guideline / workspace (B3 / api-005 — same envelope
 *       for "doesn't exist" + "exists elsewhere" prevents probing)
 * 404 → editorial-guideline-saver reported version disappeared mid-flight
 *       (caller already proved workspace ownership)
 * 409 → `{ error: 'stale', current_version, current_version_id }` — CAS lost.
 *       `current_version_id` included (C-011) so the client can navigate
 *       when a rollback raced.
 */

type Params = {
  params: Promise<{ workspaceId: string; guidelineId: string }>
}

export async function POST(request: NextRequest, { params }: Params) {
  const { workspaceId, guidelineId } = await params

  // ─── Auth ───
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // ─── Staff cross-access ───
  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) {
    return staffSessionErrorResponse(session)
  }

  // ─── Verify guideline belongs to workspace ───
  const { data: parent } = await session.client
    .from('editorial_guidelines')
    .select('client_workspace_id')
    .eq('id', guidelineId)
    .maybeSingle()
  const parentRow = parent as { client_workspace_id?: string } | null
  if (!parentRow || parentRow.client_workspace_id !== workspaceId) {
    return NextResponse.json(
      { error: 'Workspace not found or staff access denied' },
      { status: 403 },
    )
  }

  // ─── Body validation (B3 / api-007 — uniform helpers) ───
  const rawBody = (await request.json().catch(() => ({}))) as Record<
    string,
    unknown
  >
  const expectedVersionResult = requireNumber(rawBody, 'expected_version')
  const versionIdResult = requireUuid(rawBody, 'version_id')

  const missing: string[] = []
  const wrongType: string[] = []
  if (!expectedVersionResult.ok) {
    ;(rawBody.expected_version === undefined ? missing : wrongType).push(
      'expected_version',
    )
  }
  if (!versionIdResult.ok) {
    ;(rawBody.version_id === undefined ? missing : wrongType).push('version_id')
  }
  if (missing.length > 0 || wrongType.length > 0) {
    return invalidBodyResponse({ missing, wrong_type: wrongType })
  }
  if (!expectedVersionResult.ok || !versionIdResult.ok) {
    return invalidBodyResponse({}) // unreachable; type narrow
  }

  // ─── Verify version belongs to guideline ───
  // B3 / api-005: both "doesn't exist" and "belongs to a different guideline"
  // return the same 403 envelope. Reserve 404 for path-discoverable resources
  // where the caller already proved workspace ownership (e.g. version
  // disappeared mid-operation). Returning 404 here would let a caller probe
  // arbitrary UUIDs to distinguish "exists somewhere" from "doesn't exist".
  const { data: targetVersion } = await session.client
    .from('editorial_guideline_versions')
    .select('id, editorial_guideline_id')
    .eq('id', versionIdResult.value)
    .maybeSingle()

  const target = targetVersion as
    | { id: string; editorial_guideline_id: string }
    | null
  if (!target || target.editorial_guideline_id !== guidelineId) {
    return NextResponse.json(
      { error: 'Workspace not found or staff access denied' },
      { status: 403 },
    )
  }

  // ─── Resolve approver display name (best-effort) ───
  let approverDisplayName = 'Unknown'
  const { data: publisher } = await session.client
    .from('publishers')
    .select('name, display_name')
    .eq('id', user.id)
    .maybeSingle()
  if (publisher) {
    const row = publisher as {
      name: string | null
      display_name: string | null
    }
    approverDisplayName = row.display_name || row.name || 'Unknown'
  }

  const result = await approveCurrentVersion(session.client, {
    versionId: versionIdResult.value,
    approverUserId: user.id,
    approverDisplayName,
    expectedVersion: expectedVersionResult.value,
    sections: EDITORIAL_GUIDELINE_SECTION_SPEC,
  })

  if (result.status === 'not_found') {
    return NextResponse.json(
      { error: 'Editorial guideline version not found' },
      { status: 404 },
    )
  }
  if (result.status === 'not_current') {
    return NextResponse.json(
      { error: 'not_current' },
      { status: 400 },
    )
  }
  if (result.status === 'stale') {
    // C-011: include current_version_id so the client can navigate to the
    // new current row when a rollback raced. The version_number on its own
    // is misleading if the now-current row is a DIFFERENT row entirely.
    return NextResponse.json(
      {
        error: 'stale',
        current_version: result.currentVersion,
        current_version_id: result.currentVersionId,
      },
      { status: 409 },
    )
  }
  if (result.status === 'already_approved' || result.status === 'generation_view_backfilled') {
    // Idempotent — re-read the row so the client can render the same shape
    // as the ok path. `generation_view_backfilled` (U16 repair arm) is the
    // already-approved case where re-approving a pre-U16 row materialized its
    // missing or stale generation view: same row shape, distinct status token
    // so the dialog can toast honestly instead of closing silently.
    const { data: row } = await session.client
      .from('editorial_guideline_versions')
      .select('*')
      .eq('id', versionIdResult.value)
      .maybeSingle()
    const v = row as
      | {
          id: string
          version: number
          version_number: number
          approved_at: string | null
          approved_by_name: string | null
          version_at_approval: number | null
          rendered_markdown: string | null
          json_payload: unknown
        }
      | null
    if (!v) {
      return NextResponse.json(
        { error: 'Editorial guideline version not found' },
        { status: 404 },
      )
    }
    // U9a: no workspace flip here. Approval no longer unlocks (R3, R15).
    return NextResponse.json({
      status: result.status,
      version_id: v.id,
      version: v.version,
      version_number: v.version_number,
      approved_at: v.approved_at,
      approved_by_name: v.approved_by_name,
      version_at_approval: v.version_at_approval,
      rendered_markdown: v.rendered_markdown,
      json_payload: v.json_payload,
    })
  }

  const ok = result.version as {
    id: string
    version: number
    version_number: number
    approved_at: string | null
    approved_by_name: string | null
    version_at_approval: number | null
    rendered_markdown: string | null
    json_payload: unknown
  }

  // U9a: no workspace flip here. A workspace goes live when its Master Lens reaches Definitive
  // (R15); approving the guideline switches on the agent's brand document and the per-masthead
  // anti-slop declaration, and nothing else (R21, R29).

  return NextResponse.json({
    status: 'ok',
    version_id: ok.id,
    version: ok.version,
    version_number: ok.version_number,
    approved_at: ok.approved_at,
    approved_by_name: ok.approved_by_name,
    version_at_approval: ok.version_at_approval,
    rendered_markdown: ok.rendered_markdown,
    json_payload: ok.json_payload,
  })
}
