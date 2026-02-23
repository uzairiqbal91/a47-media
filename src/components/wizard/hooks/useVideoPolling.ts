'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { createClient } from '@/lib/supabase/client'

const VIDEO_POLL_INTERVAL_MS = 8000
const VIDEO_POLL_TIMEOUT_MS = 1800000 // 30 minutes

export type VideoPollingState = 'idle' | 'polling' | 'ready' | 'failed'

interface UseVideoPollingOptions {
  runId: string | null
}

interface UseVideoPollingReturn {
  videoPollingState: VideoPollingState
  setVideoPollingState: (state: VideoPollingState) => void
  videoUrl: string | null
  setVideoUrl: (url: string | null) => void
  videoProgress: number
  videoStage: string
  videoPollingElapsed: number
  setVideoPollingElapsed: (elapsed: number) => void
  startPolling: () => void
}

export function useVideoPolling({ runId }: UseVideoPollingOptions): UseVideoPollingReturn {
  const [videoPollingState, setVideoPollingState] = useState<VideoPollingState>('idle')
  const [videoUrl, setVideoUrl] = useState<string | null>(null)
  const [videoProgress, setVideoProgress] = useState(0)
  const [videoStage, setVideoStage] = useState('')
  const [videoPollingElapsed, setVideoPollingElapsed] = useState(0)
  const videoPollingRef = useRef<NodeJS.Timeout | null>(null)
  const videoElapsedRef = useRef<NodeJS.Timeout | null>(null)

  const activeRunIdRef = useRef(runId)
  useEffect(() => { activeRunIdRef.current = runId }, [runId])

  const startPolling = useCallback(() => {
    setVideoPollingElapsed(0)
    setVideoPollingState('polling')
  }, [])

  // Polling loop
  useEffect(() => {
    if (videoPollingState !== 'polling') return

    const pollForVideo = async () => {
      const currentRunId = activeRunIdRef.current
      if (!currentRunId) return
      try {
        const supabase = createClient()
        const { data, error } = await supabase
          .from('content_outputs')
          .select('video_status, video_url, video_progress, video_stage')
          .eq('run_id', currentRunId)
          .eq('is_current', true)
          .limit(1)
          .maybeSingle()

        if (error) {
          console.error('[useVideoPolling] Poll error:', error.message)
          return
        }

        if (data) {
          setVideoProgress(data.video_progress || 0)
          setVideoStage(data.video_stage || '')

          if (data.video_status === 'completed' && data.video_url) {
            setVideoUrl(data.video_url)
            setVideoPollingState('ready')
          } else if (data.video_status === 'failed') {
            setVideoPollingState('failed')
          }
        }
      } catch (err) {
        console.error('[useVideoPolling] Poll exception:', err)
      }
    }

    pollForVideo()
    videoPollingRef.current = setInterval(pollForVideo, VIDEO_POLL_INTERVAL_MS)

    videoElapsedRef.current = setInterval(() => {
      setVideoPollingElapsed(prev => {
        const next = prev + 1000
        if (next >= VIDEO_POLL_TIMEOUT_MS) {
          setVideoPollingState('failed')
        }
        return next
      })
    }, 1000)

    return () => {
      if (videoPollingRef.current) clearInterval(videoPollingRef.current)
      if (videoElapsedRef.current) clearInterval(videoElapsedRef.current)
    }
  }, [videoPollingState])

  // Cleanup when state changes away from 'polling'
  useEffect(() => {
    if (videoPollingState !== 'polling') {
      if (videoPollingRef.current) { clearInterval(videoPollingRef.current); videoPollingRef.current = null }
      if (videoElapsedRef.current) { clearInterval(videoElapsedRef.current); videoElapsedRef.current = null }
    }
  }, [videoPollingState])

  return {
    videoPollingState,
    setVideoPollingState,
    videoUrl,
    setVideoUrl,
    videoProgress,
    videoStage,
    videoPollingElapsed,
    setVideoPollingElapsed,
    startPolling,
  }
}
