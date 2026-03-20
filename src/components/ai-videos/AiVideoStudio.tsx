'use client'

import { useState, useRef, useEffect } from 'react'
import { toast } from 'sonner'
import { AnimatePresence } from 'motion/react'
import { VideoGeneratorForm, type VideoGeneratorFormHandle } from './VideoGeneratorForm'
import { VideoHistoryList } from './VideoHistoryList'
import { VideoRefinementChat } from './VideoRefinementChat'
import type { AiVideoGeneration, ModelId } from '@/lib/ai/ai-video-models'

export interface SubmitFormData {
  prompt: string
  negativePrompt?: string
  model: ModelId
  options: Record<string, unknown>
}

interface SubmitMetadata {
  parentVideoId?: string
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
  maxConcurrent: number
}

export function AiVideoStudio({ initialVideos, maxConcurrent }: AiVideoStudioProps) {
  const [videos, setVideos] = useState<AiVideoGeneration[]>(initialVideos)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [retryData, setRetryData] = useState<Partial<SubmitFormData> | null>(null)
  const [isRefining, setIsRefining] = useState(false)
  const [refinementVideo, setRefinementVideo] = useState<AiVideoGeneration | null>(null)

  // Derive available slots from local video state — always in sync
  const activeJobCount = videos.filter(v => ['pending', 'processing', 'downloading'].includes(v.status)).length
  const availableSlots = Math.max(0, maxConcurrent - activeJobCount)

  // Map of id → AbortController — supports multiple concurrent polling jobs
  const abortMapRef = useRef<Map<string, AbortController>>(new Map())
  // Ref to form handle for focusing prompt textarea on retry
  const formRef = useRef<VideoGeneratorFormHandle>(null)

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
    const inProgress = initialVideos.filter(v => ['pending', 'processing', 'downloading'].includes(v.status))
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

  async function handleSubmit(formData: SubmitFormData, meta?: SubmitMetadata) {
    if (isSubmitting) return
    setIsSubmitting(true)
    setRetryData(null)

    try {
      const res = await fetch('/api/ai-videos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...formData,
          ...(meta?.parentVideoId && { parentVideoId: meta.parentVideoId }),
        }),
      })

      if (res.status === 402) {
        const { error, required } = await res.json()
        toast.error(error ?? 'Insufficient credits', {
          description: required ? `This generation requires ${required} credits.` : undefined,
        })
        return
      }

      if (res.status === 429) {
        const { error } = await res.json().catch(() => ({ error: 'Too many requests' }))
        toast.error(error ?? 'Too many requests', {
          description: 'Check your active videos in the gallery above.',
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

      // Optimistic update — prepend shimmer rows for all videos in a single state update
      const now = new Date().toISOString()
      const optimisticVideos: AiVideoGeneration[] = ids.map(id => ({
        id,
        publisher_id: '',
        status: 'processing' as const,
        prompt: formData.prompt,
        negative_prompt: formData.negativePrompt || null,
        model: formData.model,
        options: formData.options,
        created_at: now,
        updated_at: now,
        credit_cost: 0,
        credits_refunded: false,
        storage_provider: 'supabase',
      }))
      setVideos(prev => [...optimisticVideos, ...prev])
      ids.forEach(id => pollJob(id))
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleDelete(id: string) {
    const video = videos.find(v => v.id === id)
    const wasInProgress = video && ['pending', 'processing', 'downloading'].includes(video.status)

    const res = await fetch(`/api/ai-videos/${id}`, { method: 'DELETE' })
    if (res.ok) {
      // Abort any ongoing polling for this job
      const controller = abortMapRef.current.get(id)
      if (controller) controller.abort()

      if (wasInProgress) {
        // Soft-cancel: keep row visible with cancelled status
        setVideos(prev => prev.map(v =>
          v.id === id ? { ...v, status: 'cancelled', credits_refunded: true } : v
        ))
      } else {
        // Hard-delete: remove from list
        setVideos(prev => prev.filter(v => v.id !== id))
      }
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
    // Focus the prompt textarea in the left panel (no window.scrollTo in split layout)
    setTimeout(() => formRef.current?.focusPrompt(), 50)
  }

  function handleRefine(video: AiVideoGeneration) {
    setRefinementVideo(video)
    setIsRefining(true)
  }

  function handleSubmitRefined(video: AiVideoGeneration, prompt: string, options: Record<string, unknown>) {
    setIsSubmitting(true)
    handleSubmit(
      { prompt, model: video.model, options },
      { parentVideoId: video.id }
    )
  }

  function handleRefineComplete(prompt: string, options: Record<string, unknown>, action: 'prefill' | 'generate') {
    if (!refinementVideo) return

    if (action === 'prefill') {
      setRetryData({ prompt, options, model: refinementVideo.model })
      setIsRefining(false)
      setRefinementVideo(null)
      setTimeout(() => formRef.current?.focusPrompt(), 50)
    } else {
      setIsSubmitting(true)
      handleSubmit(
        { prompt, model: refinementVideo.model, options },
        { parentVideoId: refinementVideo.id }
      )
      setIsRefining(false)
      setRefinementVideo(null)
    }
  }

  function handleRefineBack() {
    setIsRefining(false)
    setRefinementVideo(null)
  }

  return (
    <div className="flex flex-col h-[calc(100vh-80px)] -mx-4 lg:-mx-8 -my-8 bg-background text-foreground relative">
      {/* Gallery header */}
      <div className="px-4 lg:px-6 py-3 flex items-center gap-2 sticky top-0 bg-background/95 backdrop-blur-sm z-10 border-b border-border">
        <h2 className="text-sm font-semibold text-foreground font-['Saira_Semi_Condensed',sans-serif]">
          My Videos
        </h2>
        {videos.length > 0 && (
          <span className="text-xs text-muted-foreground">
            ({videos.length})
          </span>
        )}
      </div>

      {/* Scrollable video gallery */}
      <div className="flex-1 overflow-y-auto px-4 lg:px-6 py-4">
        <VideoHistoryList
          videos={videos}
          onDelete={handleDelete}
          onRetry={handleRetry}
          onRefine={handleRefine}
          onSubmitRefined={handleSubmitRefined}
          availableSlots={availableSlots}
        />
      </div>

      {/* Floating prompt bar at bottom */}
      <div style={{ display: isRefining ? 'none' : 'block' }}>
        <div className="sticky bottom-0 z-20 px-4 lg:px-6 pb-[env(safe-area-inset-bottom)]">
          <div className="mx-auto max-w-4xl bg-card/80 backdrop-blur-xl border border-border rounded-t-2xl shadow-lg p-4">
            <VideoGeneratorForm
              ref={formRef}
              onSubmit={handleSubmit}
              isSubmitting={isSubmitting}
              prefillData={retryData}
              availableSlots={availableSlots}
            />
          </div>
        </div>
      </div>

      {/* Refinement chat — floating panel overlay */}
      <AnimatePresence>
        {isRefining && refinementVideo && (
          <VideoRefinementChat
            video={refinementVideo}
            onComplete={handleRefineComplete}
            onBack={handleRefineBack}
            availableSlots={availableSlots}
          />
        )}
      </AnimatePresence>
    </div>
  )
}
