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
  youtubeUploadStatus: string | null
  youtubeVideoId: string | null
  youtubeUrl: string | null
  tiktokUploadStatus: string | null
  tiktokVideoId: string | null
  tiktokUrl: string | null
  facebookUploadStatus: string | null
  facebookVideoId: string | null
  facebookUrl: string | null
}

export function useVideoPolling({ runId }: UseVideoPollingOptions): UseVideoPollingReturn {
  const [videoPollingState, setVideoPollingState] = useState<VideoPollingState>('idle')
  const [videoUrl, setVideoUrl] = useState<string | null>(null)
  const [videoProgress, setVideoProgress] = useState(0)
  const [videoStage, setVideoStage] = useState('')
  const [videoPollingElapsed, setVideoPollingElapsed] = useState(0)
  const videoPollingRef = useRef<NodeJS.Timeout | null>(null)
  const videoElapsedRef = useRef<NodeJS.Timeout | null>(null)
  const [youtubeUploadStatus, setYoutubeUploadStatus] = useState<string | null>(null)
  const [youtubeVideoId, setYoutubeVideoId] = useState<string | null>(null)
  const [youtubeUrl, setYoutubeUrl] = useState<string | null>(null)
  const [tiktokUploadStatus, setTiktokUploadStatus] = useState<string | null>(null)
  const [tiktokVideoId, setTiktokVideoId] = useState<string | null>(null)
  const [tiktokUrl, setTiktokUrl] = useState<string | null>(null)
  const [facebookUploadStatus, setFacebookUploadStatus] = useState<string | null>(null)
  const [facebookVideoId, setFacebookVideoId] = useState<string | null>(null)
  const [facebookUrl, setFacebookUrl] = useState<string | null>(null)

  const activeRunIdRef = useRef(runId)
  useEffect(() => { activeRunIdRef.current = runId }, [runId])

  const startPolling = useCallback(() => {
    setVideoPollingElapsed(0)
    setVideoPollingState('polling')
  }, [])

  // Polling loop — uses setTimeout chains to prevent overlapping polls
  useEffect(() => {
    if (videoPollingState !== 'polling') return

    let cancelled = false

    const pollForVideo = async () => {
      const currentRunId = activeRunIdRef.current
      if (!currentRunId) return
      try {
        const supabase = createClient()
        const { data, error } = await supabase
          .from('content_outputs')
          .select('video_status, video_url, video_progress, video_stage, youtube_upload_status, youtube_video_id, youtube_url, tiktok_upload_status, tiktok_video_id, tiktok_url, facebook_upload_status, facebook_video_id, facebook_url')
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
          setYoutubeUploadStatus(data.youtube_upload_status || null)
          setYoutubeVideoId(data.youtube_video_id || null)
          setYoutubeUrl(data.youtube_url || null)
          setTiktokUploadStatus(data.tiktok_upload_status || null)
          setTiktokVideoId(data.tiktok_video_id || null)
          setTiktokUrl(data.tiktok_url || null)
          setFacebookUploadStatus(data.facebook_upload_status || null)
          setFacebookVideoId(data.facebook_video_id || null)
          setFacebookUrl(data.facebook_url || null)

          if (data.video_status === 'completed' && data.video_url) {
            setVideoUrl(data.video_url)
            setVideoPollingState('ready')
            return // stop scheduling
          } else if (data.video_status === 'failed') {
            setVideoPollingState('failed')
            return // stop scheduling
          }
        }
      } catch (err) {
        console.error('[useVideoPolling] Poll exception:', err)
      }

      // Schedule next poll only after current completes
      if (!cancelled) {
        videoPollingRef.current = setTimeout(pollForVideo, VIDEO_POLL_INTERVAL_MS)
      }
    }

    // Start first poll immediately
    pollForVideo()

    // Elapsed timer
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
      cancelled = true
      if (videoPollingRef.current) clearTimeout(videoPollingRef.current)
      if (videoElapsedRef.current) clearInterval(videoElapsedRef.current)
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
    youtubeUploadStatus,
    youtubeVideoId,
    youtubeUrl,
    tiktokUploadStatus,
    tiktokVideoId,
    tiktokUrl,
    facebookUploadStatus,
    facebookVideoId,
    facebookUrl,
  }
}
