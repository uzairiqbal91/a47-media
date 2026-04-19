'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'

const POLL_INTERVAL_MS = 5000
const POLL_TIMEOUT_MS = 300000 // 5 min — matches render-figma-slides maxDuration

export type ImagePollingState = 'idle' | 'polling' | 'ready' | 'timeout'

interface UseImagePollingOptions {
  runId: string | null
  expectedSlideCount: number
}

interface UseImagePollingReturn {
  imagePollingState: ImagePollingState
  setImagePollingState: (state: ImagePollingState) => void
  generatedImageUrls: string[] | null
  setGeneratedImageUrls: (urls: string[] | null) => void
  pollingElapsed: number
  setPollingElapsed: (elapsed: number) => void
  startPolling: () => void
}

export function useImagePolling({ runId, expectedSlideCount }: UseImagePollingOptions): UseImagePollingReturn {
  const [imagePollingState, setImagePollingState] = useState<ImagePollingState>('idle')
  const [generatedImageUrls, setGeneratedImageUrls] = useState<string[] | null>(null)
  const [pollingElapsed, setPollingElapsed] = useState(0)
  const pollingRef = useRef<NodeJS.Timeout | null>(null)
  const elapsedRef = useRef<NodeJS.Timeout | null>(null)

  // Refs to avoid stale closures
  const activeRunIdRef = useRef(runId)
  useEffect(() => { activeRunIdRef.current = runId }, [runId])

  const expectedSlideCountRef = useRef(expectedSlideCount)
  useEffect(() => { expectedSlideCountRef.current = expectedSlideCount }, [expectedSlideCount])

  const startPolling = useCallback(() => {
    setPollingElapsed(0)
    setImagePollingState('polling')
  }, [])

  // Polling loop — uses setTimeout chains to prevent overlapping polls
  useEffect(() => {
    if (imagePollingState !== 'polling') return

    let cancelled = false

    const pollForImages = async () => {
      const currentRunId = activeRunIdRef.current
      if (!currentRunId) return
      try {
        const supabase = createClient()
        const { data, error } = await supabase
          .from('content_outputs')
          .select('generated_image_urls')
          .eq('run_id', currentRunId)
          .eq('is_current', true)
          .limit(1)
          .maybeSingle()

        if (error) {
          console.error('[useImagePolling] Poll error:', error.message)
          return
        }

        if (data?.generated_image_urls && Array.isArray(data.generated_image_urls) && data.generated_image_urls.length > 0) {
          const urls = data.generated_image_urls
          const expected = expectedSlideCountRef.current
          console.log('[useImagePolling] Images arrived:', urls.length, 'of', expected)
          setGeneratedImageUrls(urls)

          if (urls.length >= expected && expected > 0) {
            setImagePollingState('ready')
            return // stop scheduling
          }
        }
      } catch (err) {
        console.error('[useImagePolling] Poll exception:', err)
      }

      // Schedule next poll only after current completes
      if (!cancelled) {
        pollingRef.current = setTimeout(pollForImages, POLL_INTERVAL_MS)
      }
    }

    // Start first poll immediately
    pollForImages()

    // Elapsed timer
    elapsedRef.current = setInterval(() => {
      setPollingElapsed(prev => {
        const next = prev + 1000
        if (next >= POLL_TIMEOUT_MS) {
          setImagePollingState('timeout')
        }
        return next
      })
    }, 1000)

    return () => {
      cancelled = true
      if (pollingRef.current) clearTimeout(pollingRef.current)
      if (elapsedRef.current) clearInterval(elapsedRef.current)
    }
  }, [imagePollingState])

  return {
    imagePollingState,
    setImagePollingState,
    generatedImageUrls,
    setGeneratedImageUrls,
    pollingElapsed,
    setPollingElapsed,
    startPolling,
  }
}
