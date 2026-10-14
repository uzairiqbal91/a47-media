'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

const POLL_MS = 20_000

/** ENG-1262 — the capacity numbers are server-rendered; re-render them while the tab is visible. */
export function CapacityAutoRefresh() {
  const router = useRouter()
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh()
    }, POLL_MS)
    return () => clearInterval(id)
  }, [router])
  return null
}
