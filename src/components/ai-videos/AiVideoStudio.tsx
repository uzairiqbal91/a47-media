'use client'

import { useState, useRef, useEffect, useCallback, type ReactNode } from 'react'
import { toast } from 'sonner'
import { useRouter } from 'next/navigation'
import { savedRecreationUrl, type VideoRecreation } from '@/lib/dashboard/saved-recreation'

import { VideoGeneratorForm, type VideoFormSnapshot, type VideoGeneratorFormHandle } from './VideoGeneratorForm'
import type { OptimisticVideoDraft, VideoGenerationEnvelope } from './AutoVideoGeneratorForm'
import { VideoHistoryList } from './VideoHistoryList'
import { NewDirectionVideoStage } from './NewDirectionVideoStage'
import { NewDirectionAppliedBanner, VideoTemplatePreview } from './NewDirectionVideoParts'
import {
  CreationResultsToolbar,
  type CreationResultSort,
  type CreationResultView,
} from '@/components/creation/CreationResultsToolbar'
import { FloatingProcessingIndicator } from '@/components/shared/FloatingProcessingIndicator'
import { VideoPreviewDialog, type VideoPreviewItem } from '@/components/shared/VideoPreviewDialog'
import { StudioShell } from '@/components/shell/studio-shell'
import { normalizeVideo } from '@/lib/media-library/normalize'
import { CreationSheet, type CreationSubmit } from '@/components/dashboard/CreationSheet'
import { useIsPhoneViewport } from '@/hooks/useIsPhoneViewport'
import { submitAccepted, submitRefused, type SubmitResult } from '@/lib/dashboard/submit-result'
import { consumeCreationPrefill, importCreationReference, importInspirationReference, requestAnimateMotionPrompt, sanitizeVideoCreationPrefill } from '@/lib/dashboard/creation-prefill'
import type { OnboardingDraft } from '@/lib/onboarding/creator-onboarding'
import { DEFAULT_VIDEO_MODEL_ID, type AiVideoGeneration } from '@/lib/ai/ai-video-models'
import type { VideoInspirationItem } from '@/lib/dashboard/inspiration-catalog'
import { categorizeVideoError } from '@/lib/ai/video-error-categories'
import { overflowConfirmCopy } from '@/lib/ai/seedance-face-route'
import { GallerySkeleton, StreamedGallery, mergeGalleryRows } from '@/components/creation/streamed-gallery'
import { formatUsageDollars, VIDEO_ENHANCE_HOLD_CENTS } from '@/lib/usage/prices'
import { seedanceChargePending, seedanceReadyToast } from '@/lib/ai/seedance-charge-note'
import { livePollMarkFailed, livePollTimedOut, liveStatusDelayMs, observeLivePoll, type LivePollClock } from '@/lib/studio/generation-estimate'
import { isSubmitIndeterminate } from '@/lib/ai/submit-indeterminate'

export interface SubmitFormData {
  prompt: string
  negativePrompt?: string
  model: string
  options: Record<string, unknown>
  /** Seedance 2.5 only. The server forces one 480p draft. */
  draftPreview?: boolean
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

function waitUntilVisible(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
  if (document.visibilityState !== 'hidden') return Promise.resolve()
  return new Promise((resolve, reject) => {
    const finish = (abort: boolean) => {
      document.removeEventListener('visibilitychange', onChange)
      signal.removeEventListener('abort', onAbort)
      if (abort) reject(new DOMException('Aborted', 'AbortError'))
      else resolve()
    }
    const onChange = () => { if (document.visibilityState !== 'hidden') finish(false) }
    const onAbort = () => finish(true)
    document.addEventListener('visibilitychange', onChange)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

export interface VideoGalleryPayload {
  videos: AiVideoGeneration[]
  hasMore: boolean
  totalCount: number
}

interface AiVideoStudioProps {
  initialVideos?: AiVideoGeneration[]
  initialHasMore?: boolean
  initialTotalCount?: number
  /** Unawaited gallery load. The history list is the only caller of `use()`. */
  galleryPromise?: Promise<VideoGalleryPayload>
  maxConcurrent: number
  initialDraft?: Extract<OnboardingDraft, { mode: 'video' }>
  initialRecreation?: VideoRecreation
  /** Creator New Direction (Video V01–V05, ENG-871/874). Server-only flag, read by the page. Default false. */
  newDirection?: boolean
}

export function AiVideoStudio({ initialVideos = [], initialHasMore = false, initialTotalCount, galleryPromise, maxConcurrent, initialDraft, initialRecreation, newDirection = false }: AiVideoStudioProps) {
  const router = useRouter()
  const handleRecreate = (id: string) => {
    if (initialRecreation?.id === id) router.refresh()
    else router.push(savedRecreationUrl('video', id))
  }
  const isPhone = useIsPhoneViewport()
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [videos, setVideos] = useState<AiVideoGeneration[]>(initialVideos)
  const [hasMore, setHasMore] = useState(initialHasMore)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [serverVideoCount, setServerVideoCount] = useState(initialVideos.length)
  const [totalVideoCount, setTotalVideoCount] = useState(initialTotalCount ?? initialVideos.length)
  const [galleryReady, setGalleryReady] = useState(!galleryPromise)
  const videosRef = useRef(initialVideos)
  videosRef.current = videos
  const resumeVideosRef = useRef(initialVideos)
  const hydrateVideos = useCallback((payload: VideoGalleryPayload) => {
    const current = videosRef.current
    const extras = current.filter((video) => !payload.videos.some((item) => item.id === video.id))
    const merged = mergeGalleryRows(current, payload.videos)
    videosRef.current = merged
    resumeVideosRef.current = merged
    setVideos(merged)
    setHasMore(payload.hasMore)
    setServerVideoCount(payload.videos.length)
    setTotalVideoCount(payload.totalCount + extras.length)
    setGalleryReady(true)
  }, [])
  const [resultSort, setResultSort] = useState<CreationResultSort>('newest')
  const [resultView, setResultView] = useState<CreationResultView>('grid')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isImportingReference, setIsImportingReference] = useState(false)
  const [retryData, setRetryData] = useState<Partial<SubmitFormData> | null>(null)
  const [creationPrefill, setCreationPrefill] = useState<Partial<SubmitFormData> | null>(null)
  const [hasInitialCreationPrefill, setHasInitialCreationPrefill] = useState(false)
  const [referenceImport, setReferenceImport] = useState<{
    draft: Extract<OnboardingDraft, { mode: 'video' }>
    prefill: Partial<SubmitFormData>
  } | null>(null)
  // Derive available slots from local video state — always in sync
  const activeJobCount = videos.filter(v => ['pending', 'processing', 'downloading'].includes(v.status)).length
  const availableSlots = Math.max(0, maxConcurrent - activeJobCount)

  // Map of id → AbortController — supports multiple concurrent polling jobs
  const abortMapRef = useRef<Map<string, AbortController>>(new Map())
  // Ref to form handle for focusing prompt textarea on retry
  const formRef = useRef<VideoGeneratorFormHandle>(null)
  const galleryRef = useRef<HTMLDivElement>(null)
  const prefillAutoOpenedRef = useRef(false)
  // New look only: the stage's preview (VideoHistoryList owns its own in today's look), the template
  // preview (V03), and the template the panel was filled from, with what Undo restores (V04).
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [templatePreview, setTemplatePreview] = useState<VideoInspirationItem | null>(null)
  const [appliedTemplate, setAppliedTemplate] = useState<{ title: string; snapshot: VideoFormSnapshot } | null>(null)

  useEffect(() => {
    const draft = initialRecreation
      ? sanitizeVideoCreationPrefill(initialRecreation.draft, initialRecreation.ownerId)
      : initialDraft
      ? sanitizeVideoCreationPrefill(initialDraft)
      : consumeCreationPrefill('video')
    if (!draft) return
    const prefill = {
      prompt: draft.prompt,
      model: draft.model,
      negativePrompt: draft.negativePrompt,
      options: draft.options ?? {},
    }
    setRetryData(null)
    setAppliedTemplate(null)
    setCreationPrefill(prefill)
    setHasInitialCreationPrefill(true)
    if (initialRecreation && isPhone) setIsCreateOpen(true)
    const needsReference = Boolean(draft.referenceUrl || draft.sourceImageId)
    setIsImportingReference(needsReference)
    setReferenceImport(needsReference ? { draft, prefill } : null)
  }, [initialDraft, initialRecreation])

  // Commit the switch to Manual before starting an imported reference request.
  useEffect(() => {
    if (!referenceImport) return
    const { draft, prefill } = referenceImport
    let cancelled = false
    const sourceIsCreation = Boolean(draft.sourceImageId)
    const importReference = draft.sourceImageId
      ? importCreationReference(draft.sourceImageId, '/api/v1/ai-videos/upload-frame')
      : importInspirationReference(draft.referenceUrl!, '/api/v1/ai-videos/upload-frame')
    void importReference
      .then(async (url) => {
        if (cancelled) return
        const nextPrefill = {
          ...prefill,
          options: {
            ...prefill.options,
            references: [{
              type: 'image',
              role: sourceIsCreation ? 'first_frame' : 'reference_image',
              url,
              fileName: sourceIsCreation ? 'source-image.webp' : 'inspiration-reference.webp',
            }],
          },
        }
        setCreationPrefill(nextPrefill)
        if (!sourceIsCreation || draft.prompt.trim()) return
        const motion = await requestAnimateMotionPrompt(url, draft.model ?? DEFAULT_VIDEO_MODEL_ID)
        if (cancelled) return
        if (motion) {
          setCreationPrefill({ ...nextPrefill, prompt: motion })
          toast.message(`Suggested the motion. That used up to ${formatUsageDollars(VIDEO_ENHANCE_HOLD_CENTS)} of usage.`)
        } else toast.error('Could not suggest motion. Describe what should move, then generate.')
      })
      .catch(() => {
        if (!cancelled) toast.error(draft.sourceImageId
          ? 'Could not attach the selected image as the first frame. Please try again.'
          : 'Could not import the inspiration reference. Please try again.')
      })
      .finally(() => {
        if (!cancelled) setIsImportingReference(false)
      })

    return () => { cancelled = true }
  }, [referenceImport])

  useEffect(() => {
    if (!isPhone || !hasInitialCreationPrefill || prefillAutoOpenedRef.current) return
    prefillAutoOpenedRef.current = true
    setIsCreateOpen(true)
  }, [hasInitialCreationPrefill, isPhone])

  async function pollJob(id: string) {
    const controller = new AbortController()
    abortMapRef.current.set(id, controller)
    const { signal } = controller
    // ENG-1307: every 10 s (30 s once the row is 10 min old) so the card turns into its video soon
    // after the job ends. A hidden tab waits instead of checking, and that wait does not count
    // toward the 30 min timeout. The webhook handles the fast path.
    const started = Date.now()
    let clock: LivePollClock = { phase: 'unknown', elapsedMs: 0 }
    let mark = started
    let timedOut = true
    const ageMs = () => {
      const created = Date.parse(videosRef.current.find(video => video.id === id)?.created_at ?? '')
      return Date.now() - (Number.isFinite(created) ? created : started)
    }

    try {
      while (!livePollTimedOut(clock)) {
        if (signal.aborted) { timedOut = false; break }

        if (document.visibilityState === 'hidden') {
          try {
            await waitUntilVisible(signal)
          } catch {
            timedOut = false
            break
          }
          mark = Date.now()
          continue
        }

        try {
          const res = await fetch(`/api/v1/ai-videos/${id}`, { signal })

          if (res.status === 401) {
            toast.error('Session expired. Please log in again.')
            timedOut = false
            break
          }

          if (res.ok) {
            let video: AiVideoGeneration = await res.json()
            // Settlement lands just after "completed"; look once more so the ready note has the charge (ENG-1334).
            if (seedanceChargePending(video)) {
              await new Promise(resolve => setTimeout(resolve, 3000))
              const settled = await fetch(`/api/v1/ai-videos/${id}`, { signal }).catch(() => null)
              if (settled?.ok) video = await settled.json()
            }
            clock = observeLivePoll(clock, isSubmitIndeterminate(video.options))
            if (video.status === 'failed') {
              const error = categorizeVideoError(video.error_message)
              const refund = video.credits_refunded && video.credit_cost > 0
                ? ` Your ${formatUsageDollars(video.credit_cost)} of usage was returned.`
                : ''
              setVideos(prev => prev.filter(v => v.id !== id))
              setServerVideoCount(prev => Math.max(0, prev - 1))
              setTotalVideoCount(prev => Math.max(0, prev - 1))
              toast.error(error.label, { description: `${error.suggestion}${refund}` })
            } else {
              const ready = seedanceReadyToast(video)
              if (ready) toast.info(ready.title, { description: ready.description })
              setVideos(prev => prev.map(v => v.id === id ? {
                ...video,
                display_name: v.display_name,
                is_favorite: v.is_favorite,
              } : v))
            }

            if (['completed', 'failed', 'cancelled'].includes(video.status)) { timedOut = false; break }
          }
        } catch (err) {
          if ((err as Error).name === 'AbortError') { timedOut = false; break }
          // Transient network error — continue polling
        }

        try {
          await cancellableSleep(liveStatusDelayMs(ageMs()), signal)
        } catch {
          // Aborted — the only thing this rejects with. Unhandled, it escapes `pollJob`,
          // which nothing awaits, and surfaces as an unhandled rejection on every unmount.
          timedOut = false
          break
        }

        const now = Date.now()
        clock = { ...clock, elapsedMs: clock.elapsedMs + (now - mark) }
        mark = now
      }

      // Timeout — mark as failed in local state only when this phase is a known render.
      // Confirming an unanswered submit stops here without a local failure (ENG-1335): the
      // provider may still deliver it. A render that was just confirmed gets its own 30 minutes,
      // so the time we spent confirming does not paint the card failed.
      if (timedOut && livePollMarkFailed(clock)) {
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

  // Resume polling for any in-progress videos once the gallery is available (handles page refresh).
  useEffect(() => {
    if (!galleryReady) return
    const inProgress = resumeVideosRef.current.filter(v => ['pending', 'processing', 'downloading'].includes(v.status))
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
  }, [galleryReady])

  // Returns the submit-result contract (KTD12). The form clears its prompt and every upload
  // only on an acceptance — a rejection (402/429/413/any !ok) must leave the operator's
  // inputs, including multi-MB motion references, exactly where they were.
  //
  // It does NOT toast. The reason is in the return value now, because the phone creation
  // sheet has to render it inside itself: the toast corner is exactly where the on-screen
  // keyboard and the tab bar both sit. `submitAndToast` below restores the toast for every
  // caller that has no sheet to render into, so desktop is unchanged.
  async function submitGeneration(envelope: VideoGenerationEnvelope, optimistic: SubmitFormData | OptimisticVideoDraft, meta?: SubmitMetadata): Promise<SubmitResult> {
    if (isSubmitting) return submitRefused('A generation is already being submitted.')
    setIsSubmitting(true)
    setRetryData(null)

    // Show the existing processing animation as soon as the operator submits. The POST can
    // take several seconds before it returns its persistent ids, which previously left the
    // creations panel empty during that interval.
    const requestedQuantity = envelope.mode === 'auto' ? 1 : Number(optimistic.options.quantity)
    const quantity = Number.isInteger(requestedQuantity) && requestedQuantity > 0 ? requestedQuantity : 1
    const negativePrompt = 'negativePrompt' in optimistic ? optimistic.negativePrompt : undefined
    const now = new Date().toISOString()
    const optimisticVideos: AiVideoGeneration[] = Array.from({ length: quantity }, (_, index) => ({
      id: `optimistic-${Date.now()}-${index}`,
      publisher_id: '',
      status: 'processing' as const,
      prompt: optimistic.prompt,
      negative_prompt: negativePrompt || null,
      model: optimistic.model,
      options: optimistic.options,
      created_at: now,
      updated_at: now,
      credit_cost: 0,
      credits_refunded: false,
      storage_provider: 'supabase',
    }))
    const optimisticIds = new Set(optimisticVideos.map(video => video.id))
    const removeOptimisticVideos = () => {
      setVideos(previous => previous.filter(video => !optimisticIds.has(video.id)))
      setTotalVideoCount(previous => Math.max(0, previous - optimisticVideos.length))
    }

    setVideos(previous => [...optimisticVideos, ...previous])
    setTotalVideoCount(previous => previous + optimisticVideos.length)

    try {
      let payload: unknown = envelope.mode === 'manual' && meta?.parentVideoId
        ? { ...envelope.body, parentVideoId: meta.parentVideoId }
        : envelope.body
      const postVideo = () => fetch('/api/v1/ai-videos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      let res = await postVideo()
      let refusedQuote: { error?: string } | null = null
      if (res.status === 409) {
        const quote = await res.json().catch(() => null) as {
          needsOverflowConfirm?: boolean
          credits?: number
          vendor?: string
          error?: string
        } | null
        if (
          quote?.needsOverflowConfirm === true
          && typeof quote.credits === 'number'
          && (quote.vendor === 'higgsfield' || quote.vendor === 'fal')
        ) {
          const accepted = window.confirm(overflowConfirmCopy(quote.credits, quote.vendor))
          if (!accepted) {
            removeOptimisticVideos()
            return submitRefused('The higher price was not confirmed.')
          }
          payload = { ...(payload as Record<string, unknown>), confirmOverflowCredits: quote.credits }
          res = await postVideo()
        } else {
          refusedQuote = quote
        }
      }

      if (res.status === 402) {
        const { error, required, code } = await res.json()
        removeOptimisticVideos()
        return submitRefused(
          error === 'Insufficient credits' || !error ? 'Not enough usage left' : error,
          typeof required !== 'number' ? undefined
            // ENG-1334: a Seedance 2.5 hold covers the longest the video could be; most of it usually comes back.
            : optimistic.model === 'seedance-2-5'
              ? `This video holds up to ${formatUsageDollars(required)} while it is made. You only pay for the video you get, but the whole hold has to fit your usage left.`
              : `This generation needs ${formatUsageDollars(required)} of usage.`,
          code,
        )
      }

      if (res.status === 429) {
        const { error, code } = await res.json().catch(() => ({ error: 'Too many requests' }))
        removeOptimisticVideos()
        return submitRefused(
          error ?? 'Too many requests',
          'Check your active videos in the gallery above.',
          code,
        )
      }

      if (res.status === 413) {
        const { code } = await res.json().catch(() => ({}))
        removeOptimisticVideos()
        return submitRefused(
          'Upload too large',
          'One of your files exceeds the size limit. Compress or resize it and try again.',
          code,
        )
      }

      if (!res.ok) {
        const parsed = refusedQuote ?? await res.json().catch(() => ({ error: 'Unknown error' }))
        const { error, code } = parsed as { error?: string; code?: string }
        removeOptimisticVideos()
        return submitRefused(error ?? 'Failed to start generation', undefined, code)
      }

      const body = await res.json()
      // API returns { ids: string[] } for quantity>=1; accept legacy { id: string } too
      const ids: string[] = body.ids ?? (body.id ? [body.id] : [])
      if (ids.length === 0) {
        removeOptimisticVideos()
        return submitRefused('The video service did not confirm this generation.')
      }

      // Swap the temporary rows for server-backed rows once the job ids arrive.
      const submittedVideos: AiVideoGeneration[] = ids.map(id => ({
        id,
        publisher_id: '',
        status: 'processing' as const,
        prompt: optimistic.prompt,
        negative_prompt: negativePrompt || null,
        model: optimistic.model,
        options: optimistic.options,
        created_at: now,
        updated_at: now,
        credit_cost: 0,
        credits_refunded: false,
        storage_provider: 'supabase',
      }))
      setVideos(previous => [
        ...submittedVideos,
        ...previous.filter(video => !optimisticIds.has(video.id)),
      ])
      setTotalVideoCount(previous => previous - optimisticVideos.length + submittedVideos.length)
      ids.forEach(id => pollJob(id))
      setAppliedTemplate(null)
      // Credit balance updates flow from the Realtime subscription on the credits row.
      return submitAccepted()
    } catch (error) {
      console.error('[AiVideoStudio] Submission error:', error)
      removeOptimisticVideos()
      return submitRefused(
        'Could not reach the video service.',
        'Check your connection and try again.',
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  /**
   * The submit path for callers with no creation sheet to render a refusal into.
   * Rebuilds the exact two-line toast those callers have always shown.
   */
  // Deliberately not memoised: it closes over `isSubmitting`, and a `useCallback([])`
  // here would freeze that at `false` and let a double-tap submit twice.
  async function submitAndToast(envelope: VideoGenerationEnvelope, optimistic: SubmitFormData | OptimisticVideoDraft, meta?: SubmitMetadata): Promise<SubmitResult> {
    const result = await submitGeneration(envelope, optimistic, meta)
    if (!result.accepted) toast.error(result.reason, { description: result.detail })
    return result
  }

  async function handleDelete(id: string) {
    const video = videos.find(v => v.id === id)
    const wasInProgress = video && ['pending', 'processing', 'downloading'].includes(video.status)

    const res = await fetch(`/api/v1/ai-videos/${id}`, { method: 'DELETE' })
    if (res.ok) {
      // Abort any ongoing polling for this job
      const controller = abortMapRef.current.get(id)
      if (controller) controller.abort()

      if (wasInProgress) {
        // Soft-cancel: keep the row visible. ENG-1308: the DELETE succeeds even when the refund fails, so
        // re-read the row for its real status and refund before drawing the Cancelled tile.
        const row = await fetch(`/api/v1/ai-videos/${id}`).then(r => r.ok ? r.json() as Promise<AiVideoGeneration> : null).catch(() => null)
        setVideos(prev => prev.map(v =>
          v.id === id ? { ...v, status: row?.status ?? 'cancelled', credits_refunded: row?.credits_refunded === true } : v
        ))
      } else {
        // Hard-delete: remove from list
        setVideos(prev => prev.filter(v => v.id !== id))
        setTotalVideoCount(previous => Math.max(0, previous - 1))
      }
    } else {
      const body = await res.json().catch(() => ({})) as { error?: string }
      throw new Error(body.error || 'Failed to delete video')
    }
  }

  const handlePreviewPrefill = useCallback((video: AiVideoGeneration) => {
    const prefill = sanitizeVideoCreationPrefill({
      mode: 'video',
      prompt: video.prompt,
      model: video.model,
      negativePrompt: video.negative_prompt ?? undefined,
      options: video.options,
    }, video.publisher_id)
    if (!prefill) throw new Error('Could not prepare this video.')
    setRetryData({
      prompt: prefill.prompt,
      negativePrompt: prefill.negativePrompt,
      model: prefill.model,
      options: prefill.options ?? {},
    })
    // On a phone the prefilled form lives in the creation sheet, so retry has to open it —
    // otherwise the prompt is loaded into a form the user cannot see.
    if (isPhone) setIsCreateOpen(true)
    // Focus the prompt textarea in the left panel (no window.scrollTo in split layout)
    setTimeout(() => formRef.current?.focusPrompt(), 50)
  }, [isPhone])

  const handleUpdateMetadata = useCallback(async (
    video: AiVideoGeneration,
    update: { title?: string; isFavorite?: boolean },
  ) => {
    const response = await fetch(`/api/media-library/video/${video.id}/metadata`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ displayName: update.title, isFavorite: update.isFavorite }),
    })
    const body = await response.json().catch(() => ({})) as {
      error?: string
      metadata?: { displayName?: string; isFavorite?: boolean }
    }
    if (!response.ok) throw new Error(body.error || 'Could not save video metadata.')
    setVideos(previous => previous.map(candidate => candidate.id === video.id ? {
      ...candidate,
      display_name: body.metadata?.displayName ?? update.title ?? candidate.display_name,
      is_favorite: body.metadata?.isFavorite ?? update.isFavorite ?? candidate.is_favorite,
    } : candidate))
  }, [])

  async function handleLoadMore() {
    if (isLoadingMore || !hasMore) return
    setIsLoadingMore(true)
    try {
      const res = await fetch(`/api/v1/ai-videos?offset=${serverVideoCount}&sort=${resultSort}`)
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
      if (typeof data.total === 'number') setTotalVideoCount(data.total)
    } catch {
      toast.error('Failed to load more videos')
    } finally {
      setIsLoadingMore(false)
    }
  }

  async function handleSortChange(nextSort: CreationResultSort) {
    if (nextSort === resultSort || isLoadingMore) return
    const previousSort = resultSort
    setResultSort(nextSort)
    setIsLoadingMore(true)

    try {
      const res = await fetch(`/api/v1/ai-videos?offset=0&sort=${nextSort}`)
      if (!res.ok) throw new Error('Failed to sort videos')
      const data = await res.json()
      const sortedVideos = (data.videos ?? []) as AiVideoGeneration[]

      setVideos(previous => {
        const activeVideos = previous.filter(video => ['pending', 'processing', 'downloading'].includes(video.status))
        const activeIds = new Set(activeVideos.map(video => video.id))
        return [...activeVideos, ...sortedVideos.filter(video => !activeIds.has(video.id))]
      })
      setHasMore(data.hasMore ?? false)
      setServerVideoCount(sortedVideos.length)
      if (typeof data.total === 'number') setTotalVideoCount(data.total)
    } catch {
      setResultSort(previousSort)
      toast.error('Failed to sort videos')
    } finally {
      setIsLoadingMore(false)
    }
  }

  const videoGallery = (gallery: ReactNode) => (
    galleryPromise ? (
      <StreamedGallery
        promise={galleryPromise}
        onReady={hydrateVideos}
        fallback={<GallerySkeleton label="Loading videos" />}
      >
        {galleryReady ? gallery : null}
      </StreamedGallery>
    ) : gallery
  )

  const resultsList = (
    <VideoHistoryList
      videos={videos}
      onDelete={handleDelete}
      onPrefill={handlePreviewPrefill}
      onUpdateMetadata={handleUpdateMetadata}
      onCreate={() => { setIsCreateOpen(true); setTimeout(() => formRef.current?.focusPrompt(), 0) }}
      onPromoted={async (videoId) => {
        const res = await fetch(`/api/v1/ai-videos/${videoId}`)
        if (!res.ok) return
        const row = await res.json() as AiVideoGeneration
        if (!row?.id) return
        setVideos(prev => {
          if (!prev.some(video => video.id === row.id)) setTotalVideoCount(count => count + 1)
          return [row, ...prev.filter(video => video.id !== row.id)]
        })
        pollJob(row.id)
      }}
      hasMore={hasMore}
      isLoadingMore={isLoadingMore}
      onLoadMore={handleLoadMore}
      view={resultView}
    />
  )

  const resultsToolbar = (compact = false) => (
    <CreationResultsToolbar
      resultCount={totalVideoCount}
      itemLabel="video"
      sort={resultSort}
      view={resultView}
      onSortChange={handleSortChange}
      onViewChange={setResultView}
      compact={compact}
    />
  )

  function renderCreationControls(submit?: CreationSubmit) {
    const generate = (envelope: VideoGenerationEnvelope, optimistic: SubmitFormData | OptimisticVideoDraft) => submit
      ? submit(() => submitGeneration(envelope, optimistic))
      : submitAndToast(envelope, optimistic)

    return (
      <div className="flex h-full min-h-0 flex-col">
        {newDirection && appliedTemplate && (
          <NewDirectionAppliedBanner
            title={appliedTemplate.title}
            onUndo={() => {
              formRef.current?.restoreSnapshot(appliedTemplate.snapshot)
              setAppliedTemplate(null)
            }}
          />
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">
          <VideoGeneratorForm ref={formRef} onSubmit={data => generate({ mode: 'manual', body: data }, data)}
            isSubmitting={isSubmitting} isImportingReference={isImportingReference}
            prefillData={retryData ?? creationPrefill} availableSlots={availableSlots}
            newDirection={newDirection} />
        </div>
      </div>
    )
  }

  const applyTemplate = (template: VideoInspirationItem) => {
    setTemplatePreview(null)
    const form = formRef.current
    if (form) {
      setAppliedTemplate({ title: template.title, snapshot: form.applyTemplate({ prompt: template.prompt }) })
      return
    }
    setRetryData(null)
    setCreationPrefill({ prompt: template.prompt })
  }

  // ── NEW DIRECTION (V01–V05): the Studio shell, white create panel + charcoal stage ──
  // Before the phone branch, as AiImageStudio: StudioShell `responsive` stacks the two on small screens.
  if (newDirection) {
    const stageVideos = videos.filter(video => video.status !== 'failed')
    const previewIndex = previewId ? stageVideos.findIndex(video => video.id === previewId) : -1
    const previewVideo = previewIndex >= 0 ? stageVideos[previewIndex] : null
    return (
      <>
        <StudioShell
          responsive
          panelLabel="Video creation controls"
          stageLabel="Video creations library"
          panel={renderCreationControls()}
          stage={videoGallery(
            <NewDirectionVideoStage
              videos={videos}
              count={totalVideoCount}
              sort={resultSort}
              view={resultView}
              onSortChange={handleSortChange}
              onViewChange={setResultView}
              selectedId={previewVideo?.id ?? null}
              hasMore={hasMore}
              isLoadingMore={isLoadingMore}
              onLoadMore={handleLoadMore}
              onOpen={video => setPreviewId(video.id)}
              onPreviewTemplate={setTemplatePreview}
              paused={Boolean(previewVideo || templatePreview)}
              onRecreateTemplate={applyTemplate}
            />,
          )}
        />

        {previewVideo && (
          <VideoPreviewDialog
            open
            appearance={newDirection ? 'new-direction' : 'live'}
            item={normalizeVideo(previewVideo as unknown as Record<string, unknown>, {
              display_name: previewVideo.display_name ?? null,
              is_favorite: previewVideo.is_favorite === true,
            }) as VideoPreviewItem}
            onOpenChange={(open) => { if (!open) setPreviewId(null) }}
            onPrevious={previewIndex > 0 ? () => setPreviewId(stageVideos[previewIndex - 1].id) : undefined}
            onNext={previewIndex < stageVideos.length - 1 ? () => setPreviewId(stageVideos[previewIndex + 1].id) : undefined}
            onUpdate={(_, update) => handleUpdateMetadata(previewVideo, update)}
            onDelete={() => handleDelete(previewVideo.id)}
            onCancel={() => handleDelete(previewVideo.id)}
            onPrefill={async () => {
              handlePreviewPrefill(previewVideo)
              setPreviewId(null)
            }}
            onRecreate={() => handleRecreate(previewVideo.id)}
            onPromoted={async (videoId) => {
              const res = await fetch(`/api/v1/ai-videos/${videoId}`)
              if (!res.ok) return
              const row = await res.json() as AiVideoGeneration
              if (!row?.id) return
              setVideos(prev => {
                if (!prev.some(video => video.id === row.id)) setTotalVideoCount(count => count + 1)
                return [row, ...prev.filter(video => video.id !== row.id)]
              })
              pollJob(row.id)
            }}
          />
        )}

        <VideoTemplatePreview
          template={templatePreview}
          onClose={() => setTemplatePreview(null)}
          onUse={applyTemplate}
        />
      </>
    )
  }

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
        <div className="sticky top-0 z-10">{resultsToolbar(true)}</div>

        {/* The credit balance moved to the shared mobile header (U4/R21) — it is visible
            before the user opens this page's creation sheet, not only beside its results. */}
        <div className="flex-1 py-4">{videoGallery(resultsList)}</div>

        <CreationSheet
          open={isCreateOpen}
          onOpenChange={setIsCreateOpen}
          title="New video"
          description="Describe the shot you want."
          triggerLabel="Create video"
        >
          {renderCreationControls}
        </CreationSheet>
      </div>
    )
  }

  // ── DESKTOP: creation controls + library-first results ──
  return (
    <div className="hidden min-h-0 flex-1 overflow-hidden bg-background px-3 pb-3 pt-1 text-foreground lg:block xl:px-5 xl:pb-5 xl:pt-1">
      <div className="mx-auto flex h-full min-h-0 w-full max-w-[96rem] gap-4 xl:gap-5">
        {/* ── LEFT PANEL ── */}
        <section aria-label="Video creation controls" className="flex w-[320px] flex-shrink-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-[0_8px_30px_rgba(20,20,20,0.05)] xl:w-[360px]">
          <div className="border-b border-border px-6 py-5">
            <h2 className="text-xl font-semibold tracking-[-0.02em] text-foreground">
              Create video
            </h2>
          </div>
          <div className="min-h-0 flex-1">
            {renderCreationControls()}
          </div>
        </section>

        {/* ── RIGHT GALLERY ── */}
        <section aria-label="Video creations library" className="relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-[0_8px_30px_rgba(20,20,20,0.05)]">
          {resultsToolbar()}

          {/* Scrollable gallery */}
          <div ref={galleryRef} className="min-h-0 flex-1 overflow-y-auto bg-background/40 px-4 py-4 xl:px-6 xl:py-5">
            {videoGallery(resultsList)}
          </div>

          <FloatingProcessingIndicator
            processingCount={activeJobCount}
            galleryRef={galleryRef}
            processingSelector="[data-processing]"
          />
        </section>
      </div>
    </div>
  )
}
