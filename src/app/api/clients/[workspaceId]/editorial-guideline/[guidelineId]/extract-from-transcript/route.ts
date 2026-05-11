import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceClient } from '@/lib/workspace/staff-workspace-client'
import { extractFromTranscript } from '@/lib/clients/editorial-guideline-transcript-extractor'
import { saveGuidelineInPlace } from '@/lib/clients/editorial-guideline-saver'
import { EDITORIAL_GUIDELINE_SECTION_SPEC } from '@/lib/clients/editorial-guideline-schema'
import type {
  EditorialGuidelinePayload,
  OperationalQuestionSet,
} from '@/lib/clients/editorial-guideline-types'
import {
  requireNumber,
  requireString,
  invalidBodyResponse,
} from '@/lib/api/validate-body'

/**
 * POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/extract-from-transcript
 *
 * Runs the Operational Transcript Extractor over an AM-pasted transcript.
 * Returns the proposed per-field overrides WITHOUT applying them — the merge
 * dialog (U7) is responsible for letting the AM accept / edit / reject each
 * one and then calling `/save` with the accepted set + `edit_source:
 * 'extractor_apply'`.
 *
 * Side effect: patches `last_extraction_at = now()` on the current draft so
 * the AM can see when the extraction last ran.
 *
 * Body: `{ transcript: string, expected_version: number }`
 *
 * 200 → `{ overrides: FieldOverride[], version: newVersion }`
 * 400 → bad body, `{ error: 'transcript_too_long', max: 200000 }`, or
 *       `{ error: 'no_current_version' }`
 * 401 → unauthenticated
 * 403 → not staff, or workspace missing / archived, or guideline does not
 *       belong to this workspace
 * 409 → `{ error: 'stale', current_version }` on the last_extraction_at patch
 * 500 → AI failure or parse failure
 */

export const maxDuration = 300

const TRANSCRIPT_CHAR_LIMIT = 200_000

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
  const transcriptResult = requireString(rawBody, 'transcript')
  const expectedVersionResult = requireNumber(rawBody, 'expected_version')

  const missing: string[] = []
  const wrongType: string[] = []
  if (!transcriptResult.ok) {
    ;(rawBody.transcript === undefined ? missing : wrongType).push('transcript')
  }
  if (!expectedVersionResult.ok) {
    ;(rawBody.expected_version === undefined ? missing : wrongType).push(
      'expected_version',
    )
  }
  if (missing.length > 0 || wrongType.length > 0) {
    return invalidBodyResponse({ missing, wrong_type: wrongType })
  }
  if (!transcriptResult.ok || !expectedVersionResult.ok) {
    return invalidBodyResponse({}) // unreachable; type narrow
  }
  // Length cap retains its own error code (not a body-validation failure —
  // the transcript is well-typed; it's a domain constraint).
  if (transcriptResult.value.length > TRANSCRIPT_CHAR_LIMIT) {
    return NextResponse.json(
      { error: 'transcript_too_long', max: TRANSCRIPT_CHAR_LIMIT },
      { status: 400 },
    )
  }

  // ─── Load current draft ───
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

  const questionSet =
    (versionRow.json_payload?.question_set as OperationalQuestionSet | null) ??
    null

  // ─── Run the orchestrator ───
  const result = await extractFromTranscript(session.client, {
    currentPayload: versionRow.json_payload,
    questionSet,
    transcript: transcriptResult.value,
    sections: EDITORIAL_GUIDELINE_SECTION_SPEC,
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

  // ─── Side effect: stamp last_extraction_at on the current draft ───
  // The merge dialog applies the overrides separately. We only persist the
  // timestamp here so the AM can see when extraction last ran even if they
  // reject every proposal.
  const stamped = await saveGuidelineInPlace(session.client, {
    versionId: versionRow.id,
    jsonPayloadPatch: { last_extraction_at: new Date().toISOString() },
    expectedVersion: expectedVersionResult.value,
    editSource: 'am_inline',
  })

  if (stamped.status === 'not_found') {
    return NextResponse.json(
      { error: 'Editorial guideline version not found' },
      { status: 404 },
    )
  }
  if (stamped.status === 'stale') {
    return NextResponse.json(
      { error: 'stale', current_version: stamped.currentVersion },
      { status: 409 },
    )
  }
  if (stamped.status === 'not_current') {
    // C-002: the row was demoted by a concurrent rollback. Surface 409 with
    // the new current row id so the client can navigate.
    return NextResponse.json(
      {
        error: 'not_current',
        current_version_id: stamped.currentVersionId,
        current_version: stamped.currentVersion,
      },
      { status: 409 },
    )
  }
  if (stamped.status === 'needs_tech_immutable') {
    // Unreachable — last_extraction_at is a top-level field, not §13. Keep
    // typed-exhaustive for forward compat.
    return NextResponse.json(
      { error: 'needs_tech_immutable', field_key: stamped.fieldKey },
      { status: 400 },
    )
  }

  return NextResponse.json({
    overrides: result.overrides,
    version: stamped.newVersion,
  })
}
