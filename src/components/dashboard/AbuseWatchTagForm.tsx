'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { tagAbuseWatchAccount } from '@/app/mission-control/abuse-watch/actions'
import { PlainButton } from '@/components/ui/plain-button'

export function AbuseWatchTagForm({ publisherId }: { publisherId: string }) {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  function submit(formData: FormData) {
    setError(null)
    formData.set('publisherId', publisherId)
    startTransition(async () => {
      const result = await tagAbuseWatchAccount(formData)
      if (result.ok) router.refresh()
      else setError(result.error)
    })
  }

  return (
    <form action={submit} className="flex flex-wrap items-center gap-1.5">
      <select
        name="status"
        defaultValue="suspected"
        aria-label="Tag"
        className="rounded-md border border-border bg-background px-1.5 py-1 text-xs"
      >
        <option value="suspected">Suspected</option>
        <option value="cleared">Cleared</option>
      </select>
      <input
        name="note"
        maxLength={2000}
        placeholder="Note (optional)"
        aria-label="Note"
        className="w-36 rounded-md border border-border bg-background px-2 py-1 text-xs"
      />
      <PlainButton
        type="submit"
        disabled={isPending}
        className="rounded-md bg-muted px-2 py-1 text-xs font-medium text-foreground hover:bg-muted/70 disabled:opacity-50"
      >
        {isPending ? 'Saving…' : 'Tag'}
      </PlainButton>
      {error ? <p className="w-full text-xs text-destructive">{error}</p> : null}
    </form>
  )
}
