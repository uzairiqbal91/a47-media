'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { AudioLines, Loader2, Play, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useCreditBalance } from '@/components/credits/CreditBalanceProvider'
import { VoiceCloneSheet, type VoiceCloneCreateAttempt, type VoiceCloneCreateResult } from './VoiceCloneSheet'
import { VoiceHistoryList } from './VoiceHistoryList'
import { VoiceLibrary, type VoiceLibraryRefreshResult } from './VoiceLibrary'
import {
  AI_VOICE_MODELS,
  ILMU_TTS_MODEL,
  STUDIO_CLONE_LIMITS,
  billableWords,
  calculateVoiceCreditCost,
  maxCharsFor,
  type AiVoiceGeneration,
  type VoiceWithSample,
} from '@/lib/ai/ai-voice-models'
import type { StudioClonedVoice, StudioVoiceSelection } from '@/lib/ai/voice-clones'

const PREVIEW_EVENT = 'a47:voice-preview'

interface VoiceStudioProps {
  stockVoices: VoiceWithSample[]
  initialClones: StudioClonedVoice[]
  initialGenerations: AiVoiceGeneration[]
}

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

export function VoiceStudio({ stockVoices, initialClones, initialGenerations }: VoiceStudioProps) {
  const { balance: availableCredits, refresh: refreshCredits } = useCreditBalance()
  const firstStock = useMemo<StudioVoiceSelection>(() => ({
    type: 'stock', model: ILMU_TTS_MODEL, voiceId: stockVoices[0]?.id ?? 'voice_1',
  }), [stockVoices])
  const [generations, setGenerations] = useState<AiVoiceGeneration[]>(initialGenerations)
  const [clones, setClones] = useState<StudioClonedVoice[]>(initialClones)
  const [selection, setSelection] = useState<StudioVoiceSelection>(firstStock)
  const [text, setText] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [playingSample, setPlayingSample] = useState<string | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [sheetInitialName, setSheetInitialName] = useState('')
  const [pendingClones, setPendingClones] = useState<Map<string, PendingClone>>(() => new Map(
    initialClones
      .filter(isAmbiguousCloneLifecycle)
      .map((voice) => [voice.id, { id: voice.id, name: voice.name, seenOnServer: true }]),
  ))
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
  const generationAttemptRef = useRef<{ id: string; payloadKey: string } | null>(null)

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

  const maxChars = selection.type === 'clone' ? STUDIO_CLONE_LIMITS.maxInputChars : maxCharsFor(selection.model)
  const pendingCloneList = useMemo(
    () => [...pendingClones.values()].map(({ id, name }) => ({ id, name })),
    [pendingClones],
  )
  const wordCount = useMemo(() => billableWords(ILMU_TTS_MODEL, text), [text])
  const creditCost = wordCount > 0 ? calculateVoiceCreditCost(ILMU_TTS_MODEL, wordCount) : 0
  const trimmedLength = text.trim().length
  const overCap = trimmedLength > maxChars
  const canSubmit = !submitting && wordCount > 0 && !overCap

  useEffect(() => {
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
  }, [initialClones, syncPendingClones])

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
      if (selectionRevisionRef.current === pending.revision) setSelection({ type: 'clone', cloneId: voice.id })
      autoSelectRef.current = null
    } else if (voice?.status === 'failed' && !isAmbiguousCloneLifecycle(voice)) {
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

  const selectStock = (voiceId: string) => {
    selectionRevisionRef.current += 1
    setSelection({ type: 'stock', model: ILMU_TTS_MODEL, voiceId })
  }

  const selectClone = (cloneId: string) => {
    selectionRevisionRef.current += 1
    setSelection({ type: 'clone', cloneId })
  }

  const toggleSample = (voice: VoiceWithSample) => {
    if (!voice.sampleUrl) return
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

  const handleGenerate = async () => {
    if (!canSubmit) return
    const payloadKey = JSON.stringify({ text: text.trim(), voice: selection })
    let attempt = generationAttemptRef.current
    if (!attempt || attempt.payloadKey !== payloadKey) {
      attempt = { id: crypto.randomUUID(), payloadKey }
      generationAttemptRef.current = attempt
    }
    setSubmitting(true)
    try {
      const response = await fetch('/api/ai-voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ generationId: attempt.id, text, voice: selection }),
      })
      const body = await response.json().catch(() => ({}))
      if (response.status === 202 || body.outcome === 'pending') {
        toast.error(body.error ?? 'The generation outcome is unconfirmed and is still being processed. Retry safely with the same request.')
        return
      }
      if (!response.ok) {
        toast.error(body.error ?? 'Generation failed')
        if (response.status < 500 || response.status === 502 || body.outcome === 'failed') {
          generationAttemptRef.current = null
        }
        return
      }
      if (!body.generation || body.generation.id !== attempt.id) {
        toast.error('The generation outcome is unconfirmed. Refresh before starting another attempt.')
        return
      }
      generationAttemptRef.current = null
      setGenerations((current) => [{ ...body.generation, audioUrl: body.audioUrl }, ...current])
      setText('')
      toast.success('Voiceover ready')
    } catch {
      toast.error('Network error — the outcome is unconfirmed. Retry safely with the same request.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleDeleteGeneration = async (id: string) => {
    const removed = generations.find((generation) => generation.id === id)
    setGenerations((current) => current.filter((generation) => generation.id !== id))
    let ok = false
    try {
      const response = await fetch(`/api/ai-voice/${id}`, { method: 'DELETE' })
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
  }

  const openCreate = (name = '') => {
    setSheetInitialName(name)
    setSheetOpen(true)
  }

  const handleCreateStarted = (attempt: VoiceCloneCreateAttempt) => {
    setPendingClones((current) => new Map(current).set(attempt.cloneId, {
      id: attempt.cloneId,
      name: attempt.name,
      seenOnServer: false,
    }))
    autoSelectRef.current = { cloneId: attempt.cloneId, revision: selectionRevisionRef.current }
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
    if (result.outcome === 'definitive-failure') autoSelectRef.current = null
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

  const modelConfig = AI_VOICE_MODELS[ILMU_TTS_MODEL]

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-0 lg:space-y-8 lg:p-6">
      <header>
        <h1 className="flex items-center gap-2 font-display text-2xl font-medium text-foreground">
          <AudioLines className="h-6 w-6" aria-hidden="true" /> AI Voice
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Turn text into voice. 1 credit ≈ 1 minute of speech ({modelConfig.wordsPerCredit} words).
        </p>
      </header>

      <section>
        <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Model</div>
        <div className="inline-flex items-center gap-1.5 rounded-full border border-primary bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary">
          {selection.type === 'clone' ? 'Cloned voice' : modelConfig.name}
        </div>
      </section>

      <VoiceLibrary
        voices={clones}
        pendingClones={pendingCloneList}
        availableCredits={availableCredits}
        activeCloneId={selection.type === 'clone' ? selection.cloneId : null}
        onSelect={selectClone}
        onCreate={openCreate}
        onChanged={refreshVoices}
        onPendingResolved={handlePendingResolved}
        onDeleteStarted={handleCloneDeleteStarted}
        onDeleted={handleCloneDeleted}
      />

      <section aria-labelledby="stock-voices-heading">
        <h2 id="stock-voices-heading" className="mb-2 font-display text-lg font-medium text-foreground">Stock Voices</h2>
        <div className="flex min-w-0 flex-wrap gap-2">
          {stockVoices.map((voice) => {
            const selected = selection.type === 'stock' && selection.voiceId === voice.id
            return (
              <div key={voice.id} className={`inline-flex min-h-[44px] items-center gap-1 rounded-full border py-1 pl-3 pr-1.5 text-xs transition ${
                selected ? 'border-primary bg-primary/10 font-medium text-primary' : 'border-border text-muted-foreground hover:border-foreground/40'
              }`}>
                <button type="button" onClick={() => selectStock(voice.id)} aria-pressed={selected} className="min-h-[44px] min-w-[44px] py-0.5">{voice.label}</button>
                {voice.sampleUrl && (
                  <button type="button" aria-label={`${playingSample === voice.id ? 'Pause' : 'Play'} ${voice.label} sample`} onClick={() => toggleSample(voice)} className="flex h-11 w-11 items-center justify-center rounded-full p-1 hover:bg-primary/10">
                    {playingSample === voice.id ? <Square className="h-3 w-3" aria-hidden="true" /> : <Play className="h-3 w-3" aria-hidden="true" />}
                  </button>
                )}
              </div>
            )
          })}
        </div>
      </section>

      <section>
        <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Script</div>
        <Textarea value={text} onChange={(event) => setText(event.target.value)} placeholder="Paste or write the script to voice — Bahasa Melayu, English, or both…" minRows={8} maxRows={24} expandLabel="Edit script" />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className={overCap ? 'text-destructive' : ''}>
            {wordCount.toLocaleString()} words · {trimmedLength.toLocaleString()}/{maxChars.toLocaleString()} characters{overCap && ' — over the model limit'}
          </span>
          <span data-testid="credit-cost" className="font-medium text-foreground">{creditCost > 0 ? `${creditCost} credit${creditCost === 1 ? '' : 's'}` : '—'}</span>
        </div>
      </section>

      <Button onClick={handleGenerate} disabled={!canSubmit} aria-busy={submitting} className="h-auto min-h-[44px] w-full whitespace-normal py-2">
        {submitting
          ? <><Loader2 className="mr-2 h-4 w-4 shrink-0 animate-spin" aria-hidden="true" /> Generating… long scripts can take a few minutes</>
          : `Generate voiceover${creditCost > 0 ? ` — ${creditCost} credit${creditCost === 1 ? '' : 's'}` : ''}`}
      </Button>

      <VoiceHistoryList generations={generations} voices={stockVoices} onDelete={handleDeleteGeneration} />

      <VoiceCloneSheet
        open={sheetOpen}
        initialName={sheetInitialName}
        availableCredits={availableCredits}
        onOpenChange={handleSheetOpenChange}
        onCreateStarted={handleCreateStarted}
        onCreated={handleCreated}
        onCreateFinished={handleCreateFinished}
      />
    </div>
  )
}
