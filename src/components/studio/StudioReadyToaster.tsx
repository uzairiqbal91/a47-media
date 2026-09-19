'use client'

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { studioApi } from './api'

const POLL_MS = 30_000

/**
 * Lives in the Mission Control shell (ENG-721): a person who left Studio still hears when a
 * result lands. Polls the cheap overview and toasts when their unseen-ready count goes up.
 */
export function StudioReadyToaster({ initialCount }: { initialCount: number }) {
  const router = useRouter()
  const lastRef = useRef(initialCount)

  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = async () => {
      try {
        const ov = await studioApi.overview()
        if (cancelled) return
        if (ov.newReadyCount > lastRef.current) {
          const n = ov.newReadyCount - lastRef.current
          toast.success(n === 1 ? 'Your Studio result is ready' : `${n} Studio results are ready`, {
            action: { label: 'View', onClick: () => router.push('/mission-control/studio?view=gallery') },
          })
        }
        lastRef.current = ov.newReadyCount
      } catch {
        // A failed poll is silent; the next one will tell.
      } finally {
        if (!cancelled) timer = setTimeout(tick, POLL_MS)
      }
    }
    timer = setTimeout(tick, POLL_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [router])

  return null
}
