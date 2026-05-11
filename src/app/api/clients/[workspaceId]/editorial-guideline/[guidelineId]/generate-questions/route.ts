import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceClient } from '@/lib/workspace/staff-workspace-client'
import { generateOperationalQuestions } from '@/lib/clients/editorial-guideline-question-generator'
import { saveGuidelineInPlace } from '@/lib/clients/editorial-guideline-saver'
import { getMasterLensMarkdown } from '@/lib/clients/lens-persistence'
import type { EditorialGuidelinePayload } from '@/lib/clients/editorial-guideline-types'
import { requireNumber, invalidBodyResponse } from '@/lib/api/validate-body'

/**
 * POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/generate-questions
 *
 * Runs the Operational Question Generator against the current draft, then
 * patches the resulting question set into `json_payload.question_set` via
 * the CAS save path. Regenerating does NOT create a new version row — it
 * bumps `version` (CAS token) only, not `version_number` (monotonic counter).
 * Multi-session re-entry (F2) is therefore idempotent on the latest draft.
 *
 * Body: `{ expected_version: number }`
 *
 * 200 → `{ question_set, version: newVersion }`
 * 400 → bad body, or no current draft, or guideline does not belong
 * 401 → unauthenticated
 * 403 → not staff, or workspace missing / archived
 * 409 → `{ error: 'stale', current_version }` — CAS lost on the save path
 * 500 → AI failure or parse failure
 */

export const maxDuration = 180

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
  const session = await createStaffWorkspaceClient(workspaceId, user.id)
  if (!session) {
    return NextResponse.json(
      { error: 'Workspace not found or staff access denied' },
      { status: 403 },
    )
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
  if (!expectedVersionResult.ok) {
    return invalidBodyResponse({
      [rawBody.expected_version === undefined ? 'missing' : 'wrong_type']: [
        'expected_version',
      ],
    })
  }

  // ─── Load current draft + Master Lens markdown ───
  const { data: currentVersion } = await session.client
    .from('editorial_guideline_versions')
    .select('id, version, json_payload')
    .eq('editorial_guideline_id', guidelineId)
    .eq('is_current', true)
    .maybeSingle()

  const versionRow = currentVersion as
    | { id: string; version: number; json_payload: EditorialGuidelinePayload }
    | null
  if (!versionRow) {
    return NextResponse.json({ error: 'no_current_version' }, { status: 400 })
  }

  const workspace = session.workspace as { lens_id: string | null }
  if (!workspace.lens_id) {
    return NextResponse.json(
      { error: 'no_definitive_master_lens' },
      { status: 400 },
    )
  }

  const { data: masterVersion } = await session.client
    .from('lens_versions')
    .select('json_payload, lens_type')
    .eq('lens_id', workspace.lens_id)
    .eq('lens_type', 'master')
    .eq('is_current', true)
    .eq('is_definitive', true)
    .maybeSingle()

  const masterLensMarkdown =
    getMasterLensMarkdown(
      (masterVersion as { lens_type?: string | null; json_payload?: unknown } | null) ??
        {},
    ) ?? ''

  // ─── Run the orchestrator ───
  const result = await generateOperationalQuestions(session.client, {
    currentPayload: versionRow.json_payload,
    masterLensMarkdown,
  })

  if (result.status === 'ai_error') {
    return NextResponse.json(
      { error: 'ai_error', detail: result.message },
      { status: 500 },
    )
  }
  if (result.status === 'parse_error') {
    return NextResponse.json(
      { error: 'parse_error', detail: result.message },
      { status: 500 },
    )
  }

  // ─── Patch question_set in-place via the CAS save path ───
  const saved = await saveGuidelineInPlace(session.client, {
    versionId: versionRow.id,
    jsonPayloadPatch: { question_set: result.questionSet },
    expectedVersion: expectedVersionResult.value,
    editSource: 'am_inline',
  })

  if (saved.status === 'not_found') {
    return NextResponse.json(
      { error: 'Editorial guideline version not found' },
      { status: 404 },
    )
  }
  if (saved.status === 'stale') {
    return NextResponse.json(
      { error: 'stale', current_version: saved.currentVersion },
      { status: 409 },
    )
  }
  if (saved.status === 'not_current') {
    // C-002: the row was demoted by a concurrent rollback. 409 + new row id
    // so the client can navigate.
    return NextResponse.json(
      {
        error: 'not_current',
        current_version_id: saved.currentVersionId,
        current_version: saved.currentVersion,
      },
      { status: 409 },
    )
  }
  if (saved.status === 'needs_tech_immutable') {
    // Unreachable for question_set (top-level field, no §13 mapping) but
    // typed-exhaustive: surface the same shape so we don't silently swallow.
    return NextResponse.json(
      { error: 'needs_tech_immutable', field_key: saved.fieldKey },
      { status: 400 },
    )
  }

  return NextResponse.json({
    question_set: result.questionSet,
    version: saved.newVersion,
  })
}
