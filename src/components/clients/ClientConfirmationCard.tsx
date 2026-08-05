'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { MessageSquareQuote } from 'lucide-react'
import { ClientConfirmationDialog } from './ClientConfirmationDialog'
import type { ClientConfirmation } from '@/lib/clients/lens-client-confirmation'

/**
 * The R35 surface: shows the client's confirmation, or offers to record one.
 *
 * ─── Why it lives in OnboardingFlow, not inside the Master Lens step ───
 *
 * The same reason the completion banner does (U9a defect #3). `WizardAccordion` renders a step's
 * content only while it is ACTIVE and its summary only while it is COMPLETED-and-inactive, so a card
 * hung off the Master Lens step disappears the moment the operator navigates to another step —
 * including on the ordinary "come back later and record what the client said" visit, which is the
 * entire use case. Rendering it beside the banner also keeps it out of `PipelineStepper`, which R36
 * is about to restructure.
 *
 * It renders nothing until a master lens version exists: there is nothing to confirm before then.
 */
/**
 * The read's THREE-way result, not `ClientConfirmation | null`.
 *
 * `{ ok: false }` means the read failed and we do not know whether a confirmation exists. That is
 * not the same as `{ ok: true, confirmation: null }`, and collapsing them is what this shape
 * exists to prevent: the card would say "Not recorded" and offer a record action whose write is an
 * unconditional UPDATE, so acting on it would overwrite a real record the page merely failed to
 * load. Same three-way discipline as the definitive-master predicate (KTD8).
 */
export type ClientConfirmationState =
  | { ok: true; confirmation: ClientConfirmation | null }
  | { ok: false }

export interface ClientConfirmationCardProps {
  workspaceId: string
  lensId: string | null
  currentVersionId: string | null
  currentVersionNumber: number | null
  state: ClientConfirmationState
  /**
   * Whether the workspace is actually live. Drives the dialog's copy: the card is normally offered
   * only after promotion (which sets `client_workspaces.lens_id`), but `promoted_not_live` — R32's
   * failure state, where promotion landed and the unlock CAS did not — reaches here with the
   * workspace still locked. Telling that operator "the workspace is already live" would be false
   * in exactly the state R32 exists to surface.
   */
  isLive: boolean
}

/**
 * The card's chrome, in one place.
 *
 * The card has two rendered states — the ordinary one and the read-failed one — and both carry the
 * same border, icon and heading. Defining that once keeps the two from drifting apart, which for a
 * warning state is exactly the drift nobody notices: the arm operators see least often is the one
 * that would quietly stop looking like the rest of the surface.
 */
function CardShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="flex items-start gap-3">
        <MessageSquareQuote className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <div className="flex-1 space-y-1">
          <p className="font-display text-sm font-semibold text-foreground">Client confirmation</p>
          {children}
        </div>
      </div>
    </div>
  )
}

function formatDate(iso: string): string {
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

export function ClientConfirmationCard({
  workspaceId,
  lensId,
  currentVersionId,
  currentVersionNumber,
  state,
  isLive,
}: ClientConfirmationCardProps) {
  const router = useRouter()
  const [open, setOpen] = useState(false)

  if (!lensId || !currentVersionId || currentVersionNumber == null) return null

  // The read failed. Say so, and offer NO record action: the write is an unconditional UPDATE, so
  // recording from this state could silently replace a confirmation that already exists.
  if (!state.ok) {
    return (
      <CardShell>
        <p className="font-sans text-sm text-amber-700">
          Could not check whether a confirmation has been recorded. Reload to try again — recording
          one now could overwrite an existing record.
        </p>
      </CardShell>
    )
  }

  const { confirmation } = state

  return (
    <>
      <CardShell>
        <>
          {confirmation ? (
            <div className="space-y-1">
              <p className="font-sans text-sm text-muted-foreground">
                <strong className="text-foreground">{confirmation.confirmedByName}</strong> confirmed
                the lens sounds like them — recorded {formatDate(confirmation.confirmedAt)}
                {confirmation.recordedByName ? ` by ${confirmation.recordedByName}` : ''}, against{' '}
                <strong className="text-foreground">v{confirmation.versionNumber}</strong>.
              </p>
              {confirmation.note ? (
                <p className="font-sans text-sm italic text-muted-foreground">
                  “{confirmation.note}”
                </p>
              ) : null}
              {confirmation.supersededByNewerVersion ? (
                // The record stays bound to the version that was actually confirmed — that is the
                // point of storing it on the row. Saying so is what stops an operator reading an old
                // confirmation as covering an edit the client never saw.
                <p className="font-sans text-sm text-amber-700">
                  The lens has been edited since — this workspace is now on v{currentVersionNumber}.
                  The confirmation still refers to v{confirmation.versionNumber}.
                </p>
              ) : null}
            </div>
          ) : (
            <p className="font-sans text-sm text-muted-foreground">
              Not recorded. Optional — it changes nothing, and the workspace does not wait on it.
            </p>
          )}

          <button
            type="button"
            onClick={() => setOpen(true)}
            className="pt-1 font-sans text-sm text-foreground underline underline-offset-4 transition-colors hover:text-muted-foreground"
          >
            {confirmation ? 'Record a new confirmation' : 'Record client confirmation'}
          </button>
        </>
      </CardShell>

      <ClientConfirmationDialog
        open={open}
        onClose={() => setOpen(false)}
        workspaceId={workspaceId}
        lensId={lensId}
        versionId={currentVersionId}
        versionNumber={currentVersionNumber}
        isLive={isLive}
        // Only a confirmation on the version being recorded is at risk of replacement. A
        // SUPERSEDED confirmation lives on an older row, which this write does not touch — telling
        // the operator it would be replaced is false, and false in exactly the state the card above
        // exists to surface. `loadClientConfirmation` has no currency filter precisely so that
        // older record stays visible, so `!== null` alone is the wrong question here.
        hasExistingConfirmation={confirmation !== null && !confirmation.supersededByNewerVersion}
        onRecorded={() => router.refresh()}
      />
    </>
  )
}
