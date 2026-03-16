'use client'

import { useState, useRef, useEffect } from 'react'
import { toast } from 'sonner'
import { VideoGeneratorForm, type VideoGeneratorFormHandle } from './VideoGeneratorForm'
import { VideoHistoryList } from './VideoHistoryList'
import type { AiVideoGeneration, ModelId } from '@/lib/ai/ai-video-models'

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
  const [expandedId, setExpandedId] = useState<string | null>(null)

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

            if (video.status === 'completed' && video.video_url) {
              // Auto-expand only if no row is currently expanded (don't interrupt user)
              setExpandedId(prev => prev === null ? id : prev)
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

      if (res.status === 429) {
        const { error } = await res.json().catch(() => ({ error: 'Too many requests' }))
        toast.error(error ?? 'Too many requests', {
          description: 'Check your active videos in the panel on the right.',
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
    const res = await fetch(`/api/ai-videos/${id}`, { method: 'DELETE' })
    if (res.ok) {
      // Abort any ongoing polling for this job
      const controller = abortMapRef.current.get(id)
      if (controller) controller.abort()
      setVideos(prev => prev.filter(v => v.id !== id))
      // Clear expanded state if the deleted video was expanded
      setExpandedId(prev => prev === id ? null : prev)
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

  function handleToggleExpand(id: string) {
    setExpandedId(prev => prev === id ? null : id)
  }

  return (
    // Bleed out of the layout's padding to reclaim full viewport height
    // Pattern matches CarouselEditor: h-[calc(100vh-80px)] -mx-4 lg:-mx-8 -my-8
    <div className="flex flex-col h-[calc(100vh-80px)] -mx-4 lg:-mx-8 -my-8">
      {/* Two-panel row — min-h-0 is essential to prevent overflow */}
      <div className="flex flex-1 min-h-0 flex-col md:flex-row">

        {/* Left panel — form, independently scrollable */}
        <div className="w-full md:w-[380px] md:shrink-0 border-b md:border-b-0 md:border-r border-border overflow-y-auto">
          <div className="p-4">
            <VideoGeneratorForm
              ref={formRef}
              onSubmit={handleSubmit}
              isSubmitting={isSubmitting}
              prefillData={retryData}
            />
          </div>
        </div>

        {/* Right panel — scrollable history list */}
        <div className="flex-1 overflow-y-auto">
          {/* Right panel header */}
          <div className="px-4 py-3 border-b border-border flex items-center gap-2 sticky top-0 bg-background/95 backdrop-blur z-10">
            <h2 className="text-sm font-semibold text-foreground">
              My Videos
            </h2>
            {videos.length > 0 && (
              <span className="text-xs text-muted-foreground">
                ({videos.length})
              </span>
            )}
          </div>

          <VideoHistoryList
            videos={videos}
            onDelete={handleDelete}
            onRetry={handleRetry}
            expandedId={expandedId}
            onToggleExpand={handleToggleExpand}
          />
        </div>

      </div>
    </div>
  )
}
