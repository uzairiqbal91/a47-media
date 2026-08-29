'use client'

import { useCallback } from 'react'
import { toast } from 'sonner'
import { useRouter } from 'next/navigation'

import type { BoardRow } from '@/lib/clients/onboarding-board'

/**
 * What the board's "Skip it" / "Read it after all" button does.
 *
 * The sibling of `useBoardRetry`, and deliberately much simpler: a retry has to start real work
 * through the ingest route's lock, its Apify gate and its SSRF-checked fetch, while a skip records
 * a decision and starts nothing. No brand kit is created, no source is read, no cost is incurred.
 *
 * It exists because "Try again" is not an answer when the source cannot be read at all, and a row
 * that can never become terminal blocks go-live for good.
 */
export function useBoardSkip(workspaceId: string) {
  const router = useRouter()

  return useCallback(
    async (rowId: BoardRow['id'], skip: boolean) => {
      try {
        const res = await fetch(`/api/clients/${workspaceId}/onboarding/skip`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ row: rowId, skip }),
        })
        const body = (await res.json().catch(() => ({}))) as { error?: string; detail?: string }
        if (!res.ok) {
          toast.error(body.detail ?? body.error ?? 'Could not save that.')
          return
        }

        toast.success(
          skip
            ? 'Skipped. This client can go live without it.'
            : 'Back on the list. Start the read when you are ready.',
        )
        router.refresh()
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Could not save that.')
      }
    },
    [workspaceId, router],
  )
}
