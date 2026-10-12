'use client'

import type { VoiceRecreation } from '@/lib/dashboard/saved-recreation'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { AudioLines, ChevronDown, Loader2, Play, Plus, Square, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { CreationResultsToolbar, type CreationResultSort } from '@/components/creation/CreationResultsToolbar'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import { CreationSheet } from '@/components/dashboard/CreationSheet'
import { submitAccepted, submitRefused, type SubmitResult } from '@/lib/dashboard/submit-result'
import { ProviderMark } from '@/components/shared/ProviderMark'
import { useIsPhoneViewport } from '@/hooks/useIsPhoneViewport'
import { VoiceCloneSheet, type VoiceCloneCreateAttempt, type VoiceCloneCreateResult } from './VoiceCloneSheet'
import { VoiceHistoryList } from './VoiceHistoryList'
import { VoiceLibrary, type VoiceLibraryRefreshResult } from './VoiceLibrary'
import {
  AI_VOICE_MODELS,
  ILMU_TTS_MODEL,
  MAX_ACTIVE_VOICEOVERS,
  STUDIO_CLONE_LIMITS,
  billableCharacters,
  countWords,
  calculateVoiceCreditCost,
  getVoiceModel,
  maxCharsFor,
  type AiVoiceGeneration,
  type VoiceWithSample,
} from '@/lib/ai/ai-voice-models'
import { VOICE_CLONE_COST, type StudioClonedVoice, type StudioVoiceSelection } from '@/lib/ai/voice-clones'
import { consumeCreationPrefill } from '@/lib/dashboard/creation-prefill'
import { MediaDetailDialog } from '@/components/media-library/MediaDetailDialog'
import { normalizeVoice } from '@/lib/media-library/normalize'
import { StudioShell } from '@/components/shell/studio-shell'
import { StageGrid, StageHeader, StagePanel, SAVED_GRID_CLASS } from '@/components/creation/stage-header'
import { StudioIntro } from '@/components/creation/studio-intro'
import { GenerateButton } from '@/components/creation/generate-button'
import { UsageCostHint } from '@/components/usage/UsageCostHint'
import { SavedAudioCard } from '@/components/creation/saved-audio-card'
import { VoiceCard } from '@/components/creation/audio-cards'
import { useBlobDownload } from '@/components/creation/use-blob-download'
import type { MediaLibraryItem } from '@/lib/media-library/types'
import type { OnboardingDraft } from '@/lib/onboarding/creator-onboarding'
import { GallerySkeleton, StreamedGallery, mergeGalleryRows } from '@/components/creation/streamed-gallery'
import { formatUsageDollars } from '@/lib/usage/prices'

const PREVIEW_EVENT = 'a47:voice-preview'

const STOCK_VOICE_GROUPS = [
  { id: 'malaysian-local', label: 'Malaysian local' },
  { id: 'news-documentary', label: 'News & documentary' },
  { id: 'warm-conversational', label: 'Warm & conversational' },
  { id: 'international-character', label: 'International characters' },
] as const

function stockVoiceModelId(voice: VoiceWithSample | undefined) {
  return (voice && Object.values(AI_VOICE_MODELS).find((model) =>
    model.provider === voice.provider && model.voices.some((item) => item.id === voice.id),
  )?.id) ?? ILMU_TTS_MODEL
}

function stockVoiceProviderMark(voice: VoiceWithSample | undefined) {
  return voice?.provider === 'dashscope' ? 'qwen' : 'ilmu'
}

export interface VoiceStudioGallery {
  stockVoices: VoiceWithSample[]
  initialClones: StudioClonedVoice[]
  initialGenerations: AiVoiceGeneration[]
}

interface VoiceStudioProps {
  active?: boolean
  modeSwitcher?: ReactNode
  stockVoices: VoiceWithSample[]
  initialClones: StudioClonedVoice[]
  initialGenerations: AiVoiceGeneration[]
  /** Unawaited voiceover history. Only the library list calls `use()`. */
  galleryPromise?: Promise<VoiceStudioGallery>
  initialDraft?: Extract<OnboardingDraft, { mode: 'voice' }>
  initialRecreation?: VoiceRecreation
  onRecreate?: (id: string) => void
  /** Creator New Direction (flag on): the A47 studio layout (AU08 / AU10). */
  newDirection?: boolean
}

/** The three voices on the empty Voiceover stage (AU08): real stock voices, Maia first. */
const STARTER_VOICE_LABELS = ['Maia', 'Serena', 'Ethan']

function safeVoice(value: unknown): value is StudioClonedVoice {
  if (!value || typeof value !== 'object') return false
  const voice = value as Partial<StudioClonedVoice>
  return typeof voice.id === 'string'
    && typeof voice.name === 'string'
    && ['registering', 'ready', 'failed', 'deleting'].includes(voice.status ?? '')
    && (voice.sampleDurationSeconds === null || typeof voice.sampleDurationSeconds === 'number')
    && (voice.sampleUrl === null || typeof voice.sampleUrl === 'string')
    && typeof voice.creditsCharged === 'number'
    && typeof voice.creditsRefunded === 'boolean'
    && (voice.errorCode === null || ['validation', 'provider', 'timeout', 'insufficient_credits', 'credit_indeterminate'].includes(voice.errorCode ?? ''))
    && (voice.errorMessage === null || typeof voice.errorMessage === 'string')
    && typeof voice.createdAt === 'string'
    && (voice.requiresStatusRefresh === undefined || typeof voice.requiresStatusRefresh === 'boolean')
}

function revokeIfObjectUrl(url: string | null) {
  if (url?.startsWith('blob:')) URL.revokeObjectURL(url)
}

function isAmbiguousCloneLifecycle(voice: StudioClonedVoice) {
  return voice.status === 'registering'
    || voice.status === 'deleting'
    || (voice.status === 'failed'
      && (voice.errorCode === 'timeout' || voice.errorCode === 'credit_indeterminate'))
}

type PendingClone = { id: string; name: string; seenOnServer: boolean }

export function VoiceStudio({ stockVoices, initialClones, initialGenerations, galleryPromise, initialDraft, initialRecreation, onRecreate, active = true, modeSwitcher, newDirection = false }: VoiceStudioProps) {
  const { balance: availableCredits, refresh: refreshCredits } = useCreditBalance()
  const isPhone = useIsPhoneViewport()
  const [resolvedVoices, setResolvedVoices] = useState<VoiceWithSample[] | null>(null)
  const catalogVoices = resolvedVoices ?? stockVoices
  const [galleryReady, setGalleryReady] = useState(!galleryPromise)
  // A resolved gallery promise skips the Suspense fallback. A navigation
  // transition then commits the voice cards before the browser paints, so the
  // Creations skeleton never appears. Release the hold on a later task, after
  // that first paint.
  const [holdCreations, setHoldCreations] = useState(Boolean(galleryPromise))
  useEffect(() => {
    // Longer than a 40ms paint sample, so the skeleton is the first paint
    // a navigation can observe before the voice names replace it.
    const timeout = window.setTimeout(() => setHoldCreations(false), 80)
    return () => window.clearTimeout(timeout)
  }, [])
  const firstStock = useMemo<StudioVoiceSelection>(() => ({
    type: 'stock', model: stockVoiceModelId(catalogVoices[0]), voiceId: catalogVoices[0]?.id ?? 'voice_1',
  }), [catalogVoices])
  const [generations, setGenerations] = useState<AiVoiceGeneration[]>(initialGenerations)
  const generationsRef = useRef(initialGenerations)
  generationsRef.current = generations
  const [openVoiceoverId, setOpenVoiceoverId] = useState<string | null>(null)
  const [voiceoverMetadata, setVoiceoverMetadata] = useState<Record<string, { title?: string; isFavorite?: boolean }>>({})
  const [clones, setClones] = useState<StudioClonedVoice[]>(initialClones)
  const [selection, setSelection] = useState<StudioVoiceSelection>(firstStock)
  const [text, setText] = useState('')
  const [activePayloads, setActivePayloads] = useState<Set<string>>(() => new Set())
  const [playingSample, setPlayingSample] = useState<string | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [voicePickerOpen, setVoicePickerOpen] = useState(false)
  const [voicePickerTab, setVoicePickerTab] = useState<'mine' | 'stock'>('stock')
  const [resultSort, setResultSort] = useState<CreationResultSort>('newest')
  const voicePickerDialogRef = useRef<HTMLDivElement>(null)
  const [creationOpen, setCreationOpen] = useState(false)
  const [hasInitialCreationPrefill, setHasInitialCreationPrefill] = useState(false)
  const prefillAutoOpenedRef = useRef(false)
  const [expiredVoiceovers, setExpiredVoiceovers] = useState<Record<string, boolean>>({})
  const { download: downloadVoiceover, busyKey: downloadingKey, errors: downloadErrors } = useBlobDownload()

  useEffect(() => {
    if (!isPhone && voicePickerOpen) voicePickerDialogRef.current?.focus()
  }, [isPhone, voicePickerOpen])
  const [sheetInitialName, setSheetInitialName] = useState('')
  const [pendingClones, setPendingClones] = useState<Map<string, PendingClone>>(() => new Map(
    initialClones
      .filter(isAmbiguousCloneLifecycle)
      .map((voice) => [voice.id, { id: voice.id, name: voice.name, seenOnServer: true }]),
  ))
  const [autoSelectCloneId, setAutoSelectCloneId] = useState<string | null>(null)
  const sampleAudioRef = useRef<HTMLAudioElement | null>(null)
  const sampleUrlRef = useRef<string | null>(null)
  const mountedRef = useRef(true)
  const refreshEpochRef = useRef(0)
  const refreshAbortRef = useRef<AbortController | null>(null)
  const refreshCycleRef = useRef<{
    promise: Promise<VoiceLibraryRefreshResult>
    resolve: (result: VoiceLibraryRefreshResult) => void
    running: boolean
    queued: boolean
    requestsStarted: number
  } | null>(null)
  const refreshRequestIdRef = useRef(0)
  const deletionTombstonesRef = useRef(new Map<string, {
    voice: StudioClonedVoice
    afterRequestId: number
  }>())
  const selectionRevisionRef = useRef(0)
  const autoSelectRef = useRef<{ cloneId: string; revision: number } | null>(null)
  const generationAttemptsRef = useRef(new Map<string, string>())
  const activePayloadsRef = useRef(new Set<string>())

  const syncPendingClones = useCallback((voices: StudioClonedVoice[]) => {
    setPendingClones((current) => {
      const next = new Map<string, PendingClone>()
      for (const pending of current.values()) {
        if (!pending.seenOnServer && !voices.some((voice) => voice.id === pending.id)) {
          next.set(pending.id, pending)
        }
      }
      for (const voice of voices) {
        if (isAmbiguousCloneLifecycle(voice)) {
          next.set(voice.id, { id: voice.id, name: voice.name, seenOnServer: true })
        }
      }
      return next
    })
  }, [])

  const hydrateVoiceGallery = useCallback((gallery: VoiceStudioGallery) => {
    setResolvedVoices(gallery.stockVoices)
    const merged = mergeGalleryRows(generationsRef.current, gallery.initialGenerations)
    generationsRef.current = merged
    setGenerations(merged)
    setClones((current) => {
      const incomingIds = new Set(gallery.initialClones.map((voice) => voice.id))
      const localOnly = current.filter((voice) => !incomingIds.has(voice.id))
      return [...localOnly, ...gallery.initialClones]
    })
    syncPendingClones(gallery.initialClones)
    setGalleryReady(true)
  }, [syncPendingClones])

  useEffect(() => {
    if (initialRecreation) return
    const draft = initialDraft ?? consumeCreationPrefill('voice')
    if (!draft) return
    setText(draft.script)
    setHasInitialCreationPrefill(true)
  }, [initialDraft, initialRecreation])

  useEffect(() => {
    if (!isPhone || !hasInitialCreationPrefill || prefillAutoOpenedRef.current) return
    prefillAutoOpenedRef.current = true
    setCreationOpen(true)
  }, [hasInitialCreationPrefill, isPhone])

  const restoredVoice = useRef<VoiceRecreation | null>(null)
  const scriptApplied = useRef<VoiceRecreation | null>(null)
  const [recreationVoiceError, setRecreationVoiceError] = useState<string | null>(null)
  useEffect(() => {
    if (!active || !initialRecreation || restoredVoice.current === initialRecreation) return
    if (scriptApplied.current !== initialRecreation) {
      scriptApplied.current = initialRecreation
      setText(initialRecreation.script)
      setHasInitialCreationPrefill(true)
      setOpenVoiceoverId(null)
      if (isPhone) setCreationOpen(true)
    }
    const stock = catalogVoices.find(voice => voice.id === initialRecreation.voiceId && stockVoiceModelId(voice) === initialRecreation.model)
    const clone = clones.find(voice => voice.id === initialRecreation.voiceId && voice.status === 'ready')
    if (!stock && !clone && !galleryReady) return
    restoredVoice.current = initialRecreation
    setRecreationVoiceError(null)
    if (stock) setSelection({ type: 'stock', model: stockVoiceModelId(stock), voiceId: stock.id })
    else if (clone) setSelection({ type: 'clone', cloneId: clone.id })
    else setRecreationVoiceError('The original voice is unavailable. Choose an available voice before generating.')
  }, [active, initialRecreation, catalogVoices, clones, galleryReady, isPhone])

  const selectedModel = getVoiceModel(selection.type === 'clone' ? ILMU_TTS_MODEL : selection.model)
  const recreationPending = Boolean(initialRecreation && restoredVoice.current !== initialRecreation)
  const maxChars = selection.type === 'clone'
    ? STUDIO_CLONE_LIMITS.maxInputChars
    : selectedModel ? maxCharsFor(selectedModel.id) : 0
  const pendingCloneList = useMemo(
    () => [...pendingClones.values()].map(({ id, name }) => ({ id, name })),
    [pendingClones],
  )
  const visibleGenerations = useMemo(() => [...generations].sort((a, b) => {
    const direction = resultSort === 'newest' ? -1 : 1
    return direction * (Date.parse(a.created_at) - Date.parse(b.created_at))
  }), [generations, resultSort])
  const wordCount = useMemo(() => countWords(text), [text])
  const characterCount = useMemo(() => billableCharacters(text), [text])
  const charsPerCredit = selectedModel?.charsPerCredit ?? null
  const hasPricedSelectedModel = selectedModel?.available === true
    && typeof charsPerCredit === 'number'
    && charsPerCredit > 0
  const creditCost = hasPricedSelectedModel
    ? characterCount > 0 ? calculateVoiceCreditCost(selectedModel.id, characterCount) : 0
    : null
  const trimmedLength = text.trim().length
  const overCap = trimmedLength > maxChars
  const payloadKey = JSON.stringify({ text: text.trim(), voice: selection })
  const activeVoiceovers = generations.filter(generation => generation.status === 'pending' || generation.status === 'processing').length
  const currentPayloadBusy = activePayloads.has(payloadKey)
  const canSubmit = !recreationPending && !recreationVoiceError && !currentPayloadBusy && (activeVoiceovers < MAX_ACTIVE_VOICEOVERS || generationAttemptsRef.current.has(payloadKey))
    && selectedModel !== null && characterCount > 0 && !overCap
  const pendingGenerationIds = generations.filter(generation => generation.status === 'pending' || generation.status === 'processing'
    || (generation.status === 'failed' && !generation.credits_refunded && generation.credits_charged > 0 && generation.error_code !== 'validation'))
    .map(generation => generation.id).join(',')

  useEffect(() => {
    if (!active || !pendingGenerationIds) return
    const pendingIds = new Set(pendingGenerationIds.split(','))
    let checking = false
    let cancelled = false
    const poll = async () => {
      if (checking) return
      checking = true
      try {
        const response = await fetch('/api/ai-voice', { cache: 'no-store' })
        if (!response.ok) return
        const body = await response.json() as { generations?: AiVoiceGeneration[] }
        if (cancelled) return
        if (!Array.isArray(body.generations)) return
        const latest = new Map(body.generations.map(generation => [generation.id, generation]))
        setGenerations(current => current.map(generation => {
          if (!pendingIds.has(generation.id)) return generation
          return latest.get(generation.id) ?? generation
        }))
        if (body.generations.some(generation => pendingIds.has(generation.id)
          && (generation.status === 'completed' || generation.status === 'failed'))) void refreshCredits()
      } catch { /* A later read can reconcile an in-flight result. */ }
      finally { checking = false }
    }
    const timer = window.setInterval(() => void poll(), 5000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [active, pendingGenerationIds, refreshCredits])

  useEffect(() => {
    if (galleryPromise) return
    setClones(() => {
      const next = initialClones.map((voice) => {
        const tombstone = deletionTombstonesRef.current.get(voice.id)
        return tombstone ? { ...tombstone.voice, status: 'deleting' as const, sampleUrl: null } : voice
      })
      for (const [id, tombstone] of deletionTombstonesRef.current) {
        if (!next.some((voice) => voice.id === id)) {
          next.push({ ...tombstone.voice, status: 'deleting', sampleUrl: null })
        }
      }
      return next
    })
    syncPendingClones(initialClones)
  }, [galleryPromise, initialClones, syncPendingClones])

  const stopStockPreview = useCallback(() => {
    const audio = sampleAudioRef.current
    sampleAudioRef.current = null
    if (audio) {
      audio.onended = null
      audio.onerror = null
      audio.pause()
    }
    revokeIfObjectUrl(sampleUrlRef.current)
    sampleUrlRef.current = null
    if (mountedRef.current) setPlayingSample(null)
  }, [])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      stopStockPreview()
      refreshEpochRef.current += 1
      refreshAbortRef.current?.abort()
      refreshAbortRef.current = null
      const cycle = refreshCycleRef.current
      refreshCycleRef.current = null
      cycle?.resolve({ ok: false, voices: [] })
      deletionTombstonesRef.current.clear()
    }
  }, [stopStockPreview])

  useEffect(() => {
    if (!active) stopStockPreview()
  }, [active, stopStockPreview])

  useEffect(() => {
    const handleAnotherPreview = (event: Event) => {
      const token = (event as CustomEvent<string>).detail
      if (playingSample && token !== `stock:${playingSample}`) stopStockPreview()
    }
    window.addEventListener(PREVIEW_EVENT, handleAnotherPreview)
    return () => window.removeEventListener(PREVIEW_EVENT, handleAnotherPreview)
  }, [playingSample, stopStockPreview])

  const reconcileAutoSelection = useCallback((nextVoices: StudioClonedVoice[]) => {
    const pending = autoSelectRef.current
    if (!pending) return
    const voice = nextVoices.find((item) => item.id === pending.cloneId)
    if (voice?.status === 'ready') {
      if (selectionRevisionRef.current === pending.revision) {
        setSelection({ type: 'clone', cloneId: voice.id })
      }
      setAutoSelectCloneId(null)
      autoSelectRef.current = null
    } else if (voice?.status === 'failed' && !isAmbiguousCloneLifecycle(voice)) {
      setAutoSelectCloneId(null)
      autoSelectRef.current = null
    }
  }, [])

  const runVoiceRefresh = useCallback(async (): Promise<VoiceLibraryRefreshResult> => {
    const epoch = ++refreshEpochRef.current
    const requestId = ++refreshRequestIdRef.current
    const controller = new AbortController()
    refreshAbortRef.current = controller
    try {
      const response = await fetch('/api/voices', { signal: controller.signal })
      const body = await response.json().catch(() => ({}))
      if (!response.ok || !Array.isArray(body.voices)) throw new Error('refresh failed')
      const nextVoices: StudioClonedVoice[] = body.voices.filter(safeVoice)
      if (!mountedRef.current || epoch !== refreshEpochRef.current) return { ok: false, voices: [] }

      for (const [id, tombstone] of deletionTombstonesRef.current) {
        const serverIndex = nextVoices.findIndex((voice) => voice.id === id)
        const serverVoice = serverIndex >= 0 ? nextVoices[serverIndex] : undefined
        const isPostDeleteResponse = requestId > tombstone.afterRequestId
        if (isPostDeleteResponse && (!serverVoice || serverVoice.status !== 'ready')) {
          deletionTombstonesRef.current.delete(id)
          continue
        }
        const deletingVoice = { ...tombstone.voice, status: 'deleting' as const, sampleUrl: null }
        if (serverIndex >= 0) nextVoices[serverIndex] = deletingVoice
        else nextVoices.unshift(deletingVoice)
      }

      setClones(nextVoices)
      syncPendingClones(nextVoices)
      reconcileAutoSelection(nextVoices)
      return { ok: true, voices: nextVoices }
    } catch {
      if (!controller.signal.aborted && mountedRef.current && epoch === refreshEpochRef.current) {
        toast.error('Could not refresh your voices. We will keep trying safely.')
      }
      return { ok: false, voices: [] }
    } finally {
      if (refreshAbortRef.current === controller) refreshAbortRef.current = null
    }
  }, [reconcileAutoSelection, syncPendingClones])

  const refreshVoices = useCallback((): Promise<VoiceLibraryRefreshResult> => {
    const activeCycle = refreshCycleRef.current
    if (activeCycle) {
      // Same-tick callers share the scheduled request. Callers arriving during the
      // request collapse into one trailing refresh for the newest durable state.
      if (activeCycle.running && activeCycle.requestsStarted < 2) activeCycle.queued = true
      return activeCycle.promise
    }

    let resolveCycle: (result: VoiceLibraryRefreshResult) => void = () => undefined
    const promise = new Promise<VoiceLibraryRefreshResult>((resolve) => { resolveCycle = resolve })
    const cycle = { promise, resolve: resolveCycle, running: false, queued: false, requestsStarted: 0 }
    refreshCycleRef.current = cycle

    queueMicrotask(() => {
      if (refreshCycleRef.current !== cycle || !mountedRef.current) {
        cycle.resolve({ ok: false, voices: [] })
        return
      }
      cycle.running = true
      void (async () => {
        let result: VoiceLibraryRefreshResult = { ok: false, voices: [] }
        do {
          cycle.queued = false
          cycle.requestsStarted += 1
          result = await runVoiceRefresh()
        } while (mountedRef.current && refreshCycleRef.current === cycle && cycle.queued && cycle.requestsStarted < 2)
        return result
      })().then((result) => {
        if (refreshCycleRef.current === cycle) refreshCycleRef.current = null
        cycle.resolve(result)
      })
    })

    return promise
  }, [runVoiceRefresh])

  useEffect(() => {
    if (selection.type !== 'clone') return
    const selected = clones.find((voice) => voice.id === selection.cloneId)
    if (!selected || selected.status !== 'ready') setSelection(firstStock)
  }, [clones, firstStock, selection])

  const selectStock = (voice: VoiceWithSample) => {
    restoredVoice.current = initialRecreation ?? null
    setRecreationVoiceError(null)
    selectionRevisionRef.current += 1
    autoSelectRef.current = null
    setAutoSelectCloneId(null)
    setSelection({ type: 'stock', model: stockVoiceModelId(voice), voiceId: voice.id })
  }

  const selectClone = (cloneId: string) => {
    restoredVoice.current = initialRecreation ?? null
    setRecreationVoiceError(null)
    selectionRevisionRef.current += 1
    autoSelectRef.current = null
    setAutoSelectCloneId(null)
    setSelection({ type: 'clone', cloneId })
  }

  const toggleSample = (voice: VoiceWithSample) => {
    if (!active || !voice.sampleUrl) return
    if (playingSample === voice.id) {
      stopStockPreview()
      return
    }
    window.dispatchEvent(new CustomEvent(PREVIEW_EVENT, { detail: `stock:${voice.id}` }))
    stopStockPreview()
    const sourceUrl = voice.sampleUrl
    const audio = new Audio(sourceUrl)
    const clearIfCurrent = () => {
      if (sampleAudioRef.current === audio) stopStockPreview()
    }
    audio.onended = clearIfCurrent
    audio.onerror = clearIfCurrent
    sampleAudioRef.current = audio
    sampleUrlRef.current = sourceUrl
    setPlayingSample(voice.id)
    void audio.play().catch(clearIfCurrent)
  }

  const handleGenerate = async (): Promise<SubmitResult> => {
    if (!canSubmit || activePayloadsRef.current.has(payloadKey)) return submitRefused('Add a script and choose an available voice, or wait for a voiceover to finish.')
    const inputText = text.trim()
    const attemptId = generationAttemptsRef.current.get(payloadKey) ?? crypto.randomUUID()
    generationAttemptsRef.current.set(payloadKey, attemptId)
    activePayloadsRef.current.add(payloadKey)
    setActivePayloads(new Set(activePayloadsRef.current))

    const optimisticVoiceLabel = selection.type === 'clone'
      ? clones.find((voice) => voice.id === selection.cloneId)?.name ?? 'Cloned voice'
      : catalogVoices.find((voice) => voice.id === selection.voiceId && stockVoiceModelId(voice) === selection.model)?.label ?? 'Stock voice'
    const optimisticGeneration: AiVoiceGeneration = {
      id: attemptId,
      model: selection.type === 'clone' ? ILMU_TTS_MODEL : selection.model,
      voice_id: selection.type === 'clone' ? selection.cloneId : selection.voiceId,
      voice_label: optimisticVoiceLabel,
      input_text: inputText,
      word_count: countWords(inputText),
      char_count: billableCharacters(inputText),
      credits_charged: creditCost ?? 0,
      credits_refunded: false,
      status: 'pending',
      audio_format: selectedModel?.outputFormat ?? null,
      duration_sec: null,
      error_code: null,
      error_message: null,
      created_at: new Date().toISOString(),
      completed_at: null,
      audioUrl: null,
    }
    setGenerations((current) => current.some((generation) => generation.id === attemptId)
      ? current.map((generation) => generation.id === attemptId ? optimisticGeneration : generation)
      : [optimisticGeneration, ...current])

    try {
      const response = await fetch('/api/v1/ai-voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ generationId: attemptId, text: inputText, voice: selection }),
      })
      const body = await response.json().catch(() => ({}))
      if (response.status === 202 || body.outcome === 'pending') {
        if (body.generation?.id === attemptId) {
          setGenerations((current) => current.map((generation) => generation.id === attemptId
            ? { ...body.generation, audioUrl: body.audioUrl ?? null }
            : generation))
        }
        return submitRefused(body.error ?? 'The generation outcome is unconfirmed and is still being processed. Retry safely with the same request.')
      }
      if (!response.ok) {
        const confirmedFailure = response.status < 500 || response.status === 502 || body.outcome === 'failed'
        if (confirmedFailure) {
          setGenerations((current) => current.filter((generation) => generation.id !== attemptId))
        }
        if (confirmedFailure) {
          if (generationAttemptsRef.current.get(payloadKey) === attemptId) generationAttemptsRef.current.delete(payloadKey)
        }
        return submitRefused(body.error ?? 'Generation failed')
      }
      if (!body.generation || body.generation.id !== attemptId) {
        return submitRefused('The generation outcome is unconfirmed. Refresh before starting another attempt.')
      }
      if (generationAttemptsRef.current.get(payloadKey) === attemptId) generationAttemptsRef.current.delete(payloadKey)
      setGenerations((current) => current.some((generation) => generation.id === attemptId)
        ? current.map((generation) => generation.id === attemptId
          ? { ...body.generation, audioUrl: body.audioUrl }
          : generation)
        : [{ ...body.generation, audioUrl: body.audioUrl }, ...current])
      setText(current => current.trim() === inputText ? '' : current)
      toast.success('Voiceover ready')
      return submitAccepted()
    } catch {
      return submitRefused('Network error — the outcome is unconfirmed. Retry safely with the same request.')
    } finally {
      activePayloadsRef.current.delete(payloadKey)
      setActivePayloads(new Set(activePayloadsRef.current))
    }
  }

  const generateAndToast = async (): Promise<SubmitResult> => {
    const result = await handleGenerate()
    if (!result.accepted) {
      if (result.detail) toast.error(result.reason, { description: result.detail })
      else toast.error(result.reason)
    }
    return result
  }

  const handleDeleteGeneration = async (id: string) => {
    const removed = generations.find((generation) => generation.id === id)
    setGenerations((current) => current.filter((generation) => generation.id !== id))
    let ok = false
    try {
      const response = await fetch(`/api/v1/ai-voice/${id}`, { method: 'DELETE' })
      ok = response.ok || response.status === 404
      if (!ok) {
        const body = await response.json().catch(() => ({}))
        toast.error(body.error ?? 'Could not delete that generation')
      }
    } catch {
      toast.error('Network error — the voiceover was not deleted')
    }
    if (!ok && removed) {
      setGenerations((current) => current.some((generation) => generation.id === id)
        ? current
        : [...current, removed].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)))
    }
    if (ok) setOpenVoiceoverId(current => current === id ? null : current)
  }

  const mediaItems: MediaLibraryItem[] = generations.map(generation => {
    const item = normalizeVoice({ ...generation }, null, generation.audioUrl ?? null)
    return { ...item, title: voiceoverMetadata[generation.id]?.title ?? item.title, isFavorite: voiceoverMetadata[generation.id]?.isFavorite ?? false }
  })
  const openItem = mediaItems.find(item => item.id === openVoiceoverId) ?? null
  const updateVoiceoverMetadata = async (item: MediaLibraryItem, update: { title?: string; isFavorite?: boolean }) => {
    const response = await fetch(`/api/media-library/voice/${item.id}/metadata`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName: update.title, isFavorite: update.isFavorite, audioSourceKind: 'voiceover' }) })
    const body = await response.json().catch(() => ({})) as { error?: string; metadata?: { displayName?: string; isFavorite?: boolean } }
    if (!response.ok) throw new Error(body.error ?? 'Could not save creation details.')
    setVoiceoverMetadata(current => ({ ...current, [item.id]: { title: body.metadata?.displayName ?? update.title ?? current[item.id]?.title, isFavorite: body.metadata?.isFavorite ?? update.isFavorite ?? current[item.id]?.isFavorite } }))
  }

  const openCreate = (name = '') => {
    setSheetInitialName(name)
    setSheetOpen(true)
    setVoicePickerOpen(true)
  }

  const handleCreateStarted = (attempt: VoiceCloneCreateAttempt) => {
    setPendingClones((current) => new Map(current).set(attempt.cloneId, {
      id: attempt.cloneId,
      name: attempt.name,
      seenOnServer: false,
    }))
    autoSelectRef.current = { cloneId: attempt.cloneId, revision: selectionRevisionRef.current }
    setAutoSelectCloneId(attempt.cloneId)
    setVoicePickerTab('mine')
    setSheetOpen(false)
    setVoicePickerOpen(true)
    if (isPhone) setCreationOpen(true)
  }

  const handleCreated = (voice: StudioClonedVoice) => {
    if (voice.status === 'ready') {
      setPendingClones((current) => {
        const next = new Map(current)
        next.delete(voice.id)
        return next
      })
    } else if (isAmbiguousCloneLifecycle(voice)) {
      setPendingClones((current) => new Map(current).set(voice.id, {
        id: voice.id,
        name: voice.name,
        seenOnServer: true,
      }))
    }
    reconcileAutoSelection([voice])
    setClones((current) => {
      return current.some((item) => item.id === voice.id)
        ? current.map((item) => item.id === voice.id ? voice : item)
        : [voice, ...current]
    })
  }

  const handleCreateFinished = (result: VoiceCloneCreateResult) => {
    if (result.outcome !== 'ambiguous') {
      setPendingClones((current) => {
        const next = new Map(current)
        next.delete(result.cloneId)
        return next
      })
    }
    if (result.outcome === 'definitive-failure' && autoSelectRef.current?.cloneId === result.cloneId) {
      autoSelectRef.current = null
      setAutoSelectCloneId(null)
    }
    void refreshCredits()
    void refreshVoices()
  }

  const handlePendingResolved = useCallback((voice: StudioClonedVoice) => {
    if (isAmbiguousCloneLifecycle(voice)) return
    setPendingClones((current) => {
      const next = new Map(current)
      next.delete(voice.id)
      return next
    })
    reconcileAutoSelection([voice])
  }, [reconcileAutoSelection])

  const handleSheetOpenChange = (open: boolean) => {
    setSheetOpen(open)
    if (!open) void refreshVoices()
  }

  const handleCloneDeleted = (id: string) => {
    setClones((current) => current.filter((voice) => voice.id !== id))
    if (selection.type === 'clone' && selection.cloneId === id) setSelection(firstStock)
  }

  const handleCloneDeleteStarted = (id: string) => {
    const voice = clones.find((item) => item.id === id)
    if (voice) {
      deletionTombstonesRef.current.set(id, {
        voice: { ...voice, status: 'deleting', sampleUrl: null },
        afterRequestId: refreshRequestIdRef.current,
      })
      setClones((current) => current.map((item) => item.id === id
        ? { ...item, status: 'deleting', sampleUrl: null }
        : item))
    }
    if (selection.type === 'clone' && selection.cloneId === id) setSelection(firstStock)
  }

  const selectedStockVoice = selection.type === 'stock'
    ? catalogVoices.find((voice) => voice.id === selection.voiceId && stockVoiceModelId(voice) === selection.model)
    : null
  const selectedVoiceLabel = selection.type === 'clone'
    ? clones.find((voice) => voice.id === selection.cloneId)?.name ?? 'Cloned voice'
    : selectedStockVoice?.label ?? 'Stock voice'
  const selectedVoiceKind = selection.type === 'clone'
    ? 'Cloned voice'
    : selectedStockVoice
      ? `${selectedStockVoice.providerLabel} · ${selectedStockVoice.characteristics}`
      : selectedModel?.name ?? 'Stock voice'

  const openCloneFromPicker = (name = '') => {
    openCreate(name)
  }

  const closeVoicePicker = () => {
    if (sheetOpen) void refreshVoices()
    setSheetOpen(false)
    setVoicePickerOpen(false)
  }

  const voiceLibrary = (
    <VoiceLibrary
      active={active}
      voices={clones}
      pendingClones={pendingCloneList}
      availableCredits={availableCredits}
      activeCloneId={selection.type === 'clone' ? selection.cloneId : null}
      autoSelectCloneId={autoSelectCloneId}
      onSelect={(cloneId) => {
        selectClone(cloneId)
        setVoicePickerOpen(false)
      }}
      onCreate={openCloneFromPicker}
      onChanged={refreshVoices}
      onPendingResolved={handlePendingResolved}
      onDeleteStarted={handleCloneDeleteStarted}
      onDeleted={handleCloneDeleted}
    />
  )

  const stockVoiceOptions = (
    <div data-testid="stock-voice-groups" className="grid min-w-0 grid-cols-1 gap-4">
      {STOCK_VOICE_GROUPS.map((group) => {
        const voices = catalogVoices.filter((voice) => voice.group === group.id)
        if (voices.length === 0) return null
        const headingId = `stock-voice-group-${group.id}`
        return (
          <section key={group.id} aria-labelledby={headingId} className="space-y-2">
            <h4 id={headingId} className="font-display text-base font-medium text-foreground">{group.label}</h4>
            <div className="grid grid-cols-1 gap-2">
              {voices.map((voice) => {
                const voiceModelId = stockVoiceModelId(voice)
                const cardId = `stock-voice-${voice.slug}`
                const selected = selection.type === 'stock'
                  && selection.model === voiceModelId
                  && selection.voiceId === voice.id
                return (
                  <div
                    key={`${voiceModelId}:${voice.id}`}
                    className={`flex items-stretch gap-2 rounded-lg border p-3 transition-colors ${
                      selected ? 'border-primary bg-primary/5' : 'border-border bg-card hover:border-foreground/40'
                    }`}
                  >
                    <ProviderMark provider={stockVoiceProviderMark(voice)} className="self-start" />
                    <button
                      type="button"
                      aria-label={`Select ${voice.label}`}
                      aria-describedby={`${cardId}-metadata ${cardId}-description ${cardId}-best-for`}
                      onClick={() => {
                        selectStock(voice)
                        setVoicePickerOpen(false)
                      }}
                      aria-pressed={selected}
                      className="min-h-[44px] min-w-0 flex-1 text-left"
                    >
                      <span className="block text-sm font-medium text-foreground">
                        {voice.label}{selected && <span className="ml-2 text-xs font-normal text-muted-foreground">Selected</span>}
                      </span>
                      <span id={`${cardId}-metadata`} className="mt-1 block text-xs text-muted-foreground">
                        {voice.providerLabel} · {voice.gender} · {voice.group === 'malaysian-local' ? 'Malaysian · ' : ''}{voice.languageOrCharacter}
                      </span>
                      <span id={`${cardId}-description`} className="mt-1 block text-xs leading-relaxed text-muted-foreground">{voice.characteristics}</span>
                      <span id={`${cardId}-best-for`} className="mt-2 block text-xs font-medium text-foreground">Best for: {voice.bestFor.join(' · ')}</span>
                    </button>
                    {voice.sampleUrl && (
                      <button
                        type="button"
                        aria-label={`${playingSample === voice.id ? 'Pause' : 'Play'} ${voice.label} sample`}
                        onClick={() => toggleSample(voice)}
                        className="flex h-11 w-11 shrink-0 items-center justify-center self-center rounded-sm border border-transparent text-muted-foreground hover:border-border hover:bg-muted hover:text-foreground"
                      >
                        {playingSample === voice.id
                          ? <Square className="h-3 w-3" aria-hidden="true" />
                          : <Play className="h-3 w-3" aria-hidden="true" />}
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          </section>
        )
      })}
    </div>
  )

  const cloneSheet = (
    <VoiceCloneSheet
      open={sheetOpen}
      initialName={sheetInitialName}
      availableCredits={availableCredits}
      onOpenChange={handleSheetOpenChange}
      onCreateStarted={handleCreateStarted}
      onCreated={handleCreated}
      onCreateFinished={handleCreateFinished}
    />
  )

  const voicePickerContent = (
    <div className="space-y-4">
      <Button
        type="button"
        onClick={() => openCloneFromPicker()}
        disabled={availableCredits !== null && availableCredits < VOICE_CLONE_COST}
        className="min-h-[44px] w-full"
      >
        <Plus className="mr-2 h-4 w-4" aria-hidden="true" /> New voice clone — {formatUsageDollars(VOICE_CLONE_COST)}
      </Button>

      <Tabs
        value={voicePickerTab}
        onValueChange={(value) => {
          if (value === 'mine' || value === 'stock') setVoicePickerTab(value)
        }}
      >
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="mine">My voices</TabsTrigger>
          <TabsTrigger value="stock">Stock voices</TabsTrigger>
        </TabsList>
        <TabsContent value="mine" forceMount className="pt-2 data-[state=inactive]:hidden">{voiceLibrary}</TabsContent>
        <TabsContent value="stock" className="pt-2">{stockVoiceOptions}</TabsContent>
      </Tabs>
    </div>
  )

  const voicePickerBody = (
    <>
      <div hidden={sheetOpen}>{voicePickerContent}</div>
      {cloneSheet}
    </>
  )

  const voicePickerTitle = sheetOpen ? 'Clone your voice' : 'Choose a voice'
  const voicePickerDescription = sheetOpen
    ? 'Name it, add a clear sample, then review the usage reservation.'
    : 'Preview a stock voice or use one cloned from your own sample.'

  const voicePicker = isPhone ? (
    <section
      id="voice-picker"
      aria-label={voicePickerTitle}
      hidden={!voicePickerOpen}
      className="space-y-4 rounded-lg border border-border bg-background p-3"
    >
      <div>
        {sheetOpen && (
          <button
            type="button"
            onClick={() => setSheetOpen(false)}
            aria-label="Back to choose a voice"
            className="mb-3 text-sm font-medium text-primary hover:underline"
          >
            ← Choose a voice
          </button>
        )}
        <h3 className="text-base font-semibold text-foreground">{voicePickerTitle}</h3>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          {voicePickerDescription}
        </p>
      </div>
      {voicePickerBody}
    </section>
  ) : (
    <div
      hidden={!voicePickerOpen}
      className="fixed inset-0 z-50"
      onKeyDown={(event) => {
        if (event.key === 'Escape') closeVoicePicker()
      }}
    >
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-black/80"
        onClick={closeVoicePicker}
      />
      <div
        ref={voicePickerDialogRef}
        id="voice-picker"
        role="dialog"
        aria-modal="true"
        aria-labelledby="voice-picker-title"
        aria-describedby="voice-picker-description"
        tabIndex={-1}
        className="fixed left-1/2 top-1/2 flex max-h-[min(82vh,52rem)] w-[calc(100%-2rem)] max-w-3xl -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-lg border border-border bg-card shadow-lg"
      >
        <div className="border-b border-border px-6 pb-4 pt-6">
          {sheetOpen && (
            <button
              type="button"
              onClick={() => setSheetOpen(false)}
              aria-label="Back to choose a voice"
              className="mb-3 text-sm font-medium text-primary hover:underline"
            >
              ← Choose a voice
            </button>
          )}
          <h2 id="voice-picker-title" className="text-lg font-semibold leading-none tracking-tight">{voicePickerTitle}</h2>
          <p id="voice-picker-description" className="mt-2 text-sm text-muted-foreground">
            {voicePickerDescription}
          </p>
        </div>
        <button
          type="button"
          aria-label="Close"
          onClick={closeVoicePicker}
          className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-sm opacity-70 transition-opacity hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
        <div className="min-h-0 overflow-y-auto px-6 py-5">{voicePickerBody}</div>
      </div>
    </div>
  )

  const composerFields = (
    <>
      {recreationPending && <p role="status" className="text-sm text-muted-foreground">Loading the original voice…</p>}
      <section>
        <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Voice</div>
        <Button
          type="button"
          variant="outline"
          onClick={() => setVoicePickerOpen((current) => !current)}
          aria-label={`Choose voice. ${selectedVoiceLabel} selected`}
          aria-expanded={voicePickerOpen}
          aria-controls="voice-picker"
          className="h-auto min-h-[56px] w-full justify-between rounded-xl px-3 py-2 text-left lg:rounded-sm"
        >
          <span className="flex min-w-0 items-center gap-3">
            {selectedStockVoice ? (
              <ProviderMark provider={stockVoiceProviderMark(selectedStockVoice)} className="h-9 w-9" />
            ) : (
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted text-foreground">
                <AudioLines className="h-4 w-4" aria-hidden="true" />
              </span>
            )}
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-foreground">{selectedVoiceLabel}</span>
              <span className="block truncate text-xs font-normal text-muted-foreground">{selectedVoiceKind}</span>
            </span>
          </span>
          <ChevronDown
            className={`ml-3 h-4 w-4 shrink-0 text-muted-foreground transition-transform ${voicePickerOpen ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </Button>
        {voicePicker}
      </section>

      <section>
        <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Script</div>
        <Textarea
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Paste or write the script to voice — Bahasa Melayu, English, or both…"
          minRows={8}
          maxRows={24}
          expandLabel="Edit script"
          className="rounded-xl lg:rounded-sm"
        />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className={overCap ? 'text-destructive' : ''}>
            {wordCount.toLocaleString()} words · {characterCount.toLocaleString()}/{maxChars.toLocaleString()} billable characters{overCap && ' — over the model limit'}
          </span>
          <span data-testid="credit-cost" className="font-medium text-foreground">
            {creditCost === null
              ? 'Pricing unavailable'
              : creditCost > 0 ? formatUsageDollars(creditCost) : '—'}
          </span>
        </div>
      </section>
    </>
  )

  const generateButton = (onGenerate: () => Promise<SubmitResult>) => (
    <>
    {recreationVoiceError && <p role="alert" className="text-sm text-destructive">{recreationVoiceError}</p>}
    <Button onClick={onGenerate} disabled={!canSubmit} aria-busy={currentPayloadBusy} className="h-auto min-h-[44px] w-full whitespace-normal rounded-xl py-2 lg:rounded-sm">
      {currentPayloadBusy
        ? <><Loader2 className="mr-2 h-4 w-4 shrink-0 animate-spin" aria-hidden="true" /> Generating… long scripts can take a few minutes</>
        : `Generate voiceover${creditCost && creditCost > 0 ? ` — ${formatUsageDollars(creditCost)}` : ''}${activeVoiceovers > 0 ? ` · ${activeVoiceovers}/${MAX_ACTIVE_VOICEOVERS} active` : ''}`}
    </Button>
    </>
  )
  // ENG-1142 (b): "about X% of your week" under the legacy button too.
  const generateButtonHint = <UsageCostHint cents={creditCost} className="mt-2 text-center" />

  // The phone results view does not mount the composer until its creation sheet opens.
  // Keep one hidden library alive between openings so pending clone polling continues.
  const backgroundVoiceLibrary = isPhone && !creationOpen && (
    <div hidden aria-hidden="true">{voiceLibrary}</div>
  )

  const voiceoverSkeleton = (
    <div aria-busy="true">
      <GallerySkeleton label="Loading voiceovers" />
    </div>
  )
  const voiceGallery = (gallery: ReactNode) => (
    galleryPromise ? (
      <StreamedGallery
        promise={galleryPromise}
        onReady={hydrateVoiceGallery}
        fallback={voiceoverSkeleton}
      >
        {galleryReady && !holdCreations ? gallery : voiceoverSkeleton}
      </StreamedGallery>
    ) : gallery
  )

  if (newDirection) {
    const listed = visibleGenerations.filter((generation) => generation.status !== 'failed')
    const starterVoices = [
      ...STARTER_VOICE_LABELS.map((label) => catalogVoices.find((voice) => voice.label === label)),
      ...catalogVoices,
    ].filter((voice, index, all): voice is VoiceWithSample => Boolean(voice) && all.indexOf(voice) === index).slice(0, 3)
    const creditsLabel = creditCost === null
      ? 'Pricing unavailable'
      : creditCost > 0 ? formatUsageDollars(creditCost) : '—'
    const panel = <>
      {modeSwitcher}
      {recreationPending && <p role="status" className="type-body-sm text-muted-foreground">Loading the original voice…</p>}
      {recreationVoiceError && <p role="alert" className="type-body-sm text-destructive">{recreationVoiceError}</p>}
      <section className="flex flex-col gap-2">
        <button
          type="button"
          onClick={() => setVoicePickerOpen((current) => !current)}
          aria-label={`Choose voice. ${selectedVoiceLabel} selected`}
          aria-expanded={voicePickerOpen}
          aria-controls="voice-picker"
          className="a47-press flex min-h-[60px] w-full items-center gap-3 rounded-control bg-muted px-4 py-2 text-left hover-fine:bg-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
        >
          {selectedStockVoice ? (
            <ProviderMark provider={stockVoiceProviderMark(selectedStockVoice)} className="size-9" />
          ) : (
            <span className="flex size-9 shrink-0 items-center justify-center rounded-pill bg-card text-foreground">
              <AudioLines className="size-4" aria-hidden="true" />
            </span>
          )}
          <span className="min-w-0 flex-1">
            <span className="type-caption block text-muted-foreground">Voice</span>
            <span className="type-label-md block truncate text-foreground">{selectedVoiceLabel}</span>
            <span className="type-caption block truncate text-muted-foreground">{selectedVoiceKind}</span>
          </span>
          <ChevronDown className={`size-[18px] shrink-0 text-foreground transition-transform motion-reduce:transition-none ${voicePickerOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
        {voicePicker}
      </section>
      <section className="flex flex-col gap-2">
        <label htmlFor="voiceover-script" className="type-label-md text-foreground">Script</label>
        <Textarea
          id="voiceover-script"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="Paste or write the script to voice — Bahasa Melayu, English, or both…"
          minRows={8}
          maxRows={24}
          expandLabel="Edit script"
          className="type-body-md rounded-control border-0 bg-muted placeholder:text-placeholder"
        />
        <div className="type-caption flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-muted-foreground">
          <span className={overCap ? 'text-destructive' : ''}>
            {wordCount.toLocaleString()} words · {characterCount.toLocaleString()} of {maxChars.toLocaleString()} characters{overCap && ' — over the model limit'}
          </span>
          <span data-testid="credit-cost" className="text-foreground">{creditsLabel}</span>
        </div>
      </section>
      <div className="flex flex-col gap-2">
        <GenerateButton
          state={currentPayloadBusy ? 'loading' : canSubmit ? 'default' : 'disabled'}
          credits={creditsLabel}
          label="Generate voiceover"
          loadingLabel="Generating…"
          onClick={() => void generateAndToast()}
        />
        <UsageCostHint cents={creditCost} className="type-caption" />
        {currentPayloadBusy && <p className="type-caption text-muted-foreground">Long scripts can take a few minutes.</p>}
        {activeVoiceovers > 0 && <p className="type-caption text-muted-foreground">{activeVoiceovers} of {MAX_ACTIVE_VOICEOVERS} voiceovers running</p>}
      </div>
    </>
    const stage = voiceGallery(
      <Tabs value="creations" className="flex min-h-0 flex-1 flex-col">
        <StageHeader tab="creations" count={listed.length} noun="voiceover" templatesLabel={null} sort={resultSort} onSortChange={setResultSort} />
        <StagePanel value="creations">
          {listed.length === 0 ? (
            <div className="mx-auto flex w-full max-w-5xl flex-col items-center gap-10 py-6">
              <StudioIntro as="h1" title="Audio Studio" subtitle="Find your voice. Hear each one before you pick." />
              <StageGrid label="Starter voices">
                {starterVoices.map((voice) => {
                  const voiceModelId = stockVoiceModelId(voice)
                  return (
                    <VoiceCard
                      key={`${voiceModelId}:${voice.id}`}
                      name={voice.label}
                      descriptor={voice.characteristics}
                      picked={selection.type === 'stock' && selection.model === voiceModelId && selection.voiceId === voice.id}
                      onPick={() => selectStock(voice)}
                      onPlay={voice.sampleUrl ? () => toggleSample(voice) : undefined}
                      playing={playingSample === voice.id}
                    />
                  )
                })}
              </StageGrid>
            </div>
          ) : (
            <ul role="list" aria-label="Voiceover library" className={SAVED_GRID_CLASS}>
              {listed.map((generation) => {
                const working = generation.status === 'pending' || generation.status === 'processing'
                const format = generation.audio_format === 'wav' ? 'WAV' : 'MP3'
                const title = voiceoverMetadata[generation.id]?.title
                const voiceLabel = generation.voice_label ?? catalogVoices.find((voice) => voice.id === generation.voice_id)?.label ?? generation.voice_id
                const characters = generation.char_count ?? Array.from(generation.input_text.trim()).length
                const key = `voice:${generation.id}`
                return (
                  <li key={generation.id}>
                    <SavedAudioCard
                      onRecreate={onRecreate ? () => onRecreate(generation.id) : undefined}
              mediaKey={key}
                      title={title ?? generation.input_text}
                      description={title ? generation.input_text : null}
                      meta={[
                        voiceLabel,
                        `${characters.toLocaleString()} characters`,
                        formatUsageDollars(generation.credits_charged),
                        generation.duration_sec ? `~${Math.round(generation.duration_sec)} s` : null,
                        generation.audio_format ? format : null,
                        new Date(generation.created_at).toLocaleString(),
                      ].filter(Boolean).join(' · ')}
                      openLabel={`Open voiceover: ${generation.input_text}`}
                      onOpen={() => setOpenVoiceoverId(generation.id)}
                      state={working ? 'working' : 'ready'}
                      statusLabel="Generating…"
                      note={expiredVoiceovers[generation.id] ? 'This playback link has expired. Refresh the page to get a fresh one.' : null}
                      audioUrl={generation.status === 'completed' && !expiredVoiceovers[generation.id] ? generation.audioUrl ?? null : null}
                      active={active}
                      durationHint={generation.duration_sec}
                      onAudioError={() => setExpiredVoiceovers((value) => ({ ...value, [generation.id]: true }))}
                      download={generation.status === 'completed' && generation.audioUrl ? {
                        label: `Download ${format}`,
                        busy: downloadingKey === key,
                        error: downloadErrors[key] ?? null,
                        onDownload: () => void downloadVoiceover(key, generation.audioUrl!, `voiceover-${generation.id.slice(0, 8)}.${format.toLowerCase()}`),
                      } : undefined}
                      onDelete={working ? undefined : () => void handleDeleteGeneration(generation.id)}
                      deleteLabel="Delete generation"
                      extra={generation.sourceLabel ? <p className="type-caption text-stage-muted">{generation.sourceLabel}</p> : undefined}
                    />
                  </li>
                )
              })}
            </ul>
          )}
        </StagePanel>
      </Tabs>,
    )
    return (
      <>
        <StudioShell responsive panelLabel="Voice creation controls" stageLabel="Voice creations library" panel={panel} stage={stage} />
        {backgroundVoiceLibrary}
        <MediaDetailDialog appearance="new-direction" open={Boolean(openItem)} item={openItem} items={mediaItems} onOpenChange={open => { if (!open) setOpenVoiceoverId(null) }} onOpenItem={item => setOpenVoiceoverId(item.id)} onUpdate={updateVoiceoverMetadata} onDelete={async item => { await handleDeleteGeneration(item.id) }} onCreate={item => { setText(item.prompt ?? ''); setOpenVoiceoverId(null) }} />
      </>
    )
  }

  if (isPhone) {
    return (
      <>
        <div className="flex mobile-shell-min-height flex-col bg-background text-foreground">
          {modeSwitcher && <div className="py-3">{modeSwitcher}</div>}
          <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-border bg-background/95 py-3 backdrop-blur-sm">
            <h2 className="font-display text-lg font-semibold text-foreground">My voiceovers</h2>
            {generations.length > 0 && (
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">{generations.length}</span>
            )}
          </div>
          <div className="flex-1 py-4">
            {voiceGallery(<VoiceHistoryList active={active} generations={visibleGenerations} voices={catalogVoices} onOpen={generation => setOpenVoiceoverId(generation.id)} onDelete={handleDeleteGeneration} showHeading={false} />)}
          </div>
          <CreationSheet
            open={active && creationOpen}
            onOpenChange={(open) => {
              setCreationOpen(open)
              if (!open) setVoicePickerOpen(false)
            }}
            title="New voiceover"
            description="Choose a voice and write the script you want to hear."
            triggerLabel="Create voiceover"
          >
            {(submit) => <div className="space-y-6">{modeSwitcher}{composerFields}{generateButton(() => submit(handleGenerate))}{generateButtonHint}</div>}
          </CreationSheet>
        </div>
        {backgroundVoiceLibrary}
      </>
    )
  }

  return (
    <>
      <div className="hidden min-h-0 flex-1 overflow-hidden bg-background px-3 pb-3 pt-1 text-foreground lg:block xl:px-5 xl:pb-5 xl:pt-1">
        <div className="mx-auto flex h-full min-h-0 w-full max-w-[96rem] gap-4 xl:gap-5">
          <section aria-label="Voice creation controls" className="flex w-[320px] flex-shrink-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-[0_8px_30px_rgba(20,20,20,0.05)] xl:w-[360px]">
            <div className="border-b border-border px-6 py-5">
              {modeSwitcher ?? <h2 className="text-xl font-semibold tracking-[-0.02em] text-foreground">Create voiceover</h2>}
            </div>
            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">{composerFields}</div>
            <div className="flex-shrink-0 border-t border-border px-6 py-4">{generateButton(generateAndToast)}{generateButtonHint}</div>
          </section>

          <section aria-label="Voice creations library" className="relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-[0_8px_30px_rgba(20,20,20,0.05)]">
            <CreationResultsToolbar
              resultCount={visibleGenerations.length}
              itemLabel="voiceover"
              sort={resultSort}
              onSortChange={setResultSort}
              showViewToggle={false}
            />
            <div className="min-h-0 flex-1 overflow-y-auto bg-background/40 px-4 py-4 xl:px-6 xl:py-5">
              {voiceGallery(<VoiceHistoryList active={active} generations={visibleGenerations} voices={catalogVoices} onOpen={generation => setOpenVoiceoverId(generation.id)} onDelete={handleDeleteGeneration} showHeading={false} />)}
            </div>
          </section>
        </div>
      </div>
      {backgroundVoiceLibrary}
      <MediaDetailDialog open={Boolean(openItem)} item={openItem} items={mediaItems} onOpenChange={open => { if (!open) setOpenVoiceoverId(null) }} onOpenItem={item => setOpenVoiceoverId(item.id)} onUpdate={updateVoiceoverMetadata} onDelete={async item => { await handleDeleteGeneration(item.id) }} onCreate={item => { setText(item.prompt ?? ''); setOpenVoiceoverId(null) }} />
    </>
  )
}
