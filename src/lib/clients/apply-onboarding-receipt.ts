import type { SupabaseClient } from '@supabase/supabase-js'

import {
  markMasterDefinitive,
  WORKSPACE_UNLOCK_FAILURE_KIND,
} from '@/lib/clients/master-lens-definitive'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { getCurrentLensVersion, getMasterLensMarkdown } from '@/lib/clients/lens-persistence'
import { getCurrentGuidelineVersion } from '@/lib/clients/editorial-guideline-persistence'
import { approveCurrentVersion } from '@/lib/clients/editorial-guideline-approve'
import { EDITORIAL_GUIDELINE_SECTION_SPEC } from '@/lib/clients/editorial-guideline-schema'
import {
  prefillFromExtraction,
  recordConfirmedConstraints,
  resolveWriterConstraints,
} from '@/lib/clients/lens-writer-constraints'
import { deriveConstraintsFromLens } from '@/lib/lens/writer-constraints'
import { countableLimitsFromGuideline } from '@/lib/clients/guideline-countable-limits'
import { resolvePublisherDisplayName } from '@/lib/clients/publisher-display-name'

/**
 * ENG-421 U7 / ENG-477 — the three writes that take a client live, composed once.
 *
 * ─── Why this is a module and not the route's body ───
 *
 * It WAS the route's body, and `go-live-and-write` reached it with an internal `fetch` to the
 * route's own origin. Two things were wrong with that, and the end-to-end run on 2026-09-02 hit
 * both at once — Torchlight 9 reported a successful go-live, stayed locked, and bounced the
 * operator straight back to onboarding with `?locked=master_lens`:
 *
 *   1. **The envelope is not the answer.** This composition ALWAYS answers HTTP 200; whether the
 *      client went live is the `live` FIELD. The caller checked `response.ok` and never read it, so
 *      a receipt that promoted nothing reported success.
 *   2. **An internal fetch is not a reliable call.** On a protected preview deployment a
 *      server-side request to the deployment's own origin can be answered by the protection layer
 *      rather than by the route — and a challenge page with a 200 status is indistinguishable from
 *      the real thing to a caller reading only the status.
 *
 * A function has neither problem: the caller gets the typed result, and there is no hop to
 * intercept. `receipt/route.ts` is now a thin wrapper, so "one writer of `onboarded_at`" (ENG-421)
 * still holds — there is exactly one implementation and both entry points share it.
 *
 * Per `docs/solutions/code-review/pr216-credit-billing-anti-pattern-rejected.md`, `.rpc()` results
 * are destructured rather than wrapped in try/catch where the helper already throws.
 */

/** One of the three writes, as the board's own row-state language (KTD6). */
export type ReceiptPartState = 'done' | 'failed' | 'retryable'

export interface ReceiptPart {
  state: ReceiptPartState
  /** What happened, in a sentence an operator can act on. Null when `done` says everything. */
  detail: string | null
}

export type ApplyReceiptResult =
  | { status: 'nothing_to_apply' }
  | {
      status: 'applied'
      /** Every part landed. */
      ok: boolean
      /**
       * Whether the workspace is now LIVE.
       *
       * True iff the promotion landed. The other two writes are records ABOUT it, and a client
       * whose rules review hit a stale version is live with one record owing — a different, smaller
       * problem than a client who never opened.
       *
       * This is the field a caller must read. See the header: reading only "did the call succeed"
       * is what let a locked workspace report a successful go-live.
       */
      live: boolean
      parts: {
        promote: ReceiptPart
        writing_limits: ReceiptPart
        rules_review: ReceiptPart
      }
    }

export async function applyOnboardingReceipt(
  client: SupabaseClient,
  params: { workspaceId: string; userId: string },
): Promise<ApplyReceiptResult> {
  const { workspaceId, userId } = params

  // ─── Resolve every id, here, now ───
  const masterLens = await getCurrentLensVersion(client, { workspaceId, lensType: 'master' })
  if (!masterLens) return { status: 'nothing_to_apply' }

  const reviewerName = await resolvePublisherDisplayName(client, userId)

  // ─── 1. Promote: the ONLY thing that takes this workspace live (R19, R29) ───
  const promote = await runPromotion(client, {
    workspaceId,
    lensId: masterLens.lensId,
    versionId: masterLens.versionId,
    userId,
  })

  // ─── 2. The writing rules, attested against the version that is now live (R16) ───
  const writingRules =
    promote.state === 'done'
      ? await runConstraintsConfirmation(client, {
          workspaceId,
          lensId: masterLens.lensId,
          versionId: masterLens.versionId,
          userId,
          reviewerName,
        })
      : skipped('The voice guide could not be applied, so the writing rules were left alone.')

  // ─── 3. The rules review record (R15's other half) ───
  const rulesReview =
    promote.state === 'done'
      ? await runGuidelineApproval(client, { workspaceId, userId, reviewerName })
      : skipped('The voice guide could not be applied, so the rules review was left alone.')

  const parts = { promote, writing_limits: writingRules, rules_review: rulesReview }

  return {
    status: 'applied',
    ok: Object.values(parts).every((p) => p.state === 'done'),
    live: promote.state === 'done',
    parts,
  }
}

function skipped(detail: string): ReceiptPart {
  return { state: 'retryable', detail }
}

async function runPromotion(
  client: SupabaseClient,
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
  client: SupabaseClient,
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
  client: SupabaseClient,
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
  client: SupabaseClient,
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
