'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import type { PodcastEpisode } from '@/types/podcast'

const POLL_INTERVAL_MS = 5000
const POLL_TIMEOUT_MS = 180000 // 3 minutes

/**
 * Polls a podcast episode by ID until it reaches a terminal status.
 * Uses setTimeout chains (not setInterval) to prevent overlapping polls.
 */
export function usePodcastPolling(episodeId: string | null): {
  episode: PodcastEpisode | null
  isPolling: boolean
  error: string | null
} {
  const [episode, setEpisode] = useState<PodcastEpisode | null>(null)
  const [isPolling, setIsPolling] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const episodeRef = useRef(episode)
  const timeoutRef = useRef<NodeJS.Timeout | null>(null)
  const startTimeRef = useRef<number>(0)

  episodeRef.current = episode

  const poll = useCallback(async () => {
    if (!episodeId) return

    // Check timeout watchdog
    if (Date.now() - startTimeRef.current > POLL_TIMEOUT_MS) {
      setIsPolling(false)
      setError('Generation timed out. Please try again.')
      return
    }

    try {
      const res = await fetch(`/api/podcasts/${episodeId}`)
      if (!res.ok) {
        throw new Error(`Poll failed: ${res.status}`)
      }

      const data = await res.json()
      setEpisode(data)

      // Terminal states stop polling
      if (data.status === 'completed' || data.status === 'failed') {
        setIsPolling(false)
        if (data.status === 'failed') {
          setError(data.error_message || 'Podcast generation failed.')
        }
        return
      }

      // Schedule next poll
      timeoutRef.current = setTimeout(poll, POLL_INTERVAL_MS)
    } catch (err) {
      console.error('[PodcastPolling] Error:', err)
      // Retry on transient errors
      timeoutRef.current = setTimeout(poll, POLL_INTERVAL_MS)
    }
  }, [episodeId])

  useEffect(() => {
    if (!episodeId) {
      setEpisode(null)
      setIsPolling(false)
      setError(null)
      return
    }

    // Start polling
    setIsPolling(true)
    setError(null)
    startTimeRef.current = Date.now()
    poll()

    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current)
        timeoutRef.current = null
      }
    }
  }, [episodeId, poll])

  return { episode, isPolling, error }
}
