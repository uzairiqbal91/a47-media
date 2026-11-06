'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { PlainButton } from '@/components/ui/plain-button'

/**
 * ENG-1862 — "Take back approval" on an approved Library piece: it goes back to waiting for review,
 * and when a Today story posts it, that story waits for a person too. Nothing is remade. The server
 * refuses once the post is going out and says why; that sentence is shown as is.
 *
 * Quiet on purpose, like the Today video card's own: an underlined text button beside "Approved".
 */
export function TakeBackApprovalButton({
  pieceId,
  onTakenBack,
  className = '',
}: {
  pieceId: string
  onTakenBack: () => void
  className?: string
}) {
  const [busy, setBusy] = useState(false)

  async function takeBack() {
    setBusy(true)
    try {
      const res = await fetch(`/api/content-feed/${pieceId}/take-back`, { method: 'POST' })
      const data = (await res.json().catch(() => ({}))) as { error?: string; storyHeld?: boolean; mayStillPost?: boolean }
      if (!res.ok) {
        toast.error(data.error || 'Could not take back the approval.')
        return
      }
      onTakenBack()
      toast.success(
        data.mayStillPost
          ? 'Approval taken back, but it was already being posted by hand, so it may still go out.'
          : data.storyHeld
            ? 'Approval taken back. It will not post until someone approves it again.'
            : 'Approval taken back. It is waiting for review again.',
      )
    } catch {
      toast.error('Could not take back the approval.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <PlainButton
      disabled={busy}
      onClick={() => void takeBack()}
      className={`inline-flex min-h-[44px] items-center gap-1 text-xs font-semibold text-muted-foreground underline underline-offset-2 disabled:opacity-50 lg:min-h-0 ${className}`}
    >
      {busy && <Loader2 aria-hidden className="h-3 w-3 animate-spin" />}
      Take back approval
    </PlainButton>
  )
}
