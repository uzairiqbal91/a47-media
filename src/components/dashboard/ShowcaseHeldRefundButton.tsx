'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { refundHeldShowcaseAction } from '@/app/dashboard/showcase-review/actions'
import { PlainButton } from '@/components/ui/plain-button'

interface Props {
  id: string
  heldAt: string
}

/** ENG-1780 "BytePlus made nothing — refund", showing why when the refund is refused (ENG-1792). */
export function ShowcaseHeldRefundButton({ id, heldAt }: Props) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  const refund = () => {
    setError(null)
    startTransition(async () => {
      const formData = new FormData()
      formData.set('id', id)
      formData.set('heldAt', heldAt)
      try {
        const result = await refundHeldShowcaseAction(formData)
        if (!result.ok) {
          setError(result.error)
          return
        }
        router.refresh()
      } catch (err) {
        console.error('[showcase-review] refund failed', err)
        setError('The refund could not be checked. Refresh and try again.')
      }
    })
  }

  return (
    <span className="inline-flex flex-col gap-1">
      <PlainButton
        className="rounded-full bg-muted px-4 py-2 text-sm text-muted-foreground hover:text-foreground disabled:opacity-50 transition-colors cursor-pointer"
        disabled={isPending}
        onClick={refund}
      >
        BytePlus made nothing — refund
      </PlainButton>
      {error ? <span role="alert" className="text-xs text-destructive">{error}</span> : null}
    </span>
  )
}
