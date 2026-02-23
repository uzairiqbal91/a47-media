'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'

const POLL_INTERVAL_MS = 5000
const POLL_TIMEOUT_MS = 180000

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

  // Polling loop
  useEffect(() => {
    if (imagePollingState !== 'polling') return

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
          }
        }
      } catch (err) {
        console.error('[useImagePolling] Poll exception:', err)
      }
    }

    pollForImages()
    pollingRef.current = setInterval(pollForImages, POLL_INTERVAL_MS)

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
      if (pollingRef.current) clearInterval(pollingRef.current)
      if (elapsedRef.current) clearInterval(elapsedRef.current)
    }
  }, [imagePollingState])

  // Cleanup when state changes away from 'polling'
  useEffect(() => {
    if (imagePollingState !== 'polling') {
      if (pollingRef.current) { clearInterval(pollingRef.current); pollingRef.current = null }
      if (elapsedRef.current) { clearInterval(elapsedRef.current); elapsedRef.current = null }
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
