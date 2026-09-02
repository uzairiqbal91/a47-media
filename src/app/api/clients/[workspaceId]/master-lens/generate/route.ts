import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { generateMasterLensForClient } from '@/lib/clients/master-lens-generator'
import { hashLockKey, withAdvisoryLock } from '@/lib/api/advisory-lock'

/**
 * POST /api/clients/[workspaceId]/master-lens/generate
 *
 * Synthesises the final Master House Lens from the workspace's current
 * Sample Lens + Q&A Lens, persists it as a new `lens_versions` row with
 * `lens_type = 'master'`, and supersedes any in-flight non-Definitive draft.
 *
 * The Master Lens is the writer agent's voice anchor for autonomous
 * publishing. Generating it is NOT what unblocks the writer: under ENG-421
 * KTD3 the onboarding receipt promotes and takes the workspace live, and a
 * live workspace promotes on save through the lens-saved workflow.
 *
 * Auth: staff via `createStaffWorkspaceClient`. Body: none.
 *
 * 201 → `{ lens_id, version_id, version_number, json_payload, master_lens_md }`
 *        — new row created (B3 / api-002 — matches editorial-guideline generate)
 * 400 → no Sample Lens, or no Q&A Lens (run `/sample-lens/generate` +
 *        `/interview/generate-qa-lens` first)
 * 401 → not authenticated
 * 403 → not staff, or workspace missing / archived
 * 409 → `{ error: 'generate_in_progress' }` — another Master Lens generate
 *        is already running for this workspace (B4 / rel-003 advisory lock).
 * 422 → `{ error: 'validation_error', details: { missing } }` — AI output
 *        missing required structural components (permanent — do NOT retry;
 *        per B3 / api-010)
 * 500 → AI generation failed (`{ error: 'ai_error', detail }`) — transient,
 *        retry-able
 */
export const maxDuration = 300

type Params = { params: Promise<{ workspaceId: string }> }

export async function POST(_req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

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

  const workspace = session.workspace as {
    name: string
    am_user_id: string | null
    editorial_owner_name: string | null
    interview_date: string | null
    primary_beats: string[] | null
    next_refresh_due: string | null
  }

  // Resolve AM name (best-effort — null if not set).
  let amName: string | null = null
  if (workspace.am_user_id) {
    const { data: pub } = await session.client
      .from('publishers')
      .select('name, display_name')
      .eq('id', workspace.am_user_id)
      .maybeSingle()
    const row = pub as { name: string | null; display_name: string | null } | null
    if (row) amName = row.display_name ?? row.name ?? null
  }

  // Resolve sample count from the latest interview row, if any. Defaults to 0
  // when no interview exists; the prerequisite check inside the generator
  // also enforces the Q&A lens, so this is just a metadata-footer value.
  let sampleCount = 0
  const { data: interviewRow } = await session.client
    .from('client_interviews')
    .select('captured_answers')
    .eq('client_workspace_id', workspaceId)
    .is('archived_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const captured = (interviewRow as { captured_answers: Record<string, unknown> | null } | null)
    ?.captured_answers
  if (captured && typeof captured === 'object') {
    const v = (captured as Record<string, unknown>).sample_count
    if (typeof v === 'number') sampleCount = v
  }

  // ─── In-flight lock (B4 / rel-003): serialise concurrent Master Lens
  //      generates per workspace. Released on throw via withAdvisoryLock's
  //      finally.
  const lockKey = hashLockKey(`${workspaceId}:master_lens:generate`)
  const locked = await withAdvisoryLock(session.client, lockKey, async () => {
    const result = await generateMasterLensForClient(session.client, {
      workspaceId,
      workspaceName: workspace.name,
      createdByUserId: user.id,
      clientMetadata: {
        publication_name: workspace.name,
        editorial_owner_name: workspace.editorial_owner_name ?? null,
        interview_date: workspace.interview_date ?? null,
        am_name: amName,
        sample_count: sampleCount,
        primary_beats: workspace.primary_beats ?? [],
        next_refresh_due: workspace.next_refresh_due ?? null,
      },
    })

    if (result.status === 'no_sample_lens') {
      return NextResponse.json(
        { error: 'Sample Lens missing — run /sample-lens/generate first' },
        { status: 400 }
      )
    }
    if (result.status === 'no_qa_lens') {
      return NextResponse.json(
        { error: 'Q&A Lens missing — run /interview/generate-qa-lens first' },
        { status: 400 }
      )
    }
    if (result.status === 'ai_error') {
      return NextResponse.json(
        { error: 'AI generation failed', detail: result.message },
        { status: 500 }
      )
    }
    if (result.status === 'validation_error') {
      // B3 / api-010: permanent validation failures return 422 — clients
      // should NOT retry. The 5xx default implies retry-after semantics.
      return NextResponse.json(
        {
          error: 'validation_error',
          details: { missing: result.missing },
        },
        { status: 422 }
      )
    }

    // ─── ENG-421 U2 / KTD3 (R29): generation does NOT take the workspace live ───
    //
    // This handler used to auto-promote a freshly generated Master Lens whenever the workspace was
    // not live yet, and promotion is what flips `onboarding_status` and stamps `onboarded_at`. So a
    // robot finishing its work opened the workspace, before any human had read a word of it.
    //
    // Go-live is now the receipt's single act (R19): the operator reads the plain-English summary
    // of everything A47 learned, presses "Looks right — apply", and THAT stamps the record. The
    // recovery states and `WORKSPACE_UNLOCK_FAILURE_KIND` alerts around `markMasterDefinitive`
    // still exist — they moved to the receipt orchestration with the promotion itself.

    // ─── ENG-477: a GENERATED lens is not reviewed; an EDITED one is ───
    //
    // ENG-404 U12 fired a review here for every generated Master Lens, promoted or not, reasoning
    // that a contradiction is cheapest to fix early. That reasoning still holds — what changed is
    // where the check belongs.
    //
    // A freshly generated lens contains nothing a human wrote, so a review of it is the generator
    // grading its own homework in front of an operator who has not yet read the document. On screen
    // it read as an unexplained task appearing before they had done anything, and it returned on
    // every refresh because the run row persists. The coherence check for generated output belongs
    // inside generation; a REVIEW is what a human asks for after they have edited.
    //
    // The ONE remaining trigger is the operator asking, through
    // `POST /api/clients/[workspaceId]/lens-review`, behind the Review control on the lens itself.
    // Not the save route, which enqueues promotion and guideline regeneration and no review.

    // B3 / api-002: new row creation returns 201 (matches editorial-guideline).
    return NextResponse.json(
      {
        lens_id: result.lensId,
        version_id: result.versionId,
        version_number: result.versionNumber,
        // ENG-421 KTD3: this route never promotes, so it never unlocks. The key is kept, and
        // pinned to the one value it can now truthfully carry, because dropping it would read to a
        // caller as "the field is missing" rather than "generation does not do this any more".
        unlock: 'not_applicable' as const,
        json_payload: result.jsonPayload,
        master_lens_md: result.masterLensMd,
      },
      { status: 201 }
    )
  })

  if (!locked.acquired) {
    return NextResponse.json(
      { error: 'generate_in_progress' },
      { status: 409 }
    )
  }
  return locked.result
}
