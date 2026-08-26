import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  createStaffWorkspaceSession,
  staffSessionErrorResponse,
} from '@/lib/workspace/staff-workspace-client'
import {
  markMasterDefinitive,
  WORKSPACE_UNLOCK_FAILURE_KIND,
} from '@/lib/clients/master-lens-definitive'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { getCurrentLensVersion } from '@/lib/clients/lens-persistence'
import { getCurrentGuidelineVersion } from '@/lib/clients/editorial-guideline-persistence'
import { approveCurrentVersion } from '@/lib/clients/editorial-guideline-approve'
import { EDITORIAL_GUIDELINE_SECTION_SPEC } from '@/lib/clients/editorial-guideline-schema'
import {
  prefillFromExtraction,
  recordConfirmedConstraints,
  resolveWriterConstraints,
} from '@/lib/clients/lens-writer-constraints'
import { deriveConstraintsFromLens } from '@/lib/lens/writer-constraints'
import { getMasterLensMarkdown } from '@/lib/clients/lens-persistence'
import { countableLimitsFromGuideline } from '@/lib/clients/guideline-countable-limits'
import { resolvePublisherDisplayName } from '@/lib/clients/publisher-display-name'

/**
 * POST /api/clients/[workspaceId]/onboarding/receipt
 *
 * ENG-421 U7 (R16, R19, R29; KTD6) — "Looks right — apply". The click that takes a client live.
 *
 * ─── Three existing writes, in order, all server-resolved ───
 *
 *   1. promote the current Master Lens version   — flips `onboarding_status`, stamps
 *                                                  `onboarded_at` / `onboarded_by`
 *   2. confirm the writing rules on that version — the attestation: who checked, and when
 *   3. approve the current guideline version     — the review record, and the render snapshots
 *                                                  that arm the per-masthead check
 *
 * It composes three verified helpers directly. Not an internal fetch: an internal fetch would need
 * to forge a session, and the whole point of KTD6 is that all three writes are attributed to the
 * staff member who clicked, resolved from THIS request's verified session.
 *
 * ─── No version ids from the client ───
 *
 * The body carries nothing. Every id is resolved here, at click time. A client-supplied version id
 * is a client-supplied claim about what was reviewed, and the record this click writes is precisely
 * a claim about what a person reviewed.
 *
 * ─── Partial success is reported, not swallowed (AE6b) ───
 *
 * A regeneration finishing between render and click makes the guideline approve return `stale`.
 * That is not a failure of the whole click: promotion and the constraints attestation landed, and
 * the response says so per-part. A retry completes the rest and duplicates nothing — promotion of
 * an already-Definitive version no-ops, an already-approved guideline returns `already_approved`,
 * and re-confirming the constraints overwrites the same version with the same values.
 *
 * Auth: staff via `createStaffWorkspaceSession` — matching the gate on the three routes whose
 * writes this composes.
 *
 * 200 → `{ ok, live, parts: { promote, writing_limits, rules_review } }`
 * 400 → `{ error: 'nothing_to_apply' }` — no Master Lens version to promote
 * 401 → not authenticated · 403 → not staff, or workspace missing / archived
 */

export const maxDuration = 120

type Params = { params: Promise<{ workspaceId: string }> }

/** One of the three writes, as the board's own row-state language (KTD6). */
export type ReceiptPartState = 'done' | 'failed' | 'retryable'

interface ReceiptPart {
  state: ReceiptPartState
  /** What happened, in a sentence an operator can act on. Null when `done` says everything. */
  detail: string | null
}

export async function POST(_req: NextRequest, { params }: Params) {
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
  const client = session.client

  // ─── Resolve every id, here, now ───
  const masterLens = await getCurrentLensVersion(client, { workspaceId, lensType: 'master' })
  if (!masterLens) {
    return NextResponse.json({ error: 'nothing_to_apply' }, { status: 400 })
  }

  const reviewerName = await resolvePublisherDisplayName(client, user.id)

  // ─── 1. Promote: the ONLY thing that takes this workspace live (R19, R29) ───
  const promote = await runPromotion(client, {
    workspaceId,
    lensId: masterLens.lensId,
    versionId: masterLens.versionId,
    userId: user.id,
  })

  // ─── 2. The writing rules, attested against the version that is now live (R16) ───
  const writingRules =
    promote.state === 'done'
      ? await runConstraintsConfirmation(client, {
          workspaceId,
          lensId: masterLens.lensId,
          versionId: masterLens.versionId,
          userId: user.id,
          reviewerName,
        })
      : skipped('The voice guide could not be applied, so the writing rules were left alone.')

  // ─── 3. The rules review record (R15's other half) ───
  const rulesReview =
    promote.state === 'done'
      ? await runGuidelineApproval(client, {
          workspaceId,
          userId: user.id,
          reviewerName,
        })
      : skipped('The voice guide could not be applied, so the rules review was left alone.')

  const parts = { promote, writing_limits: writingRules, rules_review: rulesReview }
  const allDone = Object.values(parts).every((p) => p.state === 'done')

  return NextResponse.json({
    ok: allDone,
    // The workspace is live iff the promotion landed. The other two are records ABOUT it, and a
    // client whose rules review hit a stale version is live with one record owing — which is a
    // different, smaller problem than a client who never opened.
    live: promote.state === 'done',
    parts,
  })
}

function skipped(detail: string): ReceiptPart {
  return { state: 'retryable', detail }
}

async function runPromotion(
  client: Awaited<ReturnType<typeof createClient>>,
  params: { workspaceId: string; lensId: string; versionId: string; userId: string },
): Promise<ReceiptPart> {
  try {
    const result = await markMasterDefinitive(client, {
      workspaceId: params.workspaceId,
      lensId: params.lensId,
      targetVersionId: params.versionId,
      changedByUserId: params.userId,
    })

    // Idempotent by design: a retry of a click that already landed reports done, not a conflict.
    if (result.status === 'ok' || result.status === 'already_definitive') {
      return { state: 'done', detail: null }
    }

    if (result.status === 'no_am') {
      // The RPC hard-requires an account manager. Actionable, and not an outage.
      await alertUnlockFailure(client, params.workspaceId, 'no_am')
      return {
        state: 'failed',
        detail:
          'Nobody is named as this client’s account manager, and the system will not open a '
          + 'workspace without one. Set an account manager, then apply again.',
      }
    }
    if (result.status === 'stale') {
      // The voice guide changed between the board rendering and this click.
      return {
        state: 'retryable',
        detail: 'The voice guide changed while you were reading. Refresh and apply again.',
      }
    }

    await alertUnlockFailure(client, params.workspaceId, result.status)
    return {
      state: 'failed',
      detail: `The voice guide could not be applied (${result.status}).`,
    }
  } catch (err) {
    await alertUnlockFailure(client, params.workspaceId, 'threw')
    return {
      state: 'retryable',
      detail: `The voice guide could not be applied: ${(err as Error).message}`,
    }
  }
}

/**
 * Confirm the writing rules against the version that was just promoted (R16).
 *
 * The VALUES are re-derived here rather than posted: they are a suggestion from the lens and the
 * client's own stated limits, and the operator confirming the receipt is agreeing to what the
 * receipt SHOWED them — which is what this derivation produces. A posted value would let a stale
 * page attest to numbers that are no longer on anyone's screen.
 */
async function runConstraintsConfirmation(
  client: Awaited<ReturnType<typeof createClient>>,
  params: {
    workspaceId: string
    lensId: string
    versionId: string
    userId: string
    reviewerName: string | null
  },
): Promise<ReceiptPart> {
  try {
    const version = await getCurrentLensVersion(client, {
      workspaceId: params.workspaceId,
      lensType: 'master',
    })
    const markdown = version ? getMasterLensMarkdown(version.jsonPayload as never) : null

    const guideline = await getCurrentGuidelineVersion(client, { workspaceId: params.workspaceId })
    const statedLimits = guideline
      ? countableLimitsFromGuideline(
          (guideline as { rendered_markdown?: string | null }).rendered_markdown ?? '',
        )
      : null

    const values = prefillFromExtraction(
      markdown ? deriveConstraintsFromLens(markdown) : null,
      statedLimits,
    )

    const result = await recordConfirmedConstraints(client, {
      workspaceId: params.workspaceId,
      lensId: params.lensId,
      versionId: params.versionId,
      values,
      confirmedByUserId: params.userId,
      confirmedByName: params.reviewerName,
    })

    if (result.status === 'ok') return { state: 'done', detail: null }
    return {
      state: 'retryable',
      detail: `The writing rules were not recorded (${result.status}). Applying again will retry it.`,
    }
  } catch (err) {
    return {
      state: 'retryable',
      detail: `The writing rules were not recorded: ${(err as Error).message}`,
    }
  }
}

/**
 * Record that a person reviewed the rules (R15's milestone half).
 *
 * `stale` is AE6b: a regeneration finished between the board rendering and this click, so the
 * version on screen is no longer current. Retryable, and explicitly NOT a failure of the click —
 * the workspace is live and the other two records landed.
 */
async function runGuidelineApproval(
  client: Awaited<ReturnType<typeof createClient>>,
  params: { workspaceId: string; userId: string; reviewerName: string | null },
): Promise<ReceiptPart> {
  try {
    const version = await getCurrentGuidelineVersion(client, { workspaceId: params.workspaceId })
    if (!version) {
      return {
        state: 'retryable',
        detail: 'There are no rules to review yet. They appear once the voice guide is built.',
      }
    }

    const result = await approveCurrentVersion(client, {
      versionId: version.id,
      approverUserId: params.userId,
      approverDisplayName: params.reviewerName ?? 'Staff',
      expectedVersion: version.version,
      sections: EDITORIAL_GUIDELINE_SECTION_SPEC,
    })

    // Idempotent: a retry of a click that already landed reports done.
    if (
      result.status === 'ok'
      || result.status === 'already_approved'
      || result.status === 'generation_view_backfilled'
    ) {
      return { state: 'done', detail: null }
    }
    if (result.status === 'stale' || result.status === 'not_current') {
      // AE6b, verbatim.
      return {
        state: 'retryable',
        detail: 'The rules were rebuilt while you were reading. Refresh and apply again — nothing else needs redoing.',
      }
    }
    return { state: 'failed', detail: `The rules review was not recorded (${result.status}).` }
  } catch (err) {
    return {
      state: 'retryable',
      detail: `The rules review was not recorded: ${(err as Error).message}`,
    }
  }
}

async function alertUnlockFailure(
  client: Awaited<ReturnType<typeof createClient>>,
  workspaceId: string,
  status: string,
): Promise<void> {
  await reportOpsAlert(client, {
    kind: WORKSPACE_UNLOCK_FAILURE_KIND,
    dedupeKey: workspaceId,
    message: `The onboarding receipt could not take this workspace live (${status})`,
    context: { workspaceId, status },
  }).catch(() => {})
}
