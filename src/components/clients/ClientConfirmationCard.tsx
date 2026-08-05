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
export interface ClientConfirmationCardProps {
  workspaceId: string
  lensId: string | null
  currentVersionId: string | null
  currentVersionNumber: number | null
  confirmation: ClientConfirmation | null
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
  confirmation,
}: ClientConfirmationCardProps) {
  const router = useRouter()
  const [open, setOpen] = useState(false)

  if (!lensId || !currentVersionId || currentVersionNumber == null) return null

  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="flex items-start gap-3">
        <MessageSquareQuote className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <div className="flex-1 space-y-1">
          <p className="font-display text-sm font-semibold text-foreground">
            Client confirmation
          </p>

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
        </div>
      </div>

      <ClientConfirmationDialog
        open={open}
        onClose={() => setOpen(false)}
        workspaceId={workspaceId}
        lensId={lensId}
        versionId={currentVersionId}
        versionNumber={currentVersionNumber}
        onRecorded={() => router.refresh()}
      />
    </div>
  )
}
