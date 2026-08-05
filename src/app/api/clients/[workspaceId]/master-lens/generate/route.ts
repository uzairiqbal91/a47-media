import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { generateMasterLensForClient } from '@/lib/clients/master-lens-generator'
import {
  markMasterDefinitive,
  WORKSPACE_UNLOCK_FAILURE_KIND,
  type DefinitiveResult,
} from '@/lib/clients/master-lens-definitive'
import { workspaceHasCurrentDefinitiveMasterVersion } from '@/lib/clients/definitive-master-lens'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { hashLockKey, withAdvisoryLock } from '@/lib/api/advisory-lock'

/**
 * POST /api/clients/[workspaceId]/master-lens/generate
 *
 * Synthesises the final Master House Lens from the workspace's current
 * Sample Lens + Q&A Lens, persists it as a new `lens_versions` row with
 * `lens_type = 'master'`, and supersedes any in-flight non-Definitive draft.
 *
 * The Master Lens is the writer agent's voice anchor for autonomous
 * publishing — the AM reviews + marks it Definitive via the
 * `/definitive` route before the writer is unblocked.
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

    // Set by the auto-promotion below when it runs. `undefined` means it did not run — a distinct
    // fact from "it ran and did not unlock", which the banner needs to tell apart.
    let promotion: DefinitiveResult | undefined

    // ─── Auto-promote the freshly-generated Master Lens (KD11) ───
    //
    // The operator never touches the Definitive gate by hand during onboarding: generating the lens
    // promotes it, and under U9a promotion is what takes the workspace live (R15).
    //
    // THE CONDITION MUST NOT READ A COLUMN PROMOTION WRITES. This used to be
    // `session.workspace.onboarding_status === 'onboarding'`, which was correct only while approval
    // owned that column. Once promotion writes it, the trigger becomes its own output: the first
    // promotion flips the workspace, every later re-generate skips promotion, and because the save
    // path clears `is_current` on the previously-promoted row the client is left holding a version
    // that is Definitive but NOT current — which the editorial-guideline generate route refuses.
    // Under KD13 the guideline is optional, so nothing would ever unstick it. The workspace would be
    // live, its lens unpromoted, and no error anywhere.
    //
    // So the question asked is the one actually being answered: is there already a promoted, live
    // master version for this workspace? Re-generate therefore re-promotes, which is also what the
    // refresh-recovery and Re-generate paths in `MasterLensStep` have always assumed.
    const promotable = await workspaceHasCurrentDefinitiveMasterVersion(session.client, workspaceId)
    if (!promotable.ok) {
      // A failed read is not "there is nothing promoted" (KTD8). Skip the auto-promotion rather than
      // guessing, and say so — the manual /definitive route remains available.
      console.error('[master-lens/generate] promotable check failed; skipping auto-promote', {
        workspaceId,
        error: promotable.error,
      })
    }
    if (promotable.ok && !promotable.present) {
      try {
        if (!workspace.am_user_id) {
          // The Definitive RPC hard-requires an AM. This error was previously unchecked, so a
          // failure here surfaced later as an unexplained `no_am` promotion.
          const { error: amErr } = await session.client
            .from('client_workspaces')
            .update({ am_user_id: user.id })
            .eq('id', workspaceId)
            .is('am_user_id', null)
          if (amErr) {
            console.error('[master-lens/generate] AM auto-assign failed', {
              workspaceId,
              error: amErr.message,
            })
          }
        }
        promotion = await markMasterDefinitive(session.client, {
          workspaceId,
          lensId: result.lensId,
          targetVersionId: result.versionId,
          changedByUserId: user.id,
        })
        if (promotion.status !== 'ok' && promotion.status !== 'already_definitive') {
          // Was a console.warn. Promotion is now what takes a client live, so a silent failure
          // leaves the workspace locked with nothing anywhere to say why.
          await reportOpsAlert(session.client, {
            kind: WORKSPACE_UNLOCK_FAILURE_KIND,
            dedupeKey: workspaceId,
            message: `Master Lens generated but auto-promotion returned "${promotion.status}" — the workspace is not live`,
            context: { workspaceId, lensId: result.lensId, status: promotion.status },
          }).catch(() => {})
        }
      } catch (err) {
        // A promotion hiccup must not lose the generated lens — but it must not be invisible either.
        await reportOpsAlert(session.client, {
          kind: WORKSPACE_UNLOCK_FAILURE_KIND,
          dedupeKey: workspaceId,
          message: `Master Lens generated but auto-promotion threw — the workspace is not live: ${(err as Error).message}`,
          context: { workspaceId, lensId: result.lensId },
        }).catch(() => {})
      }
    }

    // B3 / api-002: new row creation returns 201 (matches editorial-guideline).
    return NextResponse.json(
      {
        lens_id: result.lensId,
        version_id: result.versionId,
        version_number: result.versionNumber,
        // U9a / R32. Shipped for the one client that already parses this body
        // (`DefinitiveConfirmDialog`), and deliberately NOT the load-bearing failure signal: the
        // banner derives its state server-side, so nothing breaks if a caller ignores this.
        unlock: promotion?.unlock ?? 'not_applicable',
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
