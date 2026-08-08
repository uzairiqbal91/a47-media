'use client'

import { useState, useRef, useEffect, useCallback } from 'react'
import { toast } from 'sonner'
import { Zap } from 'lucide-react'

import { VideoGeneratorForm, type VideoGeneratorFormHandle } from './VideoGeneratorForm'
import { VideoHistoryList } from './VideoHistoryList'
import { VideoRefinementChat } from './VideoRefinementChat'
import { FloatingProcessingIndicator } from '@/components/shared/FloatingProcessingIndicator'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import type { AiVideoGeneration, ModelId } from '@/lib/ai/ai-video-models'

export interface SubmitFormData {
  prompt: string
  negativePrompt?: string
  model: string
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
  initialHasMore?: boolean
  maxConcurrent: number
}

const creditFormatter = new Intl.NumberFormat(
  typeof navigator !== 'undefined' ? navigator.language : 'en-US'
)

export function AiVideoStudio({ initialVideos, initialHasMore = false, maxConcurrent }: AiVideoStudioProps) {
  const { balance: displayCredits } = useCreditBalance()
  const [videos, setVideos] = useState<AiVideoGeneration[]>(initialVideos)
  const [hasMore, setHasMore] = useState(initialHasMore)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [serverVideoCount, setServerVideoCount] = useState(initialVideos.length)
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
  const galleryRef = useRef<HTMLDivElement>(null)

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

  // Returns whether the job was ACCEPTED. The form clears its prompt and every upload only
  // on a true here — a rejection (402/429/413/any !ok) must leave the operator's inputs,
  // including multi-MB motion references, exactly where they were.
  async function handleSubmit(formData: SubmitFormData, meta?: SubmitMetadata): Promise<boolean> {
    if (isSubmitting) return false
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
        return false
      }

      if (res.status === 429) {
        const { error } = await res.json().catch(() => ({ error: 'Too many requests' }))
        toast.error(error ?? 'Too many requests', {
          description: 'Check your active videos in the gallery above.',
        })
        return false
      }

      if (res.status === 413) {
        toast.error('Upload too large', {
          description: 'One of your files exceeds the size limit. Compress or resize it and try again.',
        })
        return false
      }

      if (!res.ok) {
        const { error } = await res.json().catch(() => ({ error: 'Unknown error' }))
        toast.error(error ?? 'Failed to start generation')
        return false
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
      // Credit balance updates flow from the Realtime subscription on the credits row.
      return true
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

  const handleRetry = useCallback((video: AiVideoGeneration) => {
    setRetryData({
      prompt: video.prompt,
      negativePrompt: video.negative_prompt ?? undefined,
      model: video.model,
      options: video.options,
    })
    // Focus the prompt textarea in the left panel (no window.scrollTo in split layout)
    setTimeout(() => formRef.current?.focusPrompt(), 50)
  }, [])

  const handleRefine = useCallback((video: AiVideoGeneration) => {
    setRefinementVideo(video)
    setIsRefining(true)
  }, [])

  function handleSubmitRefined(video: AiVideoGeneration, prompt: string, options: Record<string, unknown>) {
    handleSubmit(
      { prompt, model: video.model, options },
      { parentVideoId: video.id }
    )
  }

  async function handleLoadMore() {
    if (isLoadingMore || !hasMore) return
    setIsLoadingMore(true)
    try {
      const res = await fetch(`/api/ai-videos?offset=${serverVideoCount}`)
      if (!res.ok) throw new Error('Failed to load more')
      const data = await res.json()
      const newVideos = (data.videos ?? []) as AiVideoGeneration[]
      // Deduplicate — new videos from submit may overlap with paginated results
      setVideos(prev => {
        const existingIds = new Set(prev.map(v => v.id))
        const unique = newVideos.filter(v => !existingIds.has(v.id))
        return [...prev, ...unique]
      })
      setHasMore(data.hasMore ?? false)
      setServerVideoCount(prev => prev + newVideos.length)
    } catch {
      toast.error('Failed to load more videos')
    } finally {
      setIsLoadingMore(false)
    }
  }

  function handleRefineComplete(prompt: string, options: Record<string, unknown>, action: 'prefill' | 'generate') {
    if (!refinementVideo) return

    if (action === 'prefill') {
      setRetryData({ prompt, options, model: refinementVideo.model })
      setIsRefining(false)
      setRefinementVideo(null)
      setTimeout(() => formRef.current?.focusPrompt(), 50)
    } else {
      handleSubmit(
        { prompt, model: refinementVideo.model, options },
        { parentVideoId: refinementVideo.id }
      )
      setIsRefining(false)
      setRefinementVideo(null)
    }
  }

  const handleRefineBack = useCallback(() => {
    setIsRefining(false)
    setRefinementVideo(null)
  }, [])

  return (
    <div className="flex h-[calc(100vh-80px)] bg-background text-foreground">
      {/* ── LEFT PANEL ── */}
      <div className="w-[380px] flex-shrink-0 border-r border-border flex flex-col bg-card">
        {isRefining && refinementVideo ? (
          <VideoRefinementChat
            video={refinementVideo}
            onComplete={handleRefineComplete}
            onBack={handleRefineBack}
            availableSlots={availableSlots}
          />
        ) : (
          <VideoGeneratorForm
            ref={formRef}
            onSubmit={handleSubmit}
            isSubmitting={isSubmitting}
            prefillData={retryData}
            availableSlots={availableSlots}
          />
        )}
      </div>

      {/* ── RIGHT GALLERY ── */}
      <div className="flex-1 flex flex-col min-w-0 relative">
        {/* Gallery header */}
        <div className="sticky top-0 z-10 px-6 py-4 border-b border-border bg-background/95 backdrop-blur-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <h2 className="text-lg font-semibold text-foreground font-display">
                My videos
              </h2>
              {videos.length > 0 && (
                <span className="text-xs text-muted-foreground bg-muted px-2 py-0.5 rounded-full">
                  {videos.length}
                </span>
              )}
            </div>
            <div
              className="flex items-center gap-1.5 text-sm text-muted-foreground"
              aria-label={displayCredits === null ? 'Credits loading' : `${displayCredits} credits`}
            >
              <Zap className="h-4 w-4 text-primary" />
              {displayCredits === null ? (
                <span className="inline-block h-4 w-10 rounded bg-muted animate-pulse" />
              ) : (
                <span className="font-medium text-foreground tabular-nums">
                  {creditFormatter.format(Math.max(0, displayCredits))}
                </span>
              )}
              <span>credits</span>
            </div>
          </div>
        </div>

        {/* Scrollable gallery */}
        <div ref={galleryRef} className="flex-1 overflow-y-auto px-6 py-5">
          <VideoHistoryList
            videos={videos}
            onDelete={handleDelete}
            onRetry={handleRetry}
            onRefine={handleRefine}
            onSubmitRefined={handleSubmitRefined}
            availableSlots={availableSlots}
            hasMore={hasMore}
            isLoadingMore={isLoadingMore}
            onLoadMore={handleLoadMore}
          />
        </div>

        <FloatingProcessingIndicator
          processingCount={activeJobCount}
          galleryRef={galleryRef}
          processingSelector="[data-processing]"
        />
      </div>
    </div>
  )
}
