'use client'

import { useState, useRef, useEffect } from 'react'
import { toast } from 'sonner'
import { VideoGeneratorForm } from './VideoGeneratorForm'
import { VideoLibraryGrid } from './VideoLibraryGrid'
import { VideoPreview } from './VideoPreview'
import type { AiVideoGeneration, ModelId, SeedanceResolution } from '@/lib/ai/ai-video-models'
import { calculateVideoCreditCost } from '@/lib/ai/ai-video-models'

export interface SubmitFormData {
  prompt: string
  negativePrompt?: string
  model: ModelId
  options: Record<string, unknown>
}

// Cancellable sleep — clears timer on AbortSignal abort
function cancellableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const id = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => {
      clearTimeout(id)
      reject(new DOMException('Aborted', 'AbortError'))
    }, { once: true })
  })
}

interface AiVideoStudioProps {
  initialVideos: AiVideoGeneration[]
}

export function AiVideoStudio({ initialVideos }: AiVideoStudioProps) {
  const [videos, setVideos] = useState<AiVideoGeneration[]>(initialVideos)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [retryData, setRetryData] = useState<Partial<SubmitFormData> | null>(null)
  const [previewVideo, setPreviewVideo] = useState<AiVideoGeneration | null>(null)

  // Map of id → AbortController — supports multiple concurrent polling jobs
  const abortMapRef = useRef<Map<string, AbortController>>(new Map())

  async function pollJob(id: string) {
    const controller = new AbortController()
    abortMapRef.current.set(id, controller)
    const { signal } = controller
    let attempts = 0
    const maxAttempts = 30   // 30 × 60s = 30 min timeout (webhook handles fast path)

    try {
      while (attempts < maxAttempts) {
        if (signal.aborted) break

        try {
          const res = await fetch(`/api/ai-videos/${id}`, { signal })

          if (res.status === 401) {
            toast.error('Session expired. Please log in again.')
            break
          }

          if (res.ok) {
            const video: AiVideoGeneration = await res.json()
            setVideos(prev => prev.map(v => v.id === id ? video : v))
            if (video.status === 'completed' && video.video_url) {
              setPreviewVideo(video)
            }
            if (['completed', 'failed', 'cancelled'].includes(video.status)) break
          }
        } catch (err) {
          if ((err as Error).name === 'AbortError') break
          // Transient network error — continue polling
        }

        attempts++
        if (attempts < maxAttempts) {
          await cancellableSleep(60_000, signal)
        }
      }

      // Timeout — mark as failed in local state
      if (attempts >= maxAttempts) {
        setVideos(prev => prev.map(v =>
          v.id === id
            ? { ...v, status: 'failed' as const, error_message: 'Generation timed out after 30 minutes' }
            : v
        ))
      }
    } finally {
      abortMapRef.current.delete(id)
    }
  }

  // Resume polling for any in-progress videos on mount (handles page refresh)
  useEffect(() => {
    const inProgress = initialVideos.filter(v => ['pending', 'processing'].includes(v.status))
    inProgress.forEach(v => {
      if (!abortMapRef.current.has(v.id)) {
        pollJob(v.id)
      }
    })

    return () => {
      // Abort all polling loops on unmount
      abortMapRef.current.forEach(controller => controller.abort())
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handleSubmit(formData: SubmitFormData) {
    if (isSubmitting) return
    setIsSubmitting(true)
    setRetryData(null)

    try {
      const res = await fetch('/api/ai-videos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(formData),
      })

      if (res.status === 402) {
        const { error, required } = await res.json()
        toast.error(error ?? 'Insufficient credits', {
          description: required ? `This generation requires ${required} credits.` : undefined,
        })
        return
      }

      if (!res.ok) {
        const { error } = await res.json().catch(() => ({ error: 'Unknown error' }))
        toast.error(error ?? 'Failed to start generation')
        return
      }

      const body = await res.json()
      // API returns { ids: string[] } for quantity>=1; accept legacy { id: string } too
      const ids: string[] = body.ids ?? (body.id ? [body.id] : [])

      // Calculate per-video credit cost from form options
      const duration = Number(formData.options.duration ?? 5)
      const resStr = String(formData.options.resolution ?? '720p')
      const resolution = (['720p', '1080p'].includes(resStr) ? resStr : '720p') as SeedanceResolution
      const perVideoCost = calculateVideoCreditCost(duration, resolution)

      // Optimistic update — prepend shimmer cards for all videos in a single state update
      const now = new Date().toISOString()
      const optimisticVideos: AiVideoGeneration[] = ids.map(id => ({
        id,
        publisher_id: '',
        status: 'processing' as const,
        prompt: formData.prompt,
        negative_prompt: formData.negativePrompt || null,
        model: formData.model,
        options: formData.options,
        credit_cost: perVideoCost,
        credits_refunded: false,
        created_at: now,
        updated_at: now,
      }))
      setVideos(prev => [...optimisticVideos, ...prev])
      ids.forEach(id => pollJob(id))
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleDelete(id: string) {
    const res = await fetch(`/api/ai-videos/${id}`, { method: 'DELETE' })
    if (res.ok) {
      // Abort any ongoing polling for this job
      const controller = abortMapRef.current.get(id)
      if (controller) controller.abort()
      setVideos(prev => prev.filter(v => v.id !== id))
    } else {
      toast.error('Failed to delete video')
    }
  }

  function handleRetry(video: AiVideoGeneration) {
    setRetryData({
      prompt: video.prompt,
      negativePrompt: video.negative_prompt ?? undefined,
      model: video.model,
      options: video.options,
    })
    // Scroll to top of page to show the form
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <div className="border-b border-border bg-background/95 backdrop-blur sticky top-0 z-10">
        <div className="max-w-6xl mx-auto px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-primary/10">
              <svg className="h-5 w-5 text-primary" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d="M15 10l4.553-2.069A1 1 0 0121 8.82v6.36a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" />
              </svg>
            </div>
            <div>
              <h1 className="text-lg font-semibold text-foreground">AI Videos</h1>
              <p className="text-xs text-muted-foreground">Generate short videos from a text prompt</p>
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-6xl mx-auto px-6 py-8 space-y-10">
        {/* Generator Panel */}
        <VideoGeneratorForm
          onSubmit={handleSubmit}
          isSubmitting={isSubmitting}
          prefillData={retryData}
        />

        {/* Live Preview */}
        {previewVideo && previewVideo.video_url && (
          <VideoPreview
            video={previewVideo}
            onClose={() => setPreviewVideo(null)}
            onDelete={async () => {
              await handleDelete(previewVideo.id)
              setPreviewVideo(null)
            }}
            onRetry={() => {
              handleRetry(previewVideo)
              setPreviewVideo(null)
            }}
          />
        )}

        {/* Video Library */}
        <div>
          <h2 className="text-base font-semibold text-foreground mb-4">
            My Videos
            {videos.length > 0 && (
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                ({videos.length})
              </span>
            )}
          </h2>
          <VideoLibraryGrid
            videos={videos}
            onDelete={handleDelete}
            onRetry={handleRetry}
            onSelect={(video) => {
              if (video.status === 'completed' && video.video_url) {
                setPreviewVideo(video)
                window.scrollTo({ top: 0, behavior: 'smooth' })
              }
            }}
          />
        </div>
      </div>
    </div>
  )
}
