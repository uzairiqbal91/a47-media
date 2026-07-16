import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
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
 * O4/O6 hard-gate bridge: approving the guideline unlocks the workspace.
 *
 * Flips a workspace that is still `onboarding` to `onboarded` and stamps the approver
 * (server-side — never a client-supplied approver id). The `.eq('onboarding_status',
 * 'onboarding')` predicate makes this a NO-OP for a grandfathered `onboarded` client that approves
 * a guideline for the first time, so its original grandfather timestamp survives. Best-effort: a
 * failed flip must not undo the approval — a subsequent re-approve (→ `already_approved`) retries
 * it, so the lifecycle state converges.
 */
async function markWorkspaceOnboarded(
  client: SupabaseClient,
  workspaceId: string,
  approverUserId: string,
): Promise<void> {
  const { error } = await client
    .from('client_workspaces')
    .update({
      onboarding_status: 'onboarded',
      onboarded_at: new Date().toISOString(),
      onboarded_by: approverUserId,
    })
    .eq('id', workspaceId)
    .eq('onboarding_status', 'onboarding')
  if (error) {
    console.error('[approve] failed to flip onboarding_status → onboarded', {
      workspaceId,
      error: error.message,
    })
  }
}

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
 * 200 → updated version row (also returned on `already_approved` — body
 *       includes `status: 'ok' | 'already_approved'` token so the AM UI can
 *       distinguish without parsing the payload. HTTP status remains the
 *       primary discriminator per B3 / api-008.)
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
  if (result.status === 'already_approved') {
    // Idempotent — re-read the row so the client can render the same shape
    // as the ok path.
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
    // Converge the lifecycle even on the idempotent path — if the flip failed on the first
    // approval, re-approving retries it. No-op once the workspace is already onboarded.
    await markWorkspaceOnboarded(session.client, workspaceId, user.id)
    return NextResponse.json({
      status: 'already_approved',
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

  // Hard-gate unlock (DoD #3): first approval flips the workspace onboarding → onboarded and
  // stamps this staff approver. No-op for grandfathered clients (already onboarded).
  await markWorkspaceOnboarded(session.client, workspaceId, user.id)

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
