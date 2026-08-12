'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { AlertTriangle, CheckCircle2, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import {
  CONSTRAINTS_FOLLOW_UP,
  GUIDELINE_OPTIONAL,
  LEGACY_CONSTRAINTS_FOLLOW_UP,
  UNLOCK_RULE,
} from '@/lib/clients/onboarding-copy'
import type { AppliedWriterConstraints } from '@/lib/clients/lens-writer-constraints'
import type { WorkspaceCompletionState } from '@/lib/clients/workspace-completion'

/**
 * Whether the workspace is live, and if not, whether that is expected (U9a · R32).
 *
 * ─── Why this state is derived on the SERVER ───
 *
 * The obvious design threads the promotion response's `unlock` field down through React state. It
 * does not work here, and the reason is worth keeping: `PipelineStepper` calls the generate route
 * and reads the body only on failure, and `onDefinitivePromoted` carries only a version id. Every
 * one of those is a place to forget. The server already knows both facts — is there a Definitive
 * master lens, and is the workspace live — so this renders from props and the existing
 * `router.refresh()` keeps it current.
 *
 * The `unlock` field still ships on the /definitive response, and two clients now branch on it: this
 * banner's own retry handler, and `DefinitiveConfirmDialog` (which would otherwise toast success on
 * a promotion whose unlock failed). Nothing load-bearing depends on it — the state below is derived
 * server-side either way — but it is what lets those two surfaces tell the operator the truth in the
 * same breath as the action.
 *
 * ─── Why it lives in OnboardingFlow and not in MasterLensStep ───
 *
 * `WizardAccordion` renders a step's content only while it is ACTIVE and its summary only while it
 * is COMPLETED-and-inactive. `PipelineStepper` seeds its active step from `maxStepReached`, so a
 * workspace with no sample lens sits on step 0 with every later step neither active nor completed —
 * a banner hung off the Master Lens step would render to nobody in exactly the state that needs it
 * most.
 */
// The union lives with the DERIVATION (`workspace-completion.ts`), not here: a component that owns
// its own copy of a state machine is a component whose states can drift from what produces them.
export type { WorkspaceCompletionState }

export interface WorkspaceCompletionBannerProps {
  state: WorkspaceCompletionState
  workspaceId: string
  /** The master lens id, needed to re-drive promotion on retry. Null disables the retry action. */
  lensId: string | null
  /** The version the retry should target — the current master version. */
  currentVersionId: string | null
  /** When it went live, ISO. NULL is ordinary — 12 production rows are onboarded with no timestamp. */
  liveSince: string | null
  /** Who took it live. Null for grandfathered and reconciled rows. */
  liveBy: string | null
  /**
   * U15 · R45 — which version the WRITER generates from and whether it carries a confirmation, the
   * same server-resolved pair `WriterConstraintsCard` receives (`resolveApprovedLensVersion` on the
   * onboarding page; `null` when that read failed). Drives the go-live follow-up ask below —
   * derived through {@link shouldOfferConstraintsFollowUp}, never inline, so the conjunction is one
   * testable rule rather than a branch per surface.
   *
   * REQUIRED, not defaulted: a caller that forgets it would silently suppress the ask forever,
   * which is exactly the invisible-no-op shape this unit exists to remove. Pass `null`
   * consciously, to mean "the read failed".
   */
  constraintsApplied: AppliedWriterConstraints | null
}

/**
 * Whether the live banner should ask for constraint confirmation (U15 · R45).
 *
 * All conjuncts on POSITIVE evidence, each with its own reason to fail closed toward silence:
 *  - not `live` → the promotion moment has not happened; the ask belongs after it, and the amber
 *    states carry their own instructions.
 *  - `applied === null` → the approved-version read failed. "Runs on house limits" is a claim
 *    about the writer, and a failed read licenses no claim (the KTD7/KTD8 discipline).
 *  - `applied.versionId === null` → nothing is promoted, so nothing generates at all —
 *    "runs on house limits" would be false, not merely unhelpful.
 *  - `applied.versionId !== currentVersionId` → the promoted version is NOT the one the card
 *    confirms. The card pins the CURRENT draft; post-regenerate (or in the saver's stranding
 *    window, where `currentVersionId` is null) confirming it changes nothing the writer reads
 *    until a promotion — so the CTA's "confirm … until then house limits" would be a promise the
 *    mechanism does not deliver. The card's own status copy ("Not in force yet — …") explains
 *    that state; this banner stays silent rather than contradicting it.
 *  - complete coverage → the promoted version already carries a confirmation of every current
 *    field; legacy coverage deliberately keeps the review ask visible.
 */
export function shouldOfferConstraintsFollowUp(
  state: WorkspaceCompletionState,
  applied: AppliedWriterConstraints | null | undefined,
  currentVersionId: string | null,
): boolean {
  if (state !== 'live') return false
  if (!applied) return false
  if (applied.versionId === null) return false
  if (applied.versionId !== currentVersionId) return false
  return applied.confirmationCoverage !== 'complete'
}

/** Date only. The operator wants "when did this client go live", not a clock reading. */
function formatLiveDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })
  } catch {
    return iso
  }
}

export function WorkspaceCompletionBanner({
  state,
  workspaceId,
  lensId,
  currentVersionId,
  liveSince,
  liveBy,
  constraintsApplied,
}: WorkspaceCompletionBannerProps) {
  const router = useRouter()
  const [retrying, setRetrying] = useState(false)

  // R34 — onboarding's one visible finish line. Persistent: it is derived from the workspace row, so
  // it renders on every later visit, not just the one where promotion happened.
  if (state === 'live') {
    return (
      <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/5 p-4">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <div className="space-y-1">
            <p className="font-display text-sm font-semibold text-foreground">
              This workspace is live
            </p>
            <p className="font-sans text-sm text-muted-foreground">
              {/* `liveSince` is null for 12 production rows — grandfathered, and the U9a
                  reconciliation which deliberately leaves attribution unstamped. Render the plain
                  sentence for those rather than "Live since —", which reads like a bug. */}
              {liveSince
                ? `Live since ${formatLiveDate(liveSince)}${liveBy ? ` · ${liveBy}` : ''}. `
                : 'Generating, publishing and automations are open. '}
              {GUIDELINE_OPTIONAL}
            </p>
            {/* U15 · R45 — the ask at the promotion moment. One line, the whole line is the link,
                and it lands on the confirmation card below (`OnboardingFlow` anchors it). Canonical
                copy only (R29): it names a state, not a gate — the workspace is already live.
                Rendered only when the card's version IS the writer's (the predicate's fourth
                conjunct) — anywhere else the sentence would over-promise. */}
            {shouldOfferConstraintsFollowUp(state, constraintsApplied, currentVersionId) && (
              <a
                href="#writer-constraints"
                className="inline-block font-sans text-sm text-foreground underline underline-offset-4 transition-colors hover:text-muted-foreground"
              >
                {constraintsApplied?.confirmationCoverage === 'legacy'
                  ? LEGACY_CONSTRAINTS_FOLLOW_UP
                  : CONSTRAINTS_FOLLOW_UP}
              </a>
            )}
          </div>
        </div>
      </div>
    )
  }

  if (state === 'pending') return null

  // The retry is offered ONLY when a Definitive version is known to exist. On that path the RPC hits
  // its `already_definitive` early return and the sole effect is the unlock CAS — genuinely
  // idempotent, which is what the copy promises.
  //
  // In `check_failed` the read that would establish that premise is the one that failed. Promotion
  // is not a no-op against a version that is not yet Definitive: `promote_master_to_definitive`
  // would PROMOTE it, taking the workspace live and moving the writer agent's autonomous-publishing
  // anchor — without the confirmation `DefinitiveConfirmDialog` exists to force. So this state gets
  // no button; the operator reloads, and acts on whatever the reload can actually determine.
  const canRetry = state === 'promoted_not_live' && Boolean(lensId && currentVersionId)

  async function retry() {
    if (!lensId || !currentVersionId) return
    setRetrying(true)
    try {
      // Lands on the RPC's `already_definitive` branch, which returns before touching the workspace
      // — which is exactly why `markMasterDefinitive` fires the unlock on that branch too. Without
      // that, this button would report success and change nothing, forever.
      const res = await fetch(`/api/clients/${workspaceId}/master-lens/${lensId}/definitive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmed: true, target_version_id: currentVersionId }),
      })
      const body = (await res.json().catch(() => ({}))) as { unlock?: string; error?: string }
      if (!res.ok) {
        toast.error(body.error || 'Could not take the workspace live')
        return
      }
      if (body.unlock === 'unlocked' || body.unlock === 'already_unlocked') {
        toast.success('Workspace is live')
      } else {
        toast.error('Promotion succeeded but the workspace is still not live — staff have been alerted')
      }
      router.refresh()
    } catch (err) {
      toast.error((err as Error).message || 'Could not take the workspace live')
    } finally {
      setRetrying(false)
    }
  }

  const checkFailed = state === 'check_failed'

  return (
    <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-4">
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
        <div className="space-y-2">
          <p className="font-display text-sm font-semibold text-foreground">
            {checkFailed
              ? 'This workspace is not live, and we could not check whether its Master Lens is Definitive'
              : 'Master Lens is Definitive, but this workspace is not live'}
          </p>
          <p className="font-sans text-sm text-muted-foreground">
            {checkFailed ? (
              <>
                {UNLOCK_RULE} The check for that failed, so we cannot tell whether this client is
                promoted-but-locked or simply not finished. Reload. If it keeps showing, open the
                Master Lens step below and promote from there — no action is offered here, because
                the safe one depends on the answer we could not get.
              </>
            ) : (
              <>
                {UNLOCK_RULE} That step did not complete for this client, so generating, publishing
                and automations are still closed. Retrying is safe — it will not create a new lens
                version.
              </>
            )}
          </p>
          {canRetry ? (
            <button
              type="button"
              onClick={retry}
              disabled={retrying}
              className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 font-sans text-sm text-foreground transition-colors hover:border-foreground disabled:opacity-60"
            >
              {retrying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {retrying ? 'Taking live…' : 'Retry taking it live'}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
