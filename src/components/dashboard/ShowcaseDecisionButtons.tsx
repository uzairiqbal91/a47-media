'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { decideShowcasePost } from '@/app/dashboard/showcase-review/actions'
import { PlainButton } from '@/components/ui/plain-button'

const REJECT_FINALIZING_WARNING =
  'Reject this post while its 1080p is still rendering?\n\nThis 1080p may already be paid for. Rejecting does not refund.'

interface Props {
  id: string
  status: string
  runnable: boolean
}

export function ShowcaseDecisionButtons({ id, status, runnable }: Props) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [actionType, setActionType] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const handleAction = (decision: 'approve' | 'approve-final' | 'publish' | 'rejected' | 'retry-final') => {
    setActionType(decision)
    setError(null)
    startTransition(async () => {
      try {
        const form = document.getElementById(`decision-form-${id}`) as HTMLFormElement | null
        const formData = new FormData(form || undefined)
        formData.set('id', id)
        formData.set('decision', decision)
        const result = await decideShowcasePost(formData)
        if (!result.ok) {
          setError(result.error)
          return
        }
        router.refresh()
      } catch (err) {
        console.error('Action error', err)
        router.refresh()
      } finally {
        setActionType(null)
      }
    })
  }

  if (status === 'finalizing') {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <PlainButton
          disabled
          className="flex items-center gap-2 rounded-full bg-muted px-4 py-2 text-sm font-medium text-muted-foreground cursor-not-allowed"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span>Rendering 1080p HD…</span>
        </PlainButton>
        {/* ENG-1521: a 1080p that never finishes can still be closed. Nothing is refunded. */}
        <PlainButton
          disabled={isPending}
          onClick={() => {
            if (window.confirm(REJECT_FINALIZING_WARNING)) handleAction('rejected')
          }}
          className="flex items-center gap-1 rounded-full bg-muted px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground disabled:opacity-50 transition-colors"
        >
          {isPending && actionType === 'rejected' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          <span>Reject</span>
        </PlainButton>
        {error ? <p role="alert" className="w-full text-xs text-destructive">{error}</p> : null}
      </div>
    )
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {status === 'pending' ? (
        <PlainButton
          disabled={!runnable || isPending}
          onClick={() => handleAction('approve')}
          className="flex items-center gap-1.5 rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background disabled:opacity-40 hover:bg-foreground/90 transition-colors"
        >
          {isPending && actionType === 'approve' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          <span>Approve</span>
        </PlainButton>
      ) : null}

      {status === 'preview' ? (
        <PlainButton
          disabled={isPending}
          onClick={() => handleAction('approve-final')}
          className="flex items-center gap-1.5 rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background hover:bg-foreground/90 disabled:opacity-50 transition-colors"
        >
          {isPending && actionType === 'approve-final' ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Generating 1080p…</span>
            </>
          ) : (
            <span>Generate 1080p HD</span>
          )}
        </PlainButton>
      ) : null}

      {status === 'held' ? (
        <PlainButton
          disabled={isPending}
          onClick={() => handleAction('publish')}
          className="flex items-center gap-1.5 rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background hover:bg-foreground/90 disabled:opacity-50 transition-colors cursor-pointer"
        >
          {isPending && actionType === 'publish' ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Publishing…</span>
            </>
          ) : (
            <span>Burn Logo &amp; Publish to Home</span>
          )}
        </PlainButton>
      ) : null}

      {status !== 'rejected' ? (
        <PlainButton
          disabled={isPending}
          onClick={() => handleAction('rejected')}
          className="flex items-center gap-1 rounded-full bg-muted px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground disabled:opacity-50 transition-colors"
        >
          {isPending && actionType === 'rejected' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
          <span>Reject</span>
        </PlainButton>
      ) : null}
      {error ? <p role="alert" className="w-full text-xs text-destructive">{error}</p> : null}
    </div>
  )
}
