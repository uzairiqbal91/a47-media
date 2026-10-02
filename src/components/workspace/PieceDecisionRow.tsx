'use client'

import { useState } from 'react'
import Link from 'next/link'
import { CheckCircle2, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useIsPhoneViewport } from '@/hooks/useIsPhoneViewport'
import { reviewAffordances } from './review-affordances'

/**
 * Approve and Reject beside an open carousel on a desktop (ENG-1009).
 *
 * Before this, a carousel opened from the feed offered no decision on a desktop at all: the
 * reviewer read the slides and caption here, then went back to the feed card to approve. The phone
 * already had one (`PhoneDecisionBar`), so this is its desktop counterpart and follows the same
 * rules: the same `reviewAffordances`, the same review endpoint, the same regulated-client branch.
 *
 * ONE decision surface per breakpoint. Hidden by CSS below `lg` so a phone never paints it, and
 * unmounted once the viewport hook says "phone" so the pinned bar is the only Approve in the DOM.
 *
 * External (review-only) users keep exactly what they had: look, approve, reject (ENG-925). This
 * calls nothing the feed card does not.
 */
export function PieceDecisionRow({
  detail,
  workspaceId,
  onApproved,
  onRequestReject,
}: {
  detail: { id: string; reviewStatus: string; regulated?: boolean }
  workspaceId: string
  onApproved: () => void
  onRequestReject?: (id: string) => void
}) {
  const isPhone = useIsPhoneViewport()
  const [approving, setApproving] = useState(false)
  const { awaitingDecision, canApprove, canReject } = reviewAffordances(detail)

  if (isPhone) return null

  if (!awaitingDecision) {
    if (detail.reviewStatus !== 'approved') return null
    return (
      <p className="flex items-center gap-1.5 text-[12px] font-medium text-emerald-700 max-lg:hidden">
        <CheckCircle2 aria-hidden className="h-3.5 w-3.5" />
        Approved
      </p>
    )
  }

  if (detail.regulated) {
    return (
      <div className="space-y-1 text-[12px] text-muted-foreground max-lg:hidden">
        <p>Approval for this client happens through the compliance gate.</p>
        <Link
          href={`/dashboard/clients/${workspaceId}/approvals`}
          className="font-semibold text-foreground underline underline-offset-2"
        >
          Open compliance approvals
        </Link>
      </div>
    )
  }

  async function approve() {
    setApproving(true)
    try {
      const res = await fetch(`/api/content-feed/${detail.id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve' }),
      })
      if (!res.ok) {
        toast.error((await res.json().catch(() => ({}))).error || 'Could not approve this piece')
        return
      }
      onApproved()
      toast.success('Approved.')
    } catch {
      toast.error('Could not approve this piece')
    } finally {
      setApproving(false)
    }
  }

  return (
    <div className="flex items-center gap-2 max-lg:hidden" data-testid="piece-decision-row">
      {canApprove && (
        <Button size="sm" className="h-9 px-5" disabled={approving} onClick={approve}>
          {approving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
          Approve
        </Button>
      )}
      {canReject && onRequestReject && (
        <Button
          size="sm"
          variant="outline"
          className="h-9 px-4"
          disabled={approving}
          onClick={() => onRequestReject(detail.id)}
        >
          Reject
        </Button>
      )}
    </div>
  )
}
