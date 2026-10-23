'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { CheckCircle2, Loader2, HelpCircle, MessagesSquare, AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { GuidelineMarkerSummary } from '@/lib/clients/editorial-guideline-markers'

/**
 * Approval confirmation dialog for the editorial guideline (U7, R18).
 *
 * This is the last screen between an AI-written document and a human's name on it. Approving
 * writes BOTH approval-time snapshots (U16 · KTD19): `rendered_markdown` — the full document,
 * which stays the human-facing record and the export — and `rendered_generation_markdown` — the
 * asserted business rules, which is what the agent's brand document actually reads (voice
 * reaches the agent through the lens, never the guideline's §6 style entries).
 * It does NOT take the workspace live (U9a · R3) — promoting the Master Lens to Definitive does
 * that, and approval no longer touches `onboarding_status` at all. The dialog mirrors the
 * `DefinitiveConfirmDialog` shape: disabled-during-flight Approve button, 409 stale handled with a
 * reload-toast, idempotent on `already_approved`; the U16 repair status
 * `generation_view_backfilled` (re-approving a pre-U16 row materialized its missing generation
 * view) toasts what happened instead of closing silently.
 *
 * ─── Why the body shows a marker tally ───
 *
 * It used to say approval "will mark V{n} as the export endpoint's response" — describing a
 * consumer that stopped being the point once the agent became the reader — followed by the
 * reassurance "unresolved markers will not block approval." So the one screen whose job is to make
 * an approver look told them what not to worry about, in terms of an endpoint they'd never heard
 * of.
 *
 * It did not hold. All three live clients were approved-ready with ZERO human-confirmed fields:
 * one guideline asserted a "speed-first philosophy prioritizing breaking stories over complete
 * accuracy" (an AI value-judgement about a newsroom), another that "women readers are considered
 * primarily for women-specific sports" (an AI rule about who to write for, inferred from what the
 * client happened to cover). Both were caught by hand-auditing markers in SQL. Neither was
 * something the approver would have chosen; both were one click from becoming standing
 * instructions under a named human's approval.
 *
 * The policy is unchanged and correct — markers do NOT block approval, because NEEDS_INTERVIEW
 * fields are legitimately unknown and would block forever. AM judgement is still the gate. But
 * judgement needs the numbers, so the tally is what the body leads with, and `confirmed === 0`
 * says so outright. Do not "simplify" this back to a reassurance.
 *
 * The actual POST to `.../approve` is delegated to the parent via the
 * `onApprove` callback so the parent can re-fetch the version list and
 * surface the approved state without this dialog needing to know the API.
 */
export interface EditorialGuidelineApproveResult {
  status: 'ok' | 'stale' | 'already_approved' | 'generation_view_backfilled' | 'not_current'
  currentVersion?: number
  errorMessage?: string
}

export interface EditorialGuidelineApproveDialogProps {
  open: boolean
  onClose: () => void
  approverName: string
  currentVersionNumber: number
  expectedVersion: number
  versionId: string
  /**
   * Tally of what the approver is about to vouch for. REQUIRED — a new mount must decide where
   * this comes from rather than silently dropping the one safeguard on this screen. Build it with
   * `summarizeGuidelineMarkers(payload)` so the counts match the pills in the editor above.
   */
  markerSummary: GuidelineMarkerSummary
  onApprove: (input: {
    expectedVersion: number
    versionId: string
  }) => Promise<EditorialGuidelineApproveResult>
}

export function EditorialGuidelineApproveDialog({
  open,
  onClose,
  approverName,
  currentVersionNumber,
  expectedVersion,
  versionId,
  markerSummary,
  onApprove,
}: EditorialGuidelineApproveDialogProps) {
  const [isApproving, setIsApproving] = useState(false)
  const nothingConfirmed = markerSummary.confirmed === 0

  async function handleApprove() {
    setIsApproving(true)
    try {
      const result = await onApprove({ expectedVersion, versionId })

      if (result.status === 'ok') {
        toast.success(`Version ${currentVersionNumber} approved`)
        onClose()
        return
      }

      if (result.status === 'already_approved') {
        // Idempotent — close silently; parent re-fetches and shows approved.
        onClose()
        return
      }

      if (result.status === 'generation_view_backfilled') {
        // U16 repair arm: this row was approved before the generation view existed; re-approving
        // materialized it. Toast honestly — closing silently would hide that anything changed.
        toast.success(
          `Version ${currentVersionNumber} was already approved — refreshed what the agent reads (the asserted business rules)`,
        )
        onClose()
        return
      }

      if (result.status === 'stale' || result.status === 'not_current') {
        // Canonical 409 reload toast (verbatim mirror of MasterLensEditor).
        toast.error('Another staff member has edited. Reload to see latest.', {
          action: {
            label: 'Reload',
            onClick: () => {
              if (typeof window !== 'undefined') window.location.reload()
            },
          },
        })
        return
      }

      // Anything else surfaces as an inline error toast; dialog stays open.
      toast.error(result.errorMessage ?? 'Approval failed')
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Approval failed'
      toast.error(message)
    } finally {
      setIsApproving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={v => (!v ? onClose() : undefined)}>
      <DialogContent className="theme-creator theme-a47">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-emerald-600" />
            Approve version {currentVersionNumber}?
          </DialogTitle>
          <DialogDescription className="pt-2 space-y-3 text-left">
            <span className="block text-sm text-foreground">
              This publishes the asserted business rules — banned beats, sourcing and
              correction policies, commercial guardrails, review triggers, red lines, competitors —
              to the agent. The full document stays the human-facing record and the export. Your
              name goes on it:{' '}
              <strong className="text-foreground">{approverName}</strong>.
            </span>

            {/* What you're vouching for. Spans, not divs — DialogDescription renders a <p>. */}
            <span className="block space-y-1.5 rounded-md border border-border bg-muted/40 p-3">
              <span className="flex items-center gap-2 text-sm">
                <CheckCircle2
                  className="h-3.5 w-3.5 shrink-0 text-emerald-600"
                  aria-hidden="true"
                />
                {/* The qualifier used to read "counted across the full document, not just the
                    twelve" — true when the spec was ~122 fields and the generation view was 12.
                    ENG-241 made the two sets identical, so the distinction it drew no longer
                    exists and repeating it would claim a broader audit than this number is.
                    `summarizeGuidelineMarkers` walks the spec, so the denominator is exactly the
                    fields being published. */}
                <span className="text-foreground">
                  <strong className="text-foreground">{markerSummary.confirmed}</strong> of{' '}
                  {markerSummary.total} confirmed by a human
                </span>
              </span>
              <span className="flex items-center gap-2 text-sm">
                <HelpCircle
                  className="h-3.5 w-3.5 shrink-0 text-amber-600"
                  aria-hidden="true"
                />
                <span className="text-foreground">
                  <strong className="text-foreground">{markerSummary.needsValidation}</strong> still
                  need validation — AI guesses you&apos;re vouching for
                </span>
              </span>
              <span className="flex items-center gap-2 text-sm">
                <MessagesSquare
                  className="h-3.5 w-3.5 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
                <span className="text-muted-foreground">
                  {markerSummary.needsInterview} flagged for an interview — fine to leave, they read
                  as unknown
                </span>
              </span>
            </span>

            {nothingConfirmed && (
              <span className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
                  aria-hidden="true"
                />
                <span className="text-sm text-amber-800">
                  No field here has been confirmed by a human yet — this guideline is entirely
                  AI-written. Worth reading the amber fields before your name goes on it.
                </span>
              </span>
            )}

            <span className="block text-sm text-muted-foreground">
              Unresolved markers don&apos;t block approval — your judgement is the gate.
            </span>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="outline" onClick={onClose} disabled={isApproving}>
            Cancel
          </Button>
          <Button
            onClick={handleApprove}
            disabled={isApproving}
            className="gap-2"
          >
            {isApproving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Approving…
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4" /> Approve
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
