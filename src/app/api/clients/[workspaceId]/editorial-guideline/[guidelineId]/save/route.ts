import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import {
  saveGuidelineInPlace,
  type EditSource,
} from '@/lib/clients/editorial-guideline-saver'
import {
  requireNumber,
  requireObject,
  requireString,
  invalidBodyResponse,
} from '@/lib/api/validate-body'

/**
 * POST /api/clients/[workspaceId]/editorial-guideline/[guidelineId]/save
 *
 * In-place CAS-locked save of a partial `json_payload` patch. Used by the
 * debounced auto-save (R15) and the merge-dialog apply path (R12).
 *
 * Body:
 *   `{ json_payload_patch: object, expected_version: number, edit_source: 'am_inline' | 'extractor_apply' }`
 *
 * 200 → `{ version: number, json_payload, dropped_keys: Array<{key, reason}> }`
 *        — `dropped_keys` (U16 / R47) names every patch entry the saver
 *        discarded, tagged `unknown` | `misplaced` | `malformed` |
 *        `read_only`; `[]` means the entire patch persisted.
 * 400 envelope — three concrete shapes (B3 / api-006):
 *   1. `{ error: 'invalid_body', details: { missing, wrong_type, message? } }`
 *      — generic body-validation failure (B3 / api-007 — uniform across the
 *      Clients API surface).
 *   2. `{ error: 'no_current_version' }` — guideline exists but has no
 *      current version row.
 *   3. `{ error: 'needs_tech_immutable', field_key: <string> }` — §13 guard
 *      caught an am_inline attempt to set a NEEDS_TECH field. The
 *      `field_key` is informational for the dialog renderer.
 *   The variance is intentional: shape #3 carries actionable diagnostic info
 *   the AM UI uses to render a domain-specific toast ("That field is handled
 *   offline by the technical team."). Normalizing to a uniform `{ error,
 *   details }` envelope is a v2 if a second consumer needs the same nuance.
 * 401 → unauthenticated
 * 403 → not staff, or workspace missing / archived, or guideline does not
 *       belong to this workspace
 * 404 → version row not found for this guideline (post-ownership check —
 *       not a probe leak; caller proved guideline_id ownership above)
 * 409 → `{ error: 'stale', current_version }` — CAS lost (version moved)
 * 409 → `{ error: 'not_current', current_version_id, current_version }` —
 *       row demoted by a concurrent rollback (C-002). Distinct from 'stale'
 *       so the client can reload-and-navigate rather than show a generic
 *       merge dialog.
 *
 * No audit row written: 1Hz debounced auto-saves would generate too much noise.
 */

type Params = {
  params: Promise<{ workspaceId: string; guidelineId: string }>
}

/**
 * Edit sources accepted from API clients. `'system'` is intentionally NOT
 * in this list — it's reserved for server-internal call sites (e.g. the
 * extract-from-transcript route stamping `last_extraction_at`). A client
 * cannot forge `edit_source: 'system'` to bypass the §13 guard or marker
 * transition; the saver's `EditSource` union accepts it, but this route's
 * validation drops the request as `invalid_body`. (B5 / sec-10)
 */
const VALID_EDIT_SOURCES: ReadonlyArray<EditSource> = [
  'am_inline',
  'extractor_apply',
]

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

  const patchResult = requireObject(rawBody, 'json_payload_patch')
  const versionResult = requireNumber(rawBody, 'expected_version')
  const sourceResult = requireString(rawBody, 'edit_source')

  const wrongType: string[] = []
  const missing: string[] = []
  if (!patchResult.ok) {
    ;(rawBody.json_payload_patch === undefined ? missing : wrongType).push(
      'json_payload_patch',
    )
  }
  if (!versionResult.ok) {
    ;(rawBody.expected_version === undefined ? missing : wrongType).push(
      'expected_version',
    )
  }
  if (!sourceResult.ok) {
    ;(rawBody.edit_source === undefined ? missing : wrongType).push(
      'edit_source',
    )
  }
  if (
    sourceResult.ok &&
    !VALID_EDIT_SOURCES.includes(sourceResult.value as EditSource)
  ) {
    wrongType.push('edit_source')
  }
  if (missing.length > 0 || wrongType.length > 0) {
    return invalidBodyResponse({
      missing,
      wrong_type: wrongType,
      message:
        wrongType.includes('edit_source') && sourceResult.ok
          ? `edit_source must be one of: ${VALID_EDIT_SOURCES.join(', ')}`
          : undefined,
    })
  }

  // Re-narrow after the gates above (sourceResult/versionResult/patchResult
  // all succeeded if we reached here).
  if (!patchResult.ok || !versionResult.ok || !sourceResult.ok) {
    // Unreachable — placates the type narrower.
    return invalidBodyResponse({})
  }

  // ─── Look up the current version for this guideline ───
  const { data: currentVersion } = await session.client
    .from('editorial_guideline_versions')
    .select('id')
    .eq('editorial_guideline_id', guidelineId)
    .eq('is_current', true)
    .maybeSingle()

  const versionRow = currentVersion as { id?: string } | null
  if (!versionRow?.id) {
    return NextResponse.json({ error: 'no_current_version' }, { status: 400 })
  }

  // ─── ENG-404 U11 (R27, R30; KTD6) — who is confirming, from the VERIFIED session ───
  //
  // This is the route the company-fact Confirm and Edit buttons post through, and the confirmation
  // record is the whole point of the field: it names the person who vouched for a factual claim
  // about a real company. It therefore comes from `user.id` here, never from anything in the body —
  // the saver stamps it and ignores any stamps the request carried.
  //
  // The display name is a nicety and its read is allowed to fail; the id is the record.
  const { data: profile } = await session.client
    .from('publishers')
    .select('name, display_name')
    .eq('id', user.id)
    .maybeSingle()
  const profileRow = profile as { name?: string | null; display_name?: string | null } | null

  const result = await saveGuidelineInPlace(session.client, {
    versionId: versionRow.id,
    jsonPayloadPatch: patchResult.value,
    expectedVersion: versionResult.value,
    editSource: sourceResult.value as EditSource,
    actor: {
      userId: user.id,
      displayName: profileRow?.display_name?.trim() || profileRow?.name?.trim() || null,
    },
  })

  if (result.status === 'not_found') {
    return NextResponse.json(
      { error: 'Editorial guideline version not found' },
      { status: 404 },
    )
  }
  if (result.status === 'stale') {
    return NextResponse.json(
      { error: 'stale', current_version: result.currentVersion },
      { status: 409 },
    )
  }
  if (result.status === 'not_current') {
    // C-002: the row was demoted by a concurrent rollback. 409 + a distinct
    // `not_current` error code (separate from `stale`) so the client can
    // reload-and-navigate cleanly rather than re-fire the same merge dialog.
    return NextResponse.json(
      {
        error: 'not_current',
        current_version_id: result.currentVersionId,
        current_version: result.currentVersion,
      },
      { status: 409 },
    )
  }
  if (result.status === 'needs_tech_immutable') {
    return NextResponse.json(
      { error: 'needs_tech_immutable', field_key: result.fieldKey },
      { status: 400 },
    )
  }
  // ENG-404 U9 (KTD7) — the save was REJECTED because the payload would not render.
  //
  // 422, not 400: the patch itself is well-formed; the resulting document cannot be rendered, which
  // is a state conflict rather than a malformed request. `fieldKey` is returned so the editor can
  // pin a PERSISTENT inline banner to the field that failed — a toast would be missed in exactly
  // the way this whole unit is about.
  //
  // Nothing was written. The operator's text is still in their editor and must be retried or
  // corrected; it has NOT been silently accepted.
  if (result.status === 'render_failed') {
    return NextResponse.json(
      {
        error: 'render_failed',
        fieldKey: result.fieldKey,
        detail:
          `This change could not be saved: the guideline failed to render (${result.reason}). `
          + `Nothing was saved. Fix the value in "${result.fieldKey}" and try again.`,
      },
      { status: 422 },
    )
  }

  if (result.status === 'invalid') {
    // ENG-126: a `slop_filter` declaration naming an unknown pattern id. Rejected here rather than
    // accepted and thrown at every read — where the seam catches it and silently skips the filter.
    return NextResponse.json({ error: 'invalid_payload', detail: result.reason }, { status: 400 })
  }

  return NextResponse.json({
    version: result.newVersion,
    json_payload: result.jsonPayload,
    // U16 (ENG-258 · R47): entries the saver discarded, each tagged with a reason (unknown /
    // misplaced / malformed / read_only). Always present — `[]` means the entire patch persisted
    // — so the editor can surface a visible warning instead of the old silent-200-and-discard.
    dropped_keys: result.droppedKeys,
  })
}
