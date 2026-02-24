'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'
import type { HeroImageMetadata } from '@/types/database'

const POLL_INTERVAL_MS = 5000
const POLL_TIMEOUT_MS = 120000

interface UseHeroImagePollingOptions {
  runId: string | null
}

interface UseHeroImagePollingReturn {
  heroImage: HeroImageMetadata | null
  setHeroImage: (img: HeroImageMetadata | null) => void
  startPolling: () => void
  isPolling: boolean
  regenerate: () => Promise<void>
  isRegenerating: boolean
}

export function useHeroImagePolling({ runId }: UseHeroImagePollingOptions): UseHeroImagePollingReturn {
  const [heroImage, setHeroImage] = useState<HeroImageMetadata | null>(null)
  const [isPolling, setIsPolling] = useState(false)
  const [isRegenerating, setIsRegenerating] = useState(false)
  const pollingRef = useRef<NodeJS.Timeout | null>(null)
  const elapsedRef = useRef<NodeJS.Timeout | null>(null)
  const activeRunIdRef = useRef(runId)

  useEffect(() => { activeRunIdRef.current = runId }, [runId])

  const startPolling = useCallback(() => {
    setIsPolling(true)
  }, [])

  // Polling loop
  useEffect(() => {
    if (!isPolling) return

    let cancelled = false
    let elapsed = 0

    const poll = async () => {
      const currentRunId = activeRunIdRef.current
      if (!currentRunId) return

      try {
        const supabase = createClient()
        const { data, error } = await supabase
          .from('content_outputs')
          .select('hero_image')
          .eq('run_id', currentRunId)
          .eq('is_current', true)
          .limit(1)
          .maybeSingle()

        if (error) {
          console.error('[useHeroImagePolling] Poll error:', error.message)
        } else if (data?.hero_image) {
          const img = data.hero_image as HeroImageMetadata
          setHeroImage(img)

          if (img.status === 'completed' || img.status === 'failed') {
            setIsPolling(false)
            return // stop scheduling
          }
        }
      } catch (err) {
        console.error('[useHeroImagePolling] Poll exception:', err)
      }

      if (!cancelled) {
        pollingRef.current = setTimeout(poll, POLL_INTERVAL_MS)
      }
    }

    // Start first poll immediately
    poll()

    // Timeout watchdog
    elapsedRef.current = setInterval(() => {
      elapsed += 1000
      if (elapsed >= POLL_TIMEOUT_MS) {
        setIsPolling(false)
        setHeroImage(prev => prev?.status === 'generating'
          ? { status: 'failed', error: 'Generation timed out' }
          : prev
        )
      }
    }, 1000)

    return () => {
      cancelled = true
      if (pollingRef.current) clearTimeout(pollingRef.current)
      if (elapsedRef.current) clearInterval(elapsedRef.current)
    }
  }, [isPolling])

  const regenerate = useCallback(async () => {
    const currentRunId = activeRunIdRef.current
    if (!currentRunId) return

    setIsRegenerating(true)
    setHeroImage({ status: 'generating' })

    try {
      const response = await fetch(`/api/runs/${currentRunId}/content/hero-image`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })

      if (!response.ok) {
        const err = await response.json().catch(() => ({}))
        throw new Error(err.error || 'Failed to regenerate')
      }

      // Start polling for the result
      setIsPolling(true)
    } catch (err) {
      console.error('[useHeroImagePolling] Regenerate error:', err)
      setHeroImage({ status: 'failed', error: err instanceof Error ? err.message : 'Regeneration failed' })
    } finally {
      setIsRegenerating(false)
    }
  }, [])

  return {
    heroImage,
    setHeroImage,
    startPolling,
    isPolling,
    regenerate,
    isRegenerating,
  }
}
