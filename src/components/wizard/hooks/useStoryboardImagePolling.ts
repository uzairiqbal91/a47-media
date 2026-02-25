'use client'

import { useState, useEffect, useRef, useCallback } from 'react'

const POLL_INTERVAL_MS = 4000
const POLL_TIMEOUT_MS = 300000 // 5 minutes max (many images)

interface UseStoryboardImagePollingOptions {
  runId: string | null
  expectedCount: number
  isVideoFormat: boolean
}

interface UseStoryboardImagePollingReturn {
  images: Record<string, string>
  isPolling: boolean
  startPolling: () => void
}

/**
 * Polls GET /api/runs/[id]/storyboard/images for progressive image URLs.
 * Stops when all expected images arrive or timeout.
 */
export function useStoryboardImagePolling({
  runId,
  expectedCount,
  isVideoFormat,
}: UseStoryboardImagePollingOptions): UseStoryboardImagePollingReturn {
  const [images, setImages] = useState<Record<string, string>>({})
  const [isPolling, setIsPolling] = useState(false)
  const activeRunIdRef = useRef(runId)

  useEffect(() => { activeRunIdRef.current = runId }, [runId])

  const startPolling = useCallback(() => {
    if (!isVideoFormat || !runId) return
    setIsPolling(true)
  }, [isVideoFormat, runId])

  useEffect(() => {
    if (!isPolling || !activeRunIdRef.current) return

    let cancelled = false
    let elapsed = 0

    const poll = async () => {
      const currentRunId = activeRunIdRef.current
      if (!currentRunId) return

      try {
        const res = await fetch(`/api/runs/${currentRunId}/storyboard/images`)
        if (!res.ok) return

        const data = await res.json()
        if (data.images && !cancelled) {
          setImages(data.images)

          // Stop if all expected images are present
          const count = Object.keys(data.images).length
          if (count >= expectedCount && expectedCount > 0) {
            setIsPolling(false)
            return
          }
        }
      } catch (err) {
        console.error('[useStoryboardImagePolling] Poll error:', err)
      }

      elapsed += POLL_INTERVAL_MS
      if (elapsed >= POLL_TIMEOUT_MS) {
        setIsPolling(false)
        return
      }

      if (!cancelled) {
        setTimeout(poll, POLL_INTERVAL_MS)
      }
    }

    // Initial delay before first poll
    const timeout = setTimeout(poll, POLL_INTERVAL_MS)

    return () => {
      cancelled = true
      clearTimeout(timeout)
    }
  }, [isPolling, expectedCount])

  return { images, isPolling, startPolling }
}
