import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import { enqueueOnboardingChain } from '@/lib/clients/enqueue-onboarding-chain'
import { enqueueGuidelineRegen } from '@/lib/clients/enqueue-guideline-regen'
import { getCurrentLensVersion } from '@/lib/clients/lens-persistence'

/**
 * POST /api/clients/[workspaceId]/onboarding/retry
 *
 * ENG-421 U6 (R8) — the button behind every retryable board row.
 *
 * ─── Why this exists ───
 *
 * The board rendered "Try again" only when a handler was supplied, and no production mount supplied
 * one. Every `failed` row was a dead end, including the ones the timeout creates with the copy
 * "Nothing is lost — you can start it again" — and because a failed row also keeps `complete`
 * false, one failed step blocked go-live permanently. A button that does nothing is worse than no
 * button: it costs the operator the time it takes to find out.
 *
 * ─── One route, because a retry is one intention ───
 *
 * Each row's restart is a different mechanism — re-enqueue a chain stage, re-enqueue a rebuild,
 * re-kick a source read — and the operator's intention is the same in every case. Routing that
 * through the row id keeps the mapping in ONE place; seven endpoints would put it in seven.
 *
 * Every path is idempotent by construction: the chain's run rows no-op a completed step, and the
 * ingest route serialises on its own advisory lock.
 *
 * Auth: staff via `createStaffWorkspaceSession`.
 *
 * 200 → `{ ok: true, started }`
 * 400 → `{ error: 'unknown_row' }`, or the row cannot be retried from here
 * 401 → not authenticated · 403 → not staff, or workspace missing / archived
 */

export const maxDuration = 60

type Params = { params: Promise<{ workspaceId: string }> }

const RETRYABLE_ROWS = [
  'website',
  'instagram',
  'sample_lens',
  'interview_questions',
  'master_lens',
  'rulebook',
] as const

type RetryableRow = (typeof RETRYABLE_ROWS)[number]

export async function POST(req: NextRequest, { params }: Params) {
  const { workspaceId } = await params

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const session = await createStaffWorkspaceSession(workspaceId, user.id)
  if (!session.ok) {
    return staffSessionErrorResponse(session)
  }

  const body = (await req.json().catch(() => ({}))) as { row?: unknown }
  const row = body.row
  if (typeof row !== 'string' || !(RETRYABLE_ROWS as readonly string[]).includes(row)) {
    return NextResponse.json({ error: 'unknown_row' }, { status: 400 })
  }

  // The transcript row is deliberately absent from the list above: it waits on a human by design
  // (R7), and a `needs_input` row is never retryable at all (AE9).
  switch (row as RetryableRow) {
    case 'website':
    case 'instagram':
      return kickSource(session, workspaceId, row as 'website' | 'instagram')
    case 'sample_lens':
      return enqueued(
        await enqueueOnboardingChain({ workspaceId, actorUserId: user.id, stage: 'sample_lens' }),
      )
    case 'interview_questions':
      return enqueued(
        await enqueueOnboardingChain({
          workspaceId,
          actorUserId: user.id,
          stage: 'interview_questions',
        }),
      )
    case 'master_lens':
      return enqueued(
        await enqueueOnboardingChain({ workspaceId, actorUserId: user.id, stage: 'master_lens' }),
      )
    case 'rulebook': {
      const lens = await getCurrentLensVersion(session.client, {
        workspaceId,
        lensType: 'master',
      })
      if (!lens) {
        return NextResponse.json(
          { error: 'no_master_lens', detail: 'There is no voice guide to build the rules from yet.' },
          { status: 400 },
        )
      }
      return enqueued(
        await enqueueGuidelineRegen({
          workspaceId,
          lensId: lens.lensId,
          versionId: lens.versionId,
          savedByUserId: user.id,
          // A retry from the board is an onboarding action. Promotion is the receipt's (R29), and a
          // rebuild must never open a workspace a human has not reviewed.
          savedFromLiveWorkspace: false,
        }),
      )
    }
  }
}

function enqueued(result: { started: boolean }) {
  return NextResponse.json({ ok: true, started: result.started })
}

/**
 * Re-read a source.
 *
 * The source ref comes from the workspace (website) or from the most recent run (Instagram, which
 * has no column of its own) — never from the request. A caller-supplied ref would make this an
 * arbitrary-URL fetch behind a staff gate, which is not what a retry button is.
 */
async function kickSource(
  session: Extract<Awaited<ReturnType<typeof createStaffWorkspaceSession>>, { ok: true }>,
  workspaceId: string,
  sourceType: 'website' | 'instagram',
) {
  let sourceRef: string | null = null

  if (sourceType === 'website') {
    sourceRef = (session.workspace as { website_url?: string | null }).website_url ?? null
  } else {
    const { data } = await session.client
      .from('brand_kit_ingest_runs')
      .select('source_ref')
      .eq('client_workspace_id', workspaceId)
      .eq('source_type', 'instagram')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    sourceRef = (data as { source_ref?: string | null } | null)?.source_ref ?? null
  }

  if (!sourceRef?.trim()) {
    return NextResponse.json(
      {
        error: 'no_source',
        detail:
          sourceType === 'website'
            ? 'No website is on file for this client. Add one in the Brand Book first.'
            : 'No Instagram account is on file for this client.',
      },
      { status: 400 },
    )
  }

  // The ingest route owns the advisory lock, the run row the board reads, the Apify gate and the
  // SSRF-checked fetch, and `ensureBrandKitId` owns kit creation for every surface that starts one.
  // Rather than an internal fetch (which this codebase refuses) or a second hand-rolled kit lookup,
  // the caller is handed the REF it may not invent and starts the read through those two owners.
  return NextResponse.json({ ok: true, started: false, ingest: { sourceType, sourceRef } })
}
