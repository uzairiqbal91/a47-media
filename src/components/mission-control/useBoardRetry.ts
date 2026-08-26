'use client'

import { useCallback } from 'react'
import { toast } from 'sonner'
import { useRouter } from 'next/navigation'

import { ensureBrandKitId } from '@/components/workspace/ensure-brand-kit'
import type { BoardRow } from '@/lib/clients/onboarding-board'

/**
 * ENG-421 U6 (R8) — what the board's "Try again" / "Start it" button actually does.
 *
 * The board renders that button only when a handler is supplied, and for one release no production
 * mount supplied one: every failed row was a dead end, and because a failed row also keeps the
 * board from completing, a single failed step blocked go-live permanently. This is the handler.
 *
 * ─── Two shapes of restart ───
 *
 * Most rows are a server-side re-enqueue and the route does the whole job. A SOURCE read is
 * different: the ingest endpoint owns the advisory lock, the run row, the Apify gate and the
 * SSRF-checked fetch, and `ensureBrandKitId` owns kit creation — so the route hands back the
 * source ref (which the browser must not invent) and the read starts through those two owners,
 * exactly as the intake does it.
 */
export function useBoardRetry(workspaceId: string) {
  const router = useRouter()

  return useCallback(
    async (rowId: BoardRow['id']) => {
      try {
        const res = await fetch(`/api/clients/${workspaceId}/onboarding/retry`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ row: rowId }),
        })
        const body = (await res.json().catch(() => ({}))) as {
          error?: string
          detail?: string
          ingest?: { sourceType: 'website' | 'instagram'; sourceRef: string }
        }
        if (!res.ok) {
          toast.error(body.detail ?? body.error ?? 'Could not start that again.')
          return
        }

        if (body.ingest) {
          const kitId = await ensureBrandKitId(workspaceId)
          if (!kitId) {
            toast.error('Could not prepare this client’s brand kit.')
            return
          }
          const kicked = await fetch(`/api/brand-kits/${kitId}/ingest`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sourceType: body.ingest.sourceType,
              sourceRef: body.ingest.sourceRef,
            }),
          })
          if (!kicked.ok) {
            const kickedBody = (await kicked.json().catch(() => ({}))) as { error?: string }
            toast.error(kickedBody.error ?? 'Could not start that read.')
            return
          }
        }

        toast.success('Started. The board will show it in a moment.')
        router.refresh()
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Could not start that again.')
      }
    },
    [workspaceId, router],
  )
}
