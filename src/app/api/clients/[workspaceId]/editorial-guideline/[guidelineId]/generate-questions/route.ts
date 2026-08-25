import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { generateOperationalQuestions } from '@/lib/clients/editorial-guideline-question-generator'
import { saveGuidelineInPlace } from '@/lib/clients/editorial-guideline-saver'
import { getMasterLensMarkdown } from '@/lib/clients/lens-persistence'
import { findWorkspaceMasterLensId, resolveApprovedLensVersion } from '@/lib/lens/approved-lens'
import type { EditorialGuidelinePayload } from '@/lib/clients/editorial-guideline-types'
import { requireNumber, invalidBodyResponse } from '@/lib/api/validate-body'
import { hashLockKey, withAdvisoryLock } from '@/lib/api/advisory-lock'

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
 *       OR `{ error: 'generate_in_progress' }` — another generate-questions
 *       call is already running for this workspace (B4 / rel-003).
 * 422 → `{ error: 'document_too_long', limit, actual }` — the Master Lens
 *       document is over its derived budget (permanent for this document:
 *       shorten it or raise the budget; retrying changes nothing, so no 5xx
 *       retry semantics and no `last_question_set_attempt` trace — this is
 *       a precondition refusal, not an AI attempt)
 * 500 → AI failure or parse failure, or `{ error: 'lens_read_failed' }` when
 *       the approved-lens read itself failed (retryable — distinct from the
 *       ordinary "no approved master lens", which runs with an empty lens
 *       input as before). On AI/parse error, the route makes a
 *       best-effort patch to write `last_question_set_attempt` on the
 *       current draft so the AM has a trace (B4 / rel-007). The failure
 *       still returns 500 — the question_set itself is unchanged.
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

  // The master lens by its ROW — `lenses` by (client_workspace_id, lens_type='master'), non-
  // archived — NOT via `workspace.lens_id`, the denormalised pointer the onboarding page's own
  // writer-constraints card refuses to trust. One lookup rule across all three workspace surfaces.
  const masterLensRef = await findWorkspaceMasterLensId(session.client, workspaceId)
  if (!masterLensRef.ok) {
    return NextResponse.json({ error: 'lens_read_failed' }, { status: 500 })
  }
  if (!masterLensRef.lensId) {
    return NextResponse.json(
      { error: 'no_definitive_master_lens' },
      { status: 400 },
    )
  }

  // The approved master version, independent of currency (R38 · ENG-256) — see the generate
  // route for why `is_current AND is_definitive` is a dead conjunction after a re-generate: it
  // silently fed the Question Generator an EMPTY lens for every live workspace in that window.
  // This route tolerates a workspace with no approved master lens (the generator runs with an
  // empty lens input, exactly as before); what it must not do is treat a FAILED read the same way.
  const resolution = await resolveApprovedLensVersion(session.client, masterLensRef.lensId)
  if (resolution.outcome === 'error') {
    return NextResponse.json({ error: 'lens_read_failed' }, { status: 500 })
  }
  const masterLensMarkdown =
    resolution.outcome === 'definitive'
      ? getMasterLensMarkdown(resolution.version) ?? ''
      : ''

  // ─── In-flight lock (B4 / rel-003) wraps both the LLM call AND the
  //      failure-metadata persist so a double-click can't have one branch
  //      stamping `last_question_set_attempt: ai_error` over the other's
  //      successful `ok` status.
  const lockKey = hashLockKey(
    `${workspaceId}:editorial_guideline_questions:generate`,
  )
  const locked = await withAdvisoryLock(session.client, lockKey, async () => {
    // ─── Run the orchestrator ───
    const result = await generateOperationalQuestions(session.client, {
      currentPayload: versionRow.json_payload,
      masterLensMarkdown,
    })

    if (result.status === 'document_too_long') {
      // U13 round 2: the typed budget refusal — permanent for this document, so 4xx. No
      // `last_question_set_attempt` trace: nothing was attempted, the precondition failed.
      return NextResponse.json(
        {
          error: 'document_too_long',
          detail:
            `The Master Lens document is ${result.actualChars} characters — over its ` +
            `${result.maxChars}-character budget. Shorten the lens document (or raise the ` +
            `derived budget in src/lib/lens/lens-assembly.ts), then retry.`,
          limit: result.maxChars,
          actual: result.actualChars,
        },
        { status: 422 },
      )
    }
    if (result.status === 'ai_error' || result.status === 'parse_error') {
      // B4 / rel-007: persist the failure metadata so the AM has a trace
      // when they reload. Best-effort — if the metadata-only save also
      // fails (e.g. concurrent rollback bumped CAS), we still surface the
      // original AI error. The patch only touches `last_question_set_attempt`,
      // so a CAS race against a real edit is benign — at worst the AM
      // doesn't see the failure trace on the next reload.
      const attemptPatch = {
        last_question_set_attempt: {
          at: new Date().toISOString(),
          status: result.status,
          error: result.message.slice(0, 500),
        },
      }
      const traceSaved = await saveGuidelineInPlace(session.client, {
        versionId: versionRow.id,
        jsonPayloadPatch: attemptPatch,
        expectedVersion: expectedVersionResult.value,
        editSource: 'am_inline',
        // Top-level trace key only; carried anyway so the parameter is never a guess at a call site.
        actor: null,
      })
      if (traceSaved.status !== 'ok') {
        // Log so ops can see if the trace-save loses CAS frequently;
        // don't fail the route — the AI error is the actual story.
        console.warn(
          '[generate-questions] failed to persist last_question_set_attempt trace',
          { versionId: versionRow.id, traceStatus: traceSaved.status },
        )
      }
      return NextResponse.json(
        { error: result.status, detail: result.message },
        { status: 500 },
      )
    }

    // ─── Patch question_set in-place via the CAS save path ───
    // Clear the failure trace on success — `last_question_set_attempt: ok`
    // overwrites any stale `ai_error` from a previous failed attempt.
    const saved = await saveGuidelineInPlace(session.client, {
      versionId: versionRow.id,
      jsonPayloadPatch: {
        question_set: result.questionSet,
        last_question_set_attempt: {
          at: new Date().toISOString(),
          status: 'ok',
        },
      },
      expectedVersion: expectedVersionResult.value,
      editSource: 'am_inline',
      // Top-level `question_set` only — no section field, so no confirmation can be stamped.
      actor: null,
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
    if (saved.status === 'invalid') {
      // Same reason: never swallow a rejected payload. This route patches `question_set` only, so
      // reaching here means the validator found something it must not persist.
      return NextResponse.json({ error: 'invalid_payload', detail: saved.reason }, { status: 400 })
    }
    // ENG-404 U9 (KTD7) — the payload would not render, so the saver wrote NOTHING. Reported rather
    // than swallowed: the generated question set was not persisted, and telling the caller it was
    // would be the silent-drop this route's siblings already refuse.
    if (saved.status === 'render_failed') {
      return NextResponse.json(
        {
          error: 'render_failed',
          field_key: saved.fieldKey,
          detail: `The generated questions could not be saved — the guideline failed to render (${saved.reason}). Nothing was saved.`,
        },
        { status: 422 },
      )
    }

    return NextResponse.json({
      question_set: result.questionSet,
      version: saved.newVersion,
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
