'use client'

import { useState } from 'react'
import Link from 'next/link'
import { CheckCircle2, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useIsPhoneViewport } from '@/hooks/useIsPhoneViewport'
import { reviewAffordances } from './review-affordances'
import { TakeBackApprovalButton } from './TakeBackApprovalButton'
import type { SaveFirst } from './caption-editor'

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
 *
 * ENG-1504 (Andre and Amna, 20 Oct, C12) — "What worked?" beside Approve, optional: a few chips and a
 * short note, sent with the approval so the writers are told what to keep doing (`approval-notes.ts`).
 * Approving without one is exactly as before.
 */
const WORKED_CHIPS = ['Copy', 'Design', 'Photos', 'Topic'] as const

/** The note sent with an approval: the chips picked, then the words typed. Empty when neither. PURE. */
export function approvalNoteFrom(chips: readonly string[], text: string): string {
  const typed = text.trim()
  const picked = chips.length > 0 ? `Worked: ${chips.join(', ').toLowerCase()}.` : ''
  return [picked, typed].filter(Boolean).join(' ')
}
export function PieceDecisionRow({
  detail,
  workspaceId,
  onApproved,
  onRequestReject,
  onTakenBack,
  saveFirst,
  confirmLeave = () => true,
}: {
  detail: { id: string; reviewStatus: string; regulated?: boolean }
  workspaceId: string
  onApproved: () => void
  onRequestReject?: (id: string) => void
  /** ENG-1862 — present: "Take back approval" beside "Approved" (desktop and phone alike). */
  onTakenBack?: () => void
  /** ENG-2325 — present while a caption edit is unsaved: saved first, and approved only if that worked. */
  saveFirst?: SaveFirst
  /** ENG-2325 — asks before unsaved edits are left behind by the compliance link. */
  confirmLeave?: () => boolean
}) {
  const isPhone = useIsPhoneViewport()
  const [approving, setApproving] = useState(false)
  const [chips, setChips] = useState<string[]>([])
  const [workedText, setWorkedText] = useState('')
  const { awaitingDecision, canApprove, canReject } = reviewAffordances(detail)

  if (!awaitingDecision) {
    if (detail.reviewStatus !== 'approved') return null
    // ENG-1862 — the one line shown on a phone too: the pinned decision bar is gone once a piece is
    // approved, so this is the only place to take an approval back there.
    const canTakeBack = Boolean(onTakenBack) && !detail.regulated
    if (isPhone && !canTakeBack) return null
    return (
      <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 ${canTakeBack ? '' : 'max-lg:hidden'}`}>
        <p className="flex items-center gap-1.5 text-xs font-medium text-success">
          <CheckCircle2 aria-hidden className="h-3.5 w-3.5" />
          Approved
        </p>
        {canTakeBack && <TakeBackApprovalButton pieceId={detail.id} onTakenBack={onTakenBack!} />}
      </div>
    )
  }

  if (isPhone) return null

  if (detail.regulated) {
    return (
      <div className="space-y-1 text-xs text-muted-foreground max-lg:hidden">
        <p>Approval for this client happens through the compliance gate.</p>
        <Link
          href={`/dashboard/clients/${workspaceId}/approvals`}
          onClick={(event) => { if (!confirmLeave()) event.preventDefault() }}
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
      const saved = saveFirst ? await saveFirst() : null
      if (saved && !saved.ok) {
        toast.error(saved.message)
        return
      }
      const res = await fetch(`/api/content-feed/${detail.id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve', ...(approvalNoteFrom(chips, workedText) ? { approval_note: approvalNoteFrom(chips, workedText) } : {}) }),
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
    <div className="space-y-2 max-lg:hidden" data-testid="piece-decision-row">
      {canApprove && (
        <fieldset className="flex flex-wrap items-center gap-1.5">
          <legend className="mb-1 text-xs font-medium text-muted-foreground">What worked? <span className="font-normal">(optional)</span></legend>
          {WORKED_CHIPS.map((chip) => {
            const on = chips.includes(chip)
            return (
              <button
                key={chip}
                type="button"
                aria-pressed={on}
                disabled={approving}
                onClick={() => setChips((current) => (on ? current.filter((c) => c !== chip) : [...current, chip]))}
                className={`h-8 rounded-full border px-3 text-xs ${on ? 'border-foreground bg-foreground text-background' : 'border-border bg-card text-foreground'}`}
              >
                {chip}
              </button>
            )
          })}
          <input
            type="text"
            value={workedText}
            maxLength={300}
            disabled={approving}
            onChange={(event) => setWorkedText(event.target.value)}
            placeholder="Anything else that worked"
            aria-label="What worked (optional)"
            className="h-8 min-w-[180px] flex-1 rounded-md border border-border bg-card px-2 text-xs"
          />
        </fieldset>
      )}
      <div className="flex items-center gap-2">
      {canApprove && (
        <Button size="sm" className="h-9 px-5" disabled={approving} onClick={approve}>
          {approving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
          {saveFirst ? 'Save and approve' : 'Approve'}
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
    </div>
  )
}
