import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { extractFromTranscript } from '@/lib/clients/editorial-guideline-transcript-extractor'
import { saveGuidelineInPlace } from '@/lib/clients/editorial-guideline-saver'
import { EDITORIAL_GUIDELINE_SECTION_SPEC } from '@/lib/clients/editorial-guideline-schema'
import { rulesSpecForPayload } from '@/lib/clients/product-brand-rules'
import type {
  EditorialGuidelinePayload,
  OperationalQuestionSet,
} from '@/lib/clients/editorial-guideline-types'
import {
  requireNumber,
  requireString,
  invalidBodyResponse,
} from '@/lib/api/validate-body'
import { hashLockKey, withAdvisoryLock } from '@/lib/api/advisory-lock'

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
 * 200 → `{ overrides: FieldOverride[], version: newVersion }` on the happy
 *       path (extraction + timestamp patch both succeeded). When the
 *       extraction succeeds but the timestamp patch loses CAS (because the
 *       AM made a concurrent edit during the 280s LLM run), the route
 *       still returns 200 with `{ overrides, timestamp_save_stale: true,
 *       current_version }` instead of a 409 (B4 / rel-002). Discarding
 *       280s of extractor output because the best-effort timestamp save
 *       lost CAS was a regression we'd rather pay the merge dialog
 *       correctness cost for — the timestamp is informational metadata,
 *       not part of the extractor contract.
 * 400 → bad body, `{ error: 'transcript_too_long', max: 200000 }`, or
 *       `{ error: 'no_current_version' }`
 * 401 → unauthenticated
 * 403 → not staff, or workspace missing / archived, or guideline does not
 *       belong to this workspace
 * 409 → `{ error: 'generate_in_progress' }` — another extract for this
 *       workspace is already in flight (B4 / rel-003 advisory lock).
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

  // ─── In-flight lock (B4 / rel-003): serialise concurrent extracts per
  //      workspace. The lock release is in finally — so even a thrown
  //      LLM error won't leak the lock.
  const lockKey = hashLockKey(
    `${workspaceId}:editorial_guideline:extract`,
  )
  const locked = await withAdvisoryLock(session.client, lockKey, async () => {
    // ─── Run the orchestrator ───
    const result = await extractFromTranscript(session.client, {
      currentPayload: versionRow.json_payload,
      questionSet,
      transcript: transcriptResult.value,
      // ENG-2209: a product brand's rules are extracted against the product fields.
      sections: rulesSpecForPayload(versionRow.json_payload, EDITORIAL_GUIDELINE_SECTION_SPEC),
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
    //
    // B4 / rel-002: the extractor result is the load-bearing payload — 280s
    // of LLM time. The `last_extraction_at` timestamp is best-effort
    // metadata. Previously, a 409 on the timestamp save discarded the
    // overrides entirely. Now we decouple: on extraction success we ALWAYS
    // return the overrides, even when the timestamp patch loses CAS. The
    // merge dialog applies overrides via its own `/save` call with its own
    // `expected_version`, so the AM's apply still benefits from CAS
    // protection where it matters.
    //
    // B5 / sec-10: editSource is `'system'` (not `'am_inline'`) — this is a
    // system-triggered metadata write, not an AM action. `'system'` skips
    // §13 guard + marker transition; the patch only touches the top-level
    // `last_extraction_at`, so no section markers should move anyway.
    const stamped = await saveGuidelineInPlace(session.client, {
      versionId: versionRow.id,
      jsonPayloadPatch: { last_extraction_at: new Date().toISOString() },
      expectedVersion: expectedVersionResult.value,
      editSource: 'system',
      // A top-level timestamp write. Nobody is vouching for a company fact here, and this patch
      // touches no section field, so `null` is the honest answer rather than a stand-in.
      actor: null,
    })

    if (stamped.status === 'ok') {
      return NextResponse.json({
        overrides: result.overrides,
        version: stamped.newVersion,
      })
    }

    // rel-002: timestamp patch failed but overrides are still usable.
    // Surface a 200 with the overrides + a flag so the client knows to
    // re-fetch its expected_version before applying via /save.
    if (stamped.status === 'stale') {
      console.warn(
        '[extract-from-transcript] last_extraction_at patch lost CAS; returning overrides + timestamp_save_stale flag',
        {
          versionId: versionRow.id,
          expectedVersion: expectedVersionResult.value,
          currentVersion: stamped.currentVersion,
        },
      )
      return NextResponse.json({
        overrides: result.overrides,
        timestamp_save_stale: true,
        current_version: stamped.currentVersion,
      })
    }

    if (stamped.status === 'not_current') {
      // C-002: the row was demoted by a concurrent rollback. The overrides
      // are still valid against the new current version (the spec contract
      // is identical), but the client needs the new version id to apply.
      console.warn(
        '[extract-from-transcript] current row demoted during extraction; returning overrides + not_current flag',
        {
          versionId: versionRow.id,
          currentVersionId: stamped.currentVersionId,
        },
      )
      return NextResponse.json({
        overrides: result.overrides,
        timestamp_save_stale: true,
        not_current: true,
        current_version_id: stamped.currentVersionId,
        current_version: stamped.currentVersion,
      })
    }

    if (stamped.status === 'not_found') {
      // The row vanished mid-flight (extreme — would imply a concurrent
      // hard-delete which the codebase doesn't do). Surface 404 for
      // observability; the AM gets the overrides on the next try if the
      // draft is recreated.
      return NextResponse.json(
        { error: 'Editorial guideline version not found' },
        { status: 404 },
      )
    }

    if (stamped.status === 'needs_tech_immutable') {
      // Unreachable — last_extraction_at is a top-level field, not §13.
      // Keep typed-exhaustive for forward compat.
      return NextResponse.json(
        { error: 'needs_tech_immutable', field_key: stamped.fieldKey },
        { status: 400 },
      )
    }

    // Exhaustive fallthrough — should be unreachable. Surface overrides
    // with timestamp_save_stale=true so the AM still gets value.
    return NextResponse.json({
      overrides: result.overrides,
      timestamp_save_stale: true,
    })
  })

  if (!locked.acquired) {
    return NextResponse.json(
      { error: 'generate_in_progress' },
      { status: 409 },
    )
  }
  return locked.result
}
