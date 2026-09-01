'use client'

import { useState, useRef, useEffect, useCallback } from 'react'
import { toast } from 'sonner'
import { Zap } from 'lucide-react'

import { VideoGeneratorForm, type VideoGeneratorFormHandle } from './VideoGeneratorForm'
import { VideoHistoryList } from './VideoHistoryList'
import { VideoRefinementChat } from './VideoRefinementChat'
import { FloatingProcessingIndicator } from '@/components/shared/FloatingProcessingIndicator'
import { CreationSheet, type CreationSubmit } from '@/components/dashboard/CreationSheet'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import { useIsPhoneViewport } from '@/hooks/useIsPhoneViewport'
import { submitAccepted, submitRefused, type SubmitResult } from '@/lib/dashboard/submit-result'
import { consumeCreationPrefill, sanitizeVideoCreationPrefill } from '@/lib/dashboard/creation-prefill'
import type { OnboardingDraft } from '@/lib/onboarding/creator-onboarding'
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
  initialDraft?: Extract<OnboardingDraft, { mode: 'video' }>
}

const creditFormatter = new Intl.NumberFormat(
  typeof navigator !== 'undefined' ? navigator.language : 'en-US'
)

export function AiVideoStudio({ initialVideos, initialHasMore = false, maxConcurrent, initialDraft }: AiVideoStudioProps) {
  const { balance: displayCredits } = useCreditBalance()
  const isPhone = useIsPhoneViewport()
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [videos, setVideos] = useState<AiVideoGeneration[]>(initialVideos)
  const [hasMore, setHasMore] = useState(initialHasMore)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [serverVideoCount, setServerVideoCount] = useState(initialVideos.length)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [retryData, setRetryData] = useState<Partial<SubmitFormData> | null>(null)
  const [creationPrefill, setCreationPrefill] = useState<Partial<SubmitFormData> | null>(null)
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

  useEffect(() => {
    const draft = sanitizeVideoCreationPrefill(initialDraft ?? consumeCreationPrefill('video'))
    if (!draft) return
    setCreationPrefill({
      prompt: draft.prompt,
      model: draft.model,
      negativePrompt: draft.negativePrompt,
      options: draft.options ?? {},
    })
  }, [initialDraft])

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
          try {
            await cancellableSleep(60_000, signal)
          } catch {
            // Aborted — the only thing this rejects with. Unhandled, it escapes `pollJob`,
            // which nothing awaits, and surfaces as an unhandled rejection on every unmount.
            break
          }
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

  // Returns the submit-result contract (KTD12). The form clears its prompt and every upload
  // only on an acceptance — a rejection (402/429/413/any !ok) must leave the operator's
  // inputs, including multi-MB motion references, exactly where they were.
  //
  // It does NOT toast. The reason is in the return value now, because the phone creation
  // sheet has to render it inside itself: the toast corner is exactly where the on-screen
  // keyboard and the tab bar both sit. `submitAndToast` below restores the toast for every
  // caller that has no sheet to render into, so desktop is unchanged.
  async function submitGeneration(formData: SubmitFormData, meta?: SubmitMetadata): Promise<SubmitResult> {
    if (isSubmitting) return submitRefused('A generation is already being submitted.')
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
        return submitRefused(
          error ?? 'Insufficient credits',
          required ? `This generation requires ${required} credits.` : undefined
        )
      }

      if (res.status === 429) {
        const { error } = await res.json().catch(() => ({ error: 'Too many requests' }))
        return submitRefused(
          error ?? 'Too many requests',
          'Check your active videos in the gallery above.'
        )
      }

      if (res.status === 413) {
        return submitRefused(
          'Upload too large',
          'One of your files exceeds the size limit. Compress or resize it and try again.'
        )
      }

      if (!res.ok) {
        const { error } = await res.json().catch(() => ({ error: 'Unknown error' }))
        return submitRefused(error ?? 'Failed to start generation')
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
      return submitAccepted()
    } finally {
      setIsSubmitting(false)
    }
  }

  /**
   * The submit path for every caller with no creation sheet to render a refusal into —
   * the desktop left panel, the lightbox's refined re-generate, the refinement chat on
   * desktop. Rebuilds the exact two-line toast those callers have always shown.
   */
  // Deliberately not memoised: it closes over `isSubmitting`, and a `useCallback([])`
  // here would freeze that at `false` and let a double-tap submit twice.
  async function submitAndToast(formData: SubmitFormData, meta?: SubmitMetadata): Promise<SubmitResult> {
    const result = await submitGeneration(formData, meta)
    if (!result.accepted) toast.error(result.reason, { description: result.detail })
    return result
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
    setIsRefining(false)
    // On a phone the prefilled form lives in the creation sheet, so retry has to open it —
    // otherwise the prompt is loaded into a form the user cannot see.
    if (isPhone) setIsCreateOpen(true)
    // Focus the prompt textarea in the left panel (no window.scrollTo in split layout)
    setTimeout(() => formRef.current?.focusPrompt(), 50)
  }, [isPhone])

  const handleRefine = useCallback((video: AiVideoGeneration) => {
    setRefinementVideo(video)
    setIsRefining(true)
    // Same reason as retry: on a phone the refinement chat is a sheet, not a side panel.
    if (isPhone) setIsCreateOpen(true)
  }, [isPhone])

  function handleSubmitRefined(video: AiVideoGeneration, prompt: string, options: Record<string, unknown>) {
    // Raised from inside the lightbox, which covers the whole screen and has no creation
    // sheet open behind it — so the toast, not the sheet, is where a refusal belongs.
    submitAndToast(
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

  function handleRefineComplete(
    prompt: string,
    options: Record<string, unknown>,
    action: 'prefill' | 'generate',
    /** On a phone the refinement chat lives inside the creation sheet, so its refusals
     *  render there. Absent on desktop, where `submitAndToast` is the path. */
    viaSheet?: CreationSubmit
  ) {
    if (!refinementVideo) return

    if (action === 'prefill') {
      setRetryData({ prompt, options, model: refinementVideo.model })
      setIsRefining(false)
      setRefinementVideo(null)
      setTimeout(() => formRef.current?.focusPrompt(), 50)
    } else {
      const payload = { prompt, model: refinementVideo.model, options }
      const meta = { parentVideoId: refinementVideo.id }
      if (viaSheet) {
        viaSheet(() => submitGeneration(payload, meta))
      } else {
        submitAndToast(payload, meta)
      }
      setIsRefining(false)
      setRefinementVideo(null)
    }
  }

  const handleRefineBack = useCallback(() => {
    setIsRefining(false)
    setRefinementVideo(null)
  }, [])

  const resultsList = (
    <VideoHistoryList
      videos={videos}
      onDelete={handleDelete}
      onRetry={handleRetry}
      onRefine={handleRefine}
    onSubmitRefined={handleSubmitRefined}
    onCreate={() => { setIsCreateOpen(true); setTimeout(() => formRef.current?.focusPrompt(), 0) }}
      availableSlots={availableSlots}
      hasMore={hasMore}
      isLoadingMore={isLoadingMore}
      onLoadMore={handleLoadMore}
    />
  )

  // ── PHONE: results first, creation in a sheet over them (R7, R8, KD1) ──
  //
  // A branch, not a `lg:` class: the desktop split-pane's 380px control panel must not
  // MOUNT here, or the generator form runs twice — once behind `display:none` and once
  // inside the sheet — with two sets of uploads and two prompt states (KTD11).
  //
  // No pinned viewport-height box and no inner scroll region: `<main>` is the one scroll
  // container on a phone, and it already reserves the tab bar via `mobile-nav-clearance`.
  // `mobile-shell-min-height` is a floor, not a cap, so a long list grows instead of
  // clipping under the bar — which is what the old `h-[calc(100vh-80px)]` did here.
  if (isPhone) {
    return (
      <div className="flex flex-col mobile-shell-min-height bg-background text-foreground">
        {/* No negative margins here. Pulling this header out to the page edge with
            `-mx-4` is exactly the idiom that produced the split-pane clipping bugs in
            this component family; the header simply sits inside `<main>`'s padding. */}
        <div className="sticky top-0 z-10 border-b border-border bg-background/95 py-3 backdrop-blur-sm">
          <div className="flex items-center gap-3">
            <h2 className="font-display text-lg font-semibold text-foreground">My videos</h2>
            {videos.length > 0 && (
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                {videos.length}
              </span>
            )}
          </div>
        </div>

        {/* The credit balance moved to the shared mobile header (U4/R21) — it is visible
            before the user opens this page's creation sheet, not only beside its results. */}
        <div className="flex-1 py-4">{resultsList}</div>

        <CreationSheet
          open={isCreateOpen}
          onOpenChange={setIsCreateOpen}
          title={isRefining && refinementVideo ? 'Refine video' : 'New video'}
          description={
            isRefining && refinementVideo
              ? 'Adjust the prompt, then generate again.'
              : 'Describe the shot you want.'
          }
          triggerLabel="Create video"
        >
          {(submit) =>
            isRefining && refinementVideo ? (
              <VideoRefinementChat
                video={refinementVideo}
                onComplete={(prompt, options, action) =>
                  handleRefineComplete(prompt, options, action, submit)
                }
                onBack={handleRefineBack}
                availableSlots={availableSlots}
              />
            ) : (
              <VideoGeneratorForm
                ref={formRef}
                onSubmit={(formData) => submit(() => submitGeneration(formData))}
                isSubmitting={isSubmitting}
                prefillData={retryData ?? creationPrefill}
                availableSlots={availableSlots}
              />
            )
          }
        </CreationSheet>
      </div>
    )
  }

  // ── DESKTOP: the split-pane, unchanged ──
  // `hidden lg:flex`, not a bare `flex`: the hook reports desktop for the first render,
  // so a phone would otherwise PAINT this split-pane — the exact broken layout this work
  // removes — for however long hydration takes. The class hides it from a phone before
  // the hook has spoken; `lg:flex` leaves desktop identical.
  return (
    <div className="hidden lg:flex h-[calc(100vh-105px)] bg-background text-foreground">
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
            onSubmit={submitAndToast}
            isSubmitting={isSubmitting}
            prefillData={retryData ?? creationPrefill}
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
          {resultsList}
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
