'use client'

import { useState, useEffect, useRef } from 'react'
import { createClient } from '@/lib/supabase/client'

const POLL_INTERVAL_MS = 15_000
const POLL_TIMEOUT_MS = 120_000

const SUPABASE_HOST = process.env.NEXT_PUBLIC_SUPABASE_URL || ''

/**
 * Returns true if the video URL is ready for client-side frame capture (CORS-safe).
 *
 * Ready when:
 * - reupload_status is NULL (old video, URL is already Supabase)
 * - reupload_status is 'completed' (reupload finished)
 * - video_url contains the Supabase hostname (belt-and-suspenders)
 */
function isFrameCaptureReady(reuploadStatus: string | null | undefined, videoUrl: string | null | undefined): boolean {
  if (reuploadStatus === null || reuploadStatus === undefined) return true
  if (reuploadStatus === 'completed') return true
  if (SUPABASE_HOST && videoUrl?.includes(SUPABASE_HOST)) return true
  return false
}

interface ReuploadStatusResult {
  /** True when frame capture is safe (Supabase URL available) */
  isReady: boolean
  /** True while actively polling for reupload completion */
  isPolling: boolean
  /** True if polling timed out without reupload completing */
  timedOut: boolean
}

/**
 * Polls reupload_status for a video until it's ready for frame capture.
 * Returns immediately if already ready (NULL, completed, or Supabase URL).
 * Polls every 15s, times out after 2 minutes.
 */
export function useReuploadStatus(
  videoId: string,
  videoUrl: string | null | undefined,
  reuploadStatus: string | null | undefined,
): ReuploadStatusResult {
  const alreadyReady = isFrameCaptureReady(reuploadStatus, videoUrl)

  const [isReady, setIsReady] = useState(alreadyReady)
  const [isPolling, setIsPolling] = useState(!alreadyReady)
  const [timedOut, setTimedOut] = useState(false)
  const cleanupRef = useRef(false)

  useEffect(() => {
    if (alreadyReady) {
      setIsReady(true)
      setIsPolling(false)
      return
    }

    cleanupRef.current = false
    setIsPolling(true)
    setTimedOut(false)

    const supabase = createClient()
    const startTime = Date.now()

    const interval = setInterval(async () => {
      if (cleanupRef.current) return

      // Check timeout
      if (Date.now() - startTime > POLL_TIMEOUT_MS) {
        setIsPolling(false)
        setTimedOut(true)
        clearInterval(interval)
        return
      }

      const { data } = await supabase
        .from('ai_video_generations')
        .select('reupload_status, video_url')
        .eq('id', videoId)
        .single()

      if (cleanupRef.current) return

      if (data && isFrameCaptureReady(data.reupload_status, data.video_url)) {
        setIsReady(true)
        setIsPolling(false)
        clearInterval(interval)
      }
    }, POLL_INTERVAL_MS)

    return () => {
      cleanupRef.current = true
      clearInterval(interval)
    }
  }, [videoId, alreadyReady])

  return { isReady, isPolling, timedOut }
}
