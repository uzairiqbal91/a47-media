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
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { hashLockKey, withAdvisoryLock } from '@/lib/api/advisory-lock'
import { enqueueLensReview } from '@/lib/clients/enqueue-lens-review'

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
    // Read here, at the top of the handler, so the auto-promotion gate below sees the workspace's
    // live-ness as it was BEFORE this request generated or promoted anything.
    onboarding_status: string | null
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
    // …and a third fact: it ran and THREW, so `promotion` is undefined for a reason that is the
    // opposite of benign. Tracked separately so the response can tell those two apart.
    let promotionThrew = false

    // ─── Auto-promote the freshly-generated Master Lens (KD11) ───
    //
    // The operator never touches the Definitive gate by hand during onboarding: generating the lens
    // promotes it, and under U9a promotion is what takes the workspace live (R15).
    //
    // AUTO-PROMOTION IS FOR WORKSPACES THAT ARE NOT LIVE YET, AND ONLY THOSE. Promotion moves the
    // writer agent's autonomous-publishing anchor, so for a client that is already live it is a
    // decision an operator makes explicitly, via the /definitive route and its confirm dialog. This
    // is `notLiveYet`, captured from the session row read at the TOP of this handler — before
    // anything in this request mutates it.
    //
    // An earlier revision asked `workspaceHasCurrentDefinitiveMasterVersion` instead, to avoid
    // reading a column that promotion writes. That predicate cannot answer this question here: by
    // the time it runs, `generateMasterLensForClient` has already cleared `is_current` on every
    // prior version and inserted the new one with `is_definitive: false`
    // (`src/lib/clients/lens-persistence.ts:137,173`), so `is_definitive AND is_current` matches
    // nothing for ANY workspace. The gate was unsatisfiable, which made every re-generate — for a
    // live client too — silently re-promote.
    //
    // The self-reference the earlier revision feared is real but harmless: a live workspace whose
    // lens is re-generated does hold a version that is Definitive but not current. This comment
    // used to add "and the editorial-guideline generate route does refuse that state" — that is no
    // longer true. R38 · ENG-256 moved that route onto `resolveApprovedLensVersion`, which is
    // deliberately currency-independent precisely because `is_current AND is_definitive` matched
    // ZERO rows in exactly this window. So the state is not refused anywhere, and the wedge is
    // doubly non-existent rather than merely survivable. The original reason still stands on its
    // own: `MasterLensStep` renders the "Mark as Definitive" submit block for any displayed version
    // that is not Definitive — recovery is one explicit click, which is exactly the review step a
    // live client's voice anchor should require.
    const notLiveYet = !isWorkspaceUnlocked(workspace.onboarding_status)
    if (notLiveYet) {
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
        // A promotion hiccup must not lose the generated lens — but it must not be invisible either,
        // and it must not read as a benign skip on the way out. `promotion` is still undefined here,
        // so without this the 201 below would report `not_applicable` — the same value it uses for
        // "already live" — for a workspace that is locked and alerting.
        promotionThrew = true
        await reportOpsAlert(session.client, {
          kind: WORKSPACE_UNLOCK_FAILURE_KIND,
          dedupeKey: workspaceId,
          message: `Master Lens generated but auto-promotion threw — the workspace is not live: ${(err as Error).message}`,
          context: { workspaceId, lensId: result.lensId },
        }).catch(() => {})
      }
    }

    // ─── ENG-404 U12 (R20, R24; KD12): review the Lens we just generated ───
    //
    // Fires for EVERY generated Master Lens, promoted or not — the review reads the version by id,
    // and a draft that is about to be promoted is exactly when a contradiction is cheapest to fix.
    //
    // Enqueue only. The review runs on Opus 5 across four documents and this handler has already
    // spent most of its 300s budget synthesising; running it inline would turn a slow advisory check
    // into a lost Lens. `enqueueLensReview` never throws, so nothing below this line can fail
    // because of it.
    await enqueueLensReview({
      workspaceId,
      lensId: result.lensId,
      lensVersionId: result.versionId,
      trigger: 'auto',
    })

    // B3 / api-002: new row creation returns 201 (matches editorial-guideline).
    return NextResponse.json(
      {
        lens_id: result.lensId,
        version_id: result.versionId,
        version_number: result.versionNumber,
        // U9a / R32. Reported for completeness and deliberately NOT the load-bearing failure signal:
        // the completion banner derives its state server-side, so nothing breaks if a caller ignores
        // this. No client reads it today — the two surfaces that DO branch on `unlock`
        // (`DefinitiveConfirmDialog`, `WorkspaceCompletionBanner`) both call the /definitive route,
        // not this one.
        //
        // Three states, three values: an outcome when promotion ran; `'failed'` when it threw (an
        // ops alert has been raised); `'not_applicable'` only when it did not run at all, which for
        // this route means the workspace was already live.
        unlock: promotion?.unlock ?? (promotionThrew ? 'failed' : 'not_applicable'),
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
