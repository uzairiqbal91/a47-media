'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { Loader2, MoreHorizontal, Pause, Pencil, Play, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { VOICE_CLONE_COST, type StudioClonedVoice } from '@/lib/ai/voice-clones'
import { formatUsageDollars } from '@/lib/usage/prices'
import { UsageCostHint } from '@/components/usage/UsageCostHint'
import { useMoreUsageLink } from "@/components/usage/use-more-usage-link"

const POLL_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000] as const
const PREVIEW_EVENT = 'a47:voice-preview'

export interface VoiceLibraryProps {
  active?: boolean
  voices: StudioClonedVoice[]
  pendingClones: Array<{ id: string; name: string }>
  availableCredits?: number | null
  activeCloneId: string | null
  autoSelectCloneId?: string | null
  onSelect(id: string): void
  onCreate(name?: string): void
  onChanged(): Promise<VoiceLibraryRefreshResult>
  onPendingResolved?(voice: StudioClonedVoice): void
  onDeleteStarted?(id: string): void
  onDeleted?(id: string): void
}

export interface VoiceLibraryRefreshResult {
  ok: boolean
  voices: StudioClonedVoice[]
}

function isSafeVoice(value: unknown, id: string): value is StudioClonedVoice {
  if (!value || typeof value !== 'object') return false
  const voice = value as Partial<StudioClonedVoice>
  return voice.id === id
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

function failureCopy(voice: StudioClonedVoice) {
  if (voice.errorCode === 'credit_indeterminate') {
    return "We're checking your usage charge; our team has been notified."
  }
  if (voice.errorCode === 'timeout') {
    return `The ${formatUsageDollars(VOICE_CLONE_COST)} reservation remains temporary while we confirm the provider outcome.`
  }
  if (voice.creditsCharged === 0) return 'No usage was charged.'
  if (voice.creditsRefunded) return `${formatUsageDollars(voice.creditsCharged)} of usage returned.`
  return `The ${formatUsageDollars(voice.creditsCharged)} charge could not be returned automatically. Our team has been notified.`
}

function failureReason(voice: StudioClonedVoice) {
  if (voice.errorCode === 'validation') return 'The sample was not accepted. Try a clearer recording.'
  if (voice.errorCode === 'timeout') return 'Creation took too long to confirm.'
  if (voice.errorCode === 'insufficient_credits') return 'There was not enough usage left to create this voice.'
  if (voice.errorCode === 'credit_indeterminate') return 'Creation could not be confirmed.'
  return 'This voice could not be created.'
}

function isAmbiguousLifecycle(voice: StudioClonedVoice) {
  return voice.status === 'registering'
    || voice.status === 'deleting'
    || (voice.status === 'failed'
      && (voice.errorCode === 'timeout' || voice.errorCode === 'credit_indeterminate'))
}

function needsClonePolling(voice: StudioClonedVoice) {
  return voice.status === 'registering'
    || (voice.status === 'failed'
      && (voice.errorCode === 'timeout' || voice.errorCode === 'credit_indeterminate'))
}

function PendingClonePoller({
  active,
  id,
  cycle,
  onPoll,
  onExhausted,
}: {
  active: boolean
  id: string
  cycle: number
  onPoll(id: string): Promise<void>
  onExhausted(id: string, exhausted: boolean): void
}) {
  useEffect(() => {
    if (!active) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout> | null = null
    let attempt = 0
    let inFlight = false
    let exhausted = false
    const clearTimer = () => {
      if (timer) clearTimeout(timer)
      timer = null
    }
    const schedule = (delay: number) => {
      if (cancelled) return
      clearTimer()
      timer = setTimeout(() => void run(), delay)
    }
    const run = async () => {
      timer = null
      if (cancelled || inFlight || document.visibilityState === 'hidden') return
      inFlight = true
      try {
        await onPoll(id)
      } finally {
        inFlight = false
        attempt += 1
        if (attempt >= POLL_DELAYS_MS.length) {
          exhausted = true
          if (!cancelled) onExhausted(id, true)
        } else {
          schedule(POLL_DELAYS_MS[attempt])
        }
      }
    }
    const onVisible = () => {
      if (document.visibilityState === 'hidden') {
        clearTimer()
        return
      }
      if (cancelled || inFlight || timer) return
      if (exhausted) {
        attempt = 0
        exhausted = false
        onExhausted(id, false)
      }
      schedule(0)
    }
    onExhausted(id, false)
    schedule(cycle > 0 ? 0 : POLL_DELAYS_MS[0])
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      clearTimer()
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [active, cycle, id, onExhausted, onPoll])
  return null
}

function revokeIfObjectUrl(url: string | null) {
  if (url?.startsWith('blob:')) URL.revokeObjectURL(url)
}

export function VoiceLibrary({
  active = true,
  voices,
  pendingClones,
  availableCredits = null,
  activeCloneId,
  autoSelectCloneId = null,
  onSelect,
  onCreate,
  onChanged,
  onPendingResolved,
  onDeleteStarted,
  onDeleted,
}: VoiceLibraryProps) {
  const moreUsage = useMoreUsageLink()
  const [localVoices, setLocalVoices] = useState(voices)
  const [renameVoice, setRenameVoice] = useState<StudioClonedVoice | null>(null)
  const [renameName, setRenameName] = useState('')
  const [deleteVoice, setDeleteVoice] = useState<StudioClonedVoice | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [playingId, setPlayingId] = useState<string | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [cleanupFailures, setCleanupFailures] = useState<Set<string>>(() => new Set())
  const [pollExhaustedIds, setPollExhaustedIds] = useState<Set<string>>(() => new Set())
  const [pollCycles, setPollCycles] = useState<Record<string, number>>({})
  const [lifecycleAnnouncement, setLifecycleAnnouncement] = useState('')
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const audioUrlRef = useRef<string | null>(null)
  const previewAttemptRef = useRef<{ id: string; automaticRefreshUsed: boolean } | null>(null)
  const deletingIdsRef = useRef(new Set<string>())
  const resolvedPendingIdsRef = useRef(new Set<string>())
  const previousStatusesRef = useRef(new Map(voices.map((voice) => [voice.id, voice.status])))
  const localVoicesRef = useRef(localVoices)
  const mountedRef = useRef(true)

  useEffect(() => {
    localVoicesRef.current = localVoices
  }, [localVoices])

  useEffect(() => {
    setLocalVoices((current) => voices.map((voice) => {
      if (!deletingIdsRef.current.has(voice.id)) return voice
      return current.find((item) => item.id === voice.id) ?? { ...voice, status: 'deleting', sampleUrl: null }
    }))
  }, [voices])

  useEffect(() => {
    const previous = previousStatusesRef.current
    for (const voice of localVoices) {
      const priorStatus = previous.get(voice.id)
      const wasPending = pendingClones.some((pending) => pending.id === voice.id) && priorStatus === undefined
      if (voice.status === 'ready' && (priorStatus === 'registering' || wasPending)) {
        setLifecycleAnnouncement(`“${voice.name}” is ready to use`)
      } else if (voice.status === 'failed' && (priorStatus === 'registering' || wasPending)) {
        setLifecycleAnnouncement(`“${voice.name}” could not be created`)
      }
    }
    previousStatusesRef.current = new Map(localVoices.map((voice) => [voice.id, voice.status]))
  }, [localVoices, pendingClones])

  const releaseAudio = useCallback((clearAttempt = true) => {
    const audio = audioRef.current
    audioRef.current = null
    if (audio) {
      audio.onended = null
      audio.onerror = null
      audio.pause()
    }
    revokeIfObjectUrl(audioUrlRef.current)
    audioUrlRef.current = null
    if (clearAttempt) {
      previewAttemptRef.current = null
    }
    if (mountedRef.current) setPlayingId(null)
  }, [])

  useEffect(() => {
    const handleAnotherPreview = (event: Event) => {
      const token = (event as CustomEvent<string>).detail
      if (playingId && token !== `clone:${playingId}`) releaseAudio()
    }
    window.addEventListener(PREVIEW_EVENT, handleAnotherPreview)
    return () => window.removeEventListener(PREVIEW_EVENT, handleAnotherPreview)
  }, [playingId, releaseAudio])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      releaseAudio()
    }
  }, [releaseAudio])

  useEffect(() => {
    if (!active) {
      releaseAudio()
      setPreviewError(null)
    }
  }, [active, releaseAudio])

  const trackedIds = useMemo(() => {
    const ids = new Set(localVoices
      .filter(needsClonePolling)
      .map((voice) => voice.id))
    for (const pending of pendingClones) {
      const durable = localVoices.find((voice) => voice.id === pending.id)
      if (!durable || needsClonePolling(durable)) ids.add(pending.id)
    }
    return [...ids].sort()
  }, [localVoices, pendingClones])

  const setPollExhausted = useCallback((id: string, exhausted: boolean) => {
    setPollExhaustedIds((current) => {
      const next = new Set(current)
      if (exhausted) next.add(id)
      else next.delete(id)
      return next
    })
  }, [])

  const pollPendingClone = useCallback(async (id: string) => {
    try {
      const pending = localVoicesRef.current.find((voice) => voice.id === id)
      if (pending?.requiresStatusRefresh) {
        await fetch(`/api/voices/${id}/refresh`, { method: 'POST' }).catch(() => undefined)
      }
      const result = await onChanged()
      if (!result.ok || !mountedRef.current) return
      setLocalVoices((current) => result.voices.map((voice) => {
        if (!deletingIdsRef.current.has(voice.id)) return voice
        return current.find((item) => item.id === voice.id)
          ?? { ...voice, status: 'deleting', sampleUrl: null }
      }))
      const resolved = result.voices.find((voice) => voice.id === id
        && (voice.status === 'ready' || (voice.status === 'failed' && !isAmbiguousLifecycle(voice))))
      if (resolved && !resolvedPendingIdsRef.current.has(resolved.id)) {
        resolvedPendingIdsRef.current.add(resolved.id)
        onPendingResolved?.(resolved)
      }
    } catch {
      // The row keeps its own bounded polling budget and manual retry.
    }
  }, [onChanged, onPendingResolved])

  const restartPolling = (id: string) => {
    setPollExhausted(id, false)
    setPollCycles((current) => ({ ...current, [id]: (current[id] ?? 0) + 1 }))
  }

  const startPreview = useCallback(function playVoice(voice: StudioClonedVoice) {
    if (voice.status !== 'ready' || !voice.sampleUrl) return
    window.dispatchEvent(new CustomEvent(PREVIEW_EVENT, { detail: `clone:${voice.id}` }))
    releaseAudio(false)
    const sourceUrl = voice.sampleUrl
    const audio = new Audio(sourceUrl)
    const clearIfCurrent = () => {
      if (audioRef.current === audio) releaseAudio()
    }
    const refreshIfCurrent = () => {
      if (audioRef.current !== audio) return
      const attempt = previewAttemptRef.current
      releaseAudio(false)
      if (!attempt || attempt.id !== voice.id || attempt.automaticRefreshUsed) {
        previewAttemptRef.current = null
        if (mountedRef.current) setPreviewError(`Preview unavailable for ${voice.name}. Select Play to try again.`)
        return
      }
      attempt.automaticRefreshUsed = true
      if (mountedRef.current) setPreviewError(`Refreshing the preview for ${voice.name}.`)
      void onChanged().then((result) => {
        if (!mountedRef.current || previewAttemptRef.current !== attempt) return
        const refreshed = result.ok ? result.voices.find((item) => item.id === voice.id) : undefined
        if (refreshed?.status !== 'ready' || !refreshed.sampleUrl || refreshed.sampleUrl === sourceUrl) {
          previewAttemptRef.current = null
          setPreviewError(`Preview unavailable for ${voice.name}. Select Play to try again.`)
          return
        }
        setPreviewError(null)
        playVoice(refreshed)
      }).catch(() => {
        if (!mountedRef.current || previewAttemptRef.current !== attempt) return
        previewAttemptRef.current = null
        setPreviewError(`Preview unavailable for ${voice.name}. Select Play to try again.`)
      })
    }
    audio.onended = clearIfCurrent
    audio.onerror = refreshIfCurrent
    audioRef.current = audio
    audioUrlRef.current = sourceUrl
    setPlayingId(voice.id)
    void audio.play().catch(refreshIfCurrent)
  }, [onChanged, releaseAudio])

  const togglePreview = (voice: StudioClonedVoice) => {
    if (!active) return
    setPreviewError(null)
    if (playingId === voice.id) {
      releaseAudio()
      return
    }
    releaseAudio()
    previewAttemptRef.current = { id: voice.id, automaticRefreshUsed: false }
    startPreview(voice)
  }

  const openRename = (voice: StudioClonedVoice) => {
    setError(null)
    setRenameVoice(voice)
    setRenameName(voice.name)
  }

  const saveRename = async () => {
    if (!renameVoice) return
    const name = renameName.trim()
    if (!name || name.length > 100) {
      setError('Use a voice name that is 1–100 characters.')
      return
    }
    setBusyId(renameVoice.id)
    setError(null)
    try {
      const response = await fetch(`/api/voices/${renameVoice.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok || !isSafeVoice(body.voice, renameVoice.id)) {
        setError(`Could not rename ${renameVoice.name}. Try again.`)
        return
      }
      setLocalVoices((current) => current.map((voice) => voice.id === body.voice.id
        ? { ...body.voice, sampleUrl: body.voice.sampleUrl ?? voice.sampleUrl }
        : voice))
      setRenameVoice(null)
      await onChanged().catch(() => undefined)
    } catch {
      setError(`Could not rename ${renameVoice.name}. Try again.`)
    } finally {
      if (mountedRef.current) setBusyId(null)
    }
  }

  const deleteClone = async (removed: StudioClonedVoice, announceStart: boolean) => {
    if (playingId === removed.id) releaseAudio()
    deletingIdsRef.current.add(removed.id)
    setLocalVoices((current) => current.map((voice) => voice.id === removed.id
      ? { ...voice, status: 'deleting', sampleUrl: null }
      : voice))
    setCleanupFailures((current) => {
      const next = new Set(current)
      next.delete(removed.id)
      return next
    })
    if (announceStart) onDeleteStarted?.(removed.id)
    setDeleteVoice(null)
    setBusyId(removed.id)
    setError(null)

    try {
      const response = await fetch(`/api/voices/${removed.id}`, { method: 'DELETE' })
      if (!response.ok && response.status !== 404) {
        throw new Error('delete failed')
      }
      deletingIdsRef.current.delete(removed.id)
      setLocalVoices((current) => current.filter((voice) => voice.id !== removed.id))
      setCleanupFailures((current) => {
        const next = new Set(current)
        next.delete(removed.id)
        return next
      })
      onDeleted?.(removed.id)
      await onChanged().catch(() => undefined)
    } catch {
      deletingIdsRef.current.delete(removed.id)
      if (mountedRef.current) {
        setLocalVoices((current) => current.some((voice) => voice.id === removed.id)
          ? current.map((voice) => voice.id === removed.id
            ? { ...voice, status: 'deleting', sampleUrl: null }
            : voice)
          : [{ ...removed, status: 'deleting', sampleUrl: null }, ...current])
        setCleanupFailures((current) => new Set(current).add(removed.id))
      }
      await onChanged().catch(() => undefined)
    } finally {
      if (mountedRef.current) setBusyId(null)
    }
  }

  const confirmDelete = async () => {
    if (!deleteVoice) return
    await deleteClone(deleteVoice, true)
  }

  const hasCards = localVoices.length > 0 || pendingClones.length > 0

  return (
    <section aria-labelledby="my-voices-heading" className="min-w-0 space-y-3 overflow-x-hidden">
      {trackedIds.map((id) => (
        <PendingClonePoller
          active={active}
          key={id}
          id={id}
          cycle={pollCycles[id] ?? 0}
          onPoll={pollPendingClone}
          onExhausted={setPollExhausted}
        />
      ))}
      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {lifecycleAnnouncement}
      </p>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="my-voices-heading" className="font-heading text-lg font-medium text-foreground">My Voices</h2>
          <p className="text-xs text-muted-foreground">Reusable voices created from your samples.</p>
        </div>
        <Button
          type="button"
          variant="ghost"
          onClick={() => onCreate()}
          disabled={availableCredits !== null && availableCredits < VOICE_CLONE_COST}
          className="min-h-[44px] px-3 text-primary"
        >
          <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" /> New clone
        </Button>
      </div>

      {error && !renameVoice && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {previewError && <p role="alert" className="text-sm text-muted-foreground">{previewError}</p>}

      {!hasCards && (
        <div className="min-w-0 rounded-sm border border-border bg-card p-4">
          <p className="text-sm font-medium text-foreground">Create a reusable voice from a clear 10–60 second sample.</p>
          <p className="mt-1 text-xs text-muted-foreground">Creation temporarily reserves {formatUsageDollars(VOICE_CLONE_COST)} of usage and charges it only after provider acceptance. Voiceover generation keeps its normal word price.</p>
          {availableCredits !== null && availableCredits < VOICE_CLONE_COST && (
            <p className="mt-2 text-xs text-destructive">
              You don&apos;t have enough usage left.{' '}
              <Link href={moreUsage.href} className="font-medium underline underline-offset-2">
                {moreUsage.label}
              </Link>
              .
            </p>
          )}
          <Button
            type="button"
            onClick={() => onCreate()}
            disabled={availableCredits !== null && availableCredits < VOICE_CLONE_COST}
            className="mt-3 min-h-[44px] w-full whitespace-normal sm:w-auto"
          >
            Create your first voice — {formatUsageDollars(VOICE_CLONE_COST)}
          </Button>
          <UsageCostHint cents={VOICE_CLONE_COST} className="mt-2" />
        </div>
      )}

      {hasCards && (
        <div className="grid min-w-0 grid-cols-1 gap-2">
          {pendingClones.filter((pending) => !localVoices.some((voice) => voice.id === pending.id)).map((pending) => (
            <div key={pending.id} data-clone-id={pending.id} className="flex min-w-0 items-center gap-3 rounded-sm border border-border bg-card p-3">
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" aria-hidden="true" />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-foreground">{pending.name}</p>
                <p role="status" className="text-xs text-muted-foreground">
                  {pollExhaustedIds.has(pending.id)
                    ? 'Still working. Check again now, or we will continue when this page is visible.'
                    : 'Preparing your voice · Usually ready in under a minute.'}
                </p>
                {autoSelectCloneId === pending.id && (
                  <p className="text-xs text-muted-foreground">It will be selected automatically when ready.</p>
                )}
                {pollExhaustedIds.has(pending.id) && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => restartPolling(pending.id)}
                    aria-label={`Check ${pending.name} again`}
                    className="mt-2 min-h-[44px] whitespace-normal"
                  >
                    Check again
                  </Button>
                )}
              </div>
            </div>
          ))}

          {localVoices.map((voice) => {
            const selected = voice.status === 'ready' && activeCloneId === voice.id
            return (
              <article
                key={voice.id}
                data-clone-id={voice.id}
                className={`flex min-w-0 flex-col gap-3 rounded-sm border bg-card p-3 sm:flex-row sm:items-center ${selected ? 'border-primary' : 'border-border'}`}
              >
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-medium text-foreground">{voice.name}</p>
                  {voice.status === 'registering' && (
                    <>
                      <p role={voice.requiresStatusRefresh || autoSelectCloneId === voice.id ? 'status' : undefined} className="text-xs text-muted-foreground">
                        {pollExhaustedIds.has(voice.id)
                          ? 'Still working. Check again now, or we will continue when this page is visible.'
                          : voice.requiresStatusRefresh
                            ? 'Your voice is still being prepared. We’ll make it available once it is ready.'
                            : 'Creating · Usually ready in under a minute.'}
                      </p>
                      {autoSelectCloneId === voice.id && (
                        <p className="text-xs text-muted-foreground">It will be selected automatically when ready.</p>
                      )}
                      {pollExhaustedIds.has(voice.id) && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => restartPolling(voice.id)}
                          aria-label={`Check ${voice.name} again`}
                          className="mt-2 min-h-[44px] whitespace-normal"
                        >
                          Check again
                        </Button>
                      )}
                    </>
                  )}
                  {voice.status === 'deleting' && (
                    <p role={cleanupFailures.has(voice.id) ? 'alert' : undefined} className="text-xs text-muted-foreground">
                      {cleanupFailures.has(voice.id) ? 'Deletion cleanup needs another try.' : 'Deleting…'}
                    </p>
                  )}
                  {voice.status === 'ready' && <p className="text-xs text-muted-foreground">{selected ? 'Selected' : 'Ready to use'}</p>}
                  {voice.status === 'failed' && (
                    <div className="space-y-1">
                      <p className="text-xs text-destructive">{failureReason(voice)}</p>
                      <p className="text-xs text-muted-foreground">{failureCopy(voice)}</p>
                      {needsClonePolling(voice) && (
                        <>
                          <p className="text-xs text-muted-foreground">
                            {pollExhaustedIds.has(voice.id)
                              ? 'Still working. Check again now, or we will continue when this page is visible.'
                              : 'We will keep checking this exact voice.'}
                          </p>
                          {pollExhaustedIds.has(voice.id) && (
                            <Button
                              type="button"
                              variant="outline"
                              onClick={() => restartPolling(voice.id)}
                              aria-label={`Check ${voice.name} again`}
                              className="mt-2 min-h-[44px] whitespace-normal"
                            >
                              Check again
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  )}
                  {voice.status === 'deleting' && busyId !== voice.id && (
                    <Button
                      type="button"
                      variant="outline"
                      aria-label={`Retry cleanup for ${voice.name}`}
                      onClick={() => void deleteClone(voice, false)}
                      className="min-h-[44px] min-w-[44px] whitespace-normal"
                    >
                      Retry cleanup
                    </Button>
                  )}
                </div>

                <div className="flex min-w-0 flex-wrap items-center gap-1 sm:shrink-0">
                  {voice.status === 'ready' && (
                    <Button
                      type="button"
                      variant={selected ? 'default' : 'outline'}
                      aria-label={`Select ${voice.name}`}
                      aria-pressed={selected}
                      onClick={() => onSelect(voice.id)}
                      className="min-h-[44px] min-w-[44px]"
                    >
                      {selected ? 'Selected' : 'Select'}
                    </Button>
                  )}
                  {voice.status === 'ready' && voice.sampleUrl && (
                    <Button
                      type="button"
                      variant="ghost"
                      aria-label={`${playingId === voice.id ? 'Pause' : 'Play'} ${voice.name} sample`}
                      onClick={() => togglePreview(voice)}
                      className="h-11 w-11 p-0"
                    >
                      {playingId === voice.id ? <Pause className="h-4 w-4" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
                    </Button>
                  )}
                  {voice.status === 'failed' && (
                    <Button type="button" variant="outline" onClick={() => onCreate(voice.name)} aria-label={`Try another sample for ${voice.name}`} className="min-h-[44px] whitespace-normal">
                      Try another sample
                    </Button>
                  )}
                  {(voice.status === 'ready' || voice.status === 'failed') && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button type="button" variant="ghost" aria-label={`More actions for ${voice.name}`} className="h-11 w-11 p-0" disabled={busyId === voice.id}>
                          {busyId === voice.id ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <MoreHorizontal className="h-4 w-4" aria-hidden="true" />}
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="theme-creator">
                        <DropdownMenuItem onSelect={() => openRename(voice)} className="min-h-[44px]"><Pencil aria-hidden="true" /> Rename</DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => { setError(null); setDeleteVoice(voice) }} className="min-h-[44px] text-destructive focus:text-destructive"><Trash2 aria-hidden="true" /> Delete</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              </article>
            )
          })}
        </div>
      )}

      <Dialog open={Boolean(renameVoice)} onOpenChange={(open) => { if (!open) setRenameVoice(null) }}>
        <DialogContent kind="form" className="theme-creator max-w-md [&>button]:h-11 [&>button]:w-11">
          <DialogHeader>
            <DialogTitle className="font-heading font-medium">Rename voice</DialogTitle>
            <DialogDescription>The display name changes; the voice itself is not recreated or charged again.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="voice-library-name">Voice name</Label>
            <Input id="voice-library-name" value={renameName} onChange={(event) => setRenameName(event.target.value)} maxLength={100} className="min-h-[44px]" />
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setRenameVoice(null)} className="min-h-[44px]">Cancel</Button>
            <Button type="button" onClick={saveRename} disabled={busyId === renameVoice?.id} className="min-h-[44px]">Save name</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(deleteVoice)} onOpenChange={(open) => { if (!open) setDeleteVoice(null) }}>
        <DialogContent kind="form" className="theme-creator max-w-md [&>button]:h-11 [&>button]:w-11">
          <DialogHeader>
            <DialogTitle className="font-heading font-medium">Delete {deleteVoice?.name}?</DialogTitle>
            <DialogDescription>
              This is permanent. Any workspace using this voice will unlink and fall back to its stock voice. Deletion does not refund the {formatUsageDollars(VOICE_CLONE_COST)} creation charge.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" onClick={() => setDeleteVoice(null)} className="min-h-[44px]">Cancel</Button>
            <Button type="button" variant="destructive" onClick={confirmDelete} className="min-h-[44px] whitespace-normal">
              Delete {deleteVoice?.name} permanently
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
