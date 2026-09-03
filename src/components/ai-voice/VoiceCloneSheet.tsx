'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { AlertCircle, Mic, Pause, Play, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import {
  VOICE_CLONE_COST,
  VOICE_CLONE_MAX_BYTES,
  VOICE_CLONE_MAX_SECONDS,
  VOICE_CLONE_MIN_SECONDS,
  QWEN_AUDIO_CLONE_LANGUAGES,
  isQwenAudioCloneLanguage,
  type QwenAudioCloneLanguage,
  type StudioClonedVoice,
} from '@/lib/ai/voice-clones'
import { inspectBrowserVoiceSample, normalizeBrowserVoiceSample } from '@/lib/audio/browser-pcm-wav'

type CloneStep = 'name' | 'capture' | 'review'

type Sample =
  | { source: 'recording'; file: File; durationSeconds: number; previewUrl: string }
  | { source: 'upload'; file: File; durationSeconds: number; previewUrl: string }

interface RetainedAttempt {
  cloneId: string
  name: string
  file: File
  transcript: string
  languageHint: QwenAudioCloneLanguage
  durationSeconds: number | null
}

export interface VoiceCloneCreateAttempt {
  cloneId: string
  name: string
}

export type VoiceCloneCreateOutcome = 'created' | 'definitive-failure' | 'ambiguous'

export interface VoiceCloneCreateResult {
  cloneId: string
  outcome: VoiceCloneCreateOutcome
}

export interface VoiceCloneSheetProps {
  open: boolean
  /** Pre-fills a failed clone's display name; audio is always captured again. */
  initialName?: string
  /** Current balance when already known. The server-side reservation remains authoritative. */
  availableCredits?: number | null
  onOpenChange(open: boolean): void
  /** Called once per durable attempt, before its first request, for an optimistic library card. */
  /**
   * ENG-481 PR 2 — the CLIENT this voice belongs to, when the sheet is opened from Brand Setup.
   *
   * Absent on the consumer AI Voice page, where a clone is personal. Sent with the creation so the
   * voice is owned by the workspace rather than by whichever staff member happened to record it;
   * the server authorizes the caller against it before any credit is reserved.
   */
  clientWorkspaceId?: string | null
  onCreateStarted(attempt: VoiceCloneCreateAttempt): void
  /** Receives only the API's safe StudioClonedVoice response, including retained failed rows. */
  onCreated(voice: StudioClonedVoice): void
  /** Tells the library whether to replace, remove, or keep polling the optimistic card. */
  onCreateFinished(result: VoiceCloneCreateResult): void
}

const RECORDING_MIME_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'] as const
const UPLOAD_MIME_BY_EXTENSION: Record<string, string> = {
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  webm: 'audio/webm',
}
const UPLOAD_ACCEPT = '.wav,.mp3,.m4a,.webm,audio/wav,audio/mpeg,audio/mp4,audio/webm'
const RECORDING_UNAVAILABLE = 'Recording is not supported in this browser. Upload a WAV, MP3, M4A, or WebM file instead.'
const AMBIGUOUS_RESULT = 'We could not confirm the result. Retry safely with the same clone ID, or keep the creating card for updates.'

function isStudioClonedVoice(value: unknown): value is StudioClonedVoice {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<StudioClonedVoice>
  return typeof candidate.id === 'string'
    && typeof candidate.name === 'string'
    && (candidate.status === 'registering' || candidate.status === 'ready'
      || candidate.status === 'failed' || candidate.status === 'deleting')
    && (candidate.sampleDurationSeconds === null || typeof candidate.sampleDurationSeconds === 'number')
    && (candidate.sampleUrl === null || typeof candidate.sampleUrl === 'string')
    && typeof candidate.creditsCharged === 'number'
    && typeof candidate.creditsRefunded === 'boolean'
    && (candidate.errorCode === null || candidate.errorCode === 'validation'
      || candidate.errorCode === 'provider' || candidate.errorCode === 'timeout'
      || candidate.errorCode === 'insufficient_credits'
      || candidate.errorCode === 'credit_indeterminate')
    && (candidate.errorMessage === null || typeof candidate.errorMessage === 'string')
    && typeof candidate.createdAt === 'string'
    && (candidate.requiresStatusRefresh === undefined || typeof candidate.requiresStatusRefresh === 'boolean')
}

function extensionOf(filename: string) {
  return filename.split('.').pop()?.toLowerCase() ?? ''
}

function normalizeUpload(file: File): File | null {
  const mimeType = UPLOAD_MIME_BY_EXTENSION[extensionOf(file.name)]
  if (!mimeType) return null
  return file.type === mimeType
    ? file
    : new File([file], file.name, { type: mimeType, lastModified: file.lastModified })
}

function recordingExtension(mimeType: string) {
  return mimeType.startsWith('audio/mp4') ? 'm4a' : 'webm'
}

function safeFailure(
  status: number,
  voice: StudioClonedVoice | null,
): { message: string; outcome: Exclude<VoiceCloneCreateOutcome, 'created'> } {
  if (status === 402 || voice?.errorCode === 'insufficient_credits') {
    return {
      message: `You need ${VOICE_CLONE_COST} credits to create a voice. You were not charged.`,
      outcome: 'definitive-failure',
    }
  }
  if (voice?.errorCode === 'credit_indeterminate') {
    return {
      message: 'Your credit charge is being checked. Keep this clone in your library while we confirm it.',
      outcome: 'ambiguous',
    }
  }
  if (voice?.errorCode === 'timeout') {
    return {
      message: 'The voice provider response is being checked. Keep this clone in your library for updates.',
      outcome: 'ambiguous',
    }
  }
  if (voice?.status === 'registering' || voice?.status === 'deleting') {
    return {
      message: 'Voice creation is still in progress. Keep this clone in your library for updates.',
      outcome: 'ambiguous',
    }
  }
  if (voice?.status === 'failed' && voice.creditsCharged >= VOICE_CLONE_COST && voice.creditsRefunded) {
    return {
      message: `Voice creation failed. Your ${VOICE_CLONE_COST} credits were refunded.`,
      outcome: 'definitive-failure',
    }
  }
  if (voice?.status === 'failed' && voice.creditsCharged >= VOICE_CLONE_COST && !voice.creditsRefunded) {
    return {
      message: 'Voice creation failed and your refund is still being checked. Keep this clone in your library for updates.',
      outcome: 'ambiguous',
    }
  }
  if (status === 422 || voice?.errorCode === 'validation') {
    return {
      message: 'The voice sample was not accepted. You were not charged. Try a clearer 10–60 second sample.',
      outcome: 'definitive-failure',
    }
  }
  if (voice?.status === 'failed' && voice.creditsCharged === 0) {
    return {
      message: 'The voice provider could not create this clone. You were not charged. Try another sample.',
      outcome: 'definitive-failure',
    }
  }
  if (status >= 400 && status < 500 && status !== 409) {
    return {
      message: 'Voice creation could not start. Check your sample and try again.',
      outcome: 'definitive-failure',
    }
  }
  return {
    message: AMBIGUOUS_RESULT,
    outcome: 'ambiguous',
  }
}

export function VoiceCloneSheet({
  open,
  initialName = '',
  availableCredits = null,
  clientWorkspaceId = null,
  onOpenChange,
  onCreateStarted,
  onCreated,
  onCreateFinished,
}: VoiceCloneSheetProps) {
  const [step, setStep] = useState<CloneStep>('name')
  const [name, setName] = useState(initialName)
  const [sample, setSample] = useState<Sample | null>(null)
  const [transcript, setTranscript] = useState('')
  const [languageHint, setLanguageHint] = useState<QwenAudioCloneLanguage | ''>('')
  const [error, setError] = useState<string | null>(null)
  const [isRecording, setIsRecording] = useState(false)
  const [recordingDuration, setRecordingDuration] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [retainedAttempt, setRetainedAttempt] = useState<RetainedAttempt | null>(null)

  const fileInputRef = useRef<HTMLInputElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const chunksRef = useRef<Blob[]>([])
  const elapsedRef = useRef(0)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const previewUrlRef = useRef<string | null>(null)
  const captureEpochRef = useRef(0)
  const retainedAttemptRef = useRef<RetainedAttempt | null>(null)
  const submittingRef = useRef(false)
  const requestEpochRef = useRef(0)
  const mountedRef = useRef(true)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const openRef = useRef(open)
  const wasOpenRef = useRef(open)
  /** Set when `submit()` reopens the sheet on a failure, so the reopen is not treated as a fresh open. */
  const failureReopenRef = useRef(false)
  openRef.current = open

  const resetCapture = useCallback((updateState = true) => {
    captureEpochRef.current += 1

    const recorder = recorderRef.current
    recorderRef.current = null
    if (recorder && recorder.state !== 'inactive') {
      recorder.ondataavailable = null
      recorder.onstop = null
      recorder.onerror = null
      try {
        recorder.stop()
      } catch {
        // Track and timer cleanup below remains mandatory after recorder failure.
      }
    }

    const stream = streamRef.current
    streamRef.current = null
    stream?.getTracks().forEach((track) => track.stop())

    if (timerRef.current) clearInterval(timerRef.current)
    timerRef.current = null

    const audio = audioRef.current
    audioRef.current = null
    if (audio) {
      audio.onended = null
      audio.onerror = null
      audio.pause()
    }

    const previewUrl = previewUrlRef.current
    previewUrlRef.current = null
    if (previewUrl) URL.revokeObjectURL(previewUrl)

    chunksRef.current = []
    elapsedRef.current = 0
    if (updateState && mountedRef.current) {
      setSample(null)
      setIsRecording(false)
      setRecordingDuration(0)
      setIsPlaying(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }, [])

  const resetSheet = useCallback(() => {
    requestEpochRef.current += 1
    submittingRef.current = false
    retainedAttemptRef.current = null
    resetCapture()
    setStep('name')
    setName(initialName)
    setTranscript('')
    setLanguageHint('')
    setError(null)
    setSubmitting(false)
    setRetainedAttempt(null)
  }, [initialName, resetCapture])

  useEffect(() => {
    // A close that lands WHILE a create is in flight must not reset. `submit()` closes the sheet
    // optimistically so the studio stays usable, and resetting here would bump `requestEpochRef` and
    // null `retainedAttemptRef` — which is what made every failure branch in `submit()` unreachable:
    // the error was never shown and the Retry button could never render. `submit()` resets on success
    // and reopens the sheet on failure. A deliberate user close goes through `handleOpenChange`, which
    // still resets unconditionally — cancelling means cancelling.
    if (!open && !submittingRef.current) resetSheet()
  }, [open, resetSheet])

  useEffect(() => {
    const opening = open && !wasOpenRef.current
    wasOpenRef.current = open
    if (!opening) return
    // A reopen WE triggered to surface a failed create is the same attempt continuing, not a new one:
    // clobbering the name here would hand the user a Retry button with an empty voice name on it.
    if (failureReopenRef.current) {
      failureReopenRef.current = false
      return
    }
    setName(initialName)
  }, [initialName, open])

  useEffect(() => {
    if (open) return
    const rememberFocus = (event: FocusEvent) => {
      if (event.target instanceof HTMLElement) returnFocusRef.current = event.target
    }
    document.addEventListener('focusin', rememberFocus)
    return () => document.removeEventListener('focusin', rememberFocus)
  }, [open])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      resetCapture(false)
    }
  }, [resetCapture])

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) resetSheet()
    onOpenChange(nextOpen)
  }

  const continueFromName = () => {
    const trimmed = name.trim()
    if (!trimmed) {
      setError('Enter a voice name.')
      return
    }
    if (trimmed.length > 100) {
      setError('Use a voice name that is 100 characters or fewer.')
      return
    }
    setName(trimmed)
    setError(null)
    setStep('capture')
  }

  const acceptSample = useCallback((nextSample: Omit<Sample, 'previewUrl'>) => {
    resetCapture()
    const previewUrl = URL.createObjectURL(nextSample.file)
    previewUrlRef.current = previewUrl
    setSample({ ...nextSample, previewUrl } as Sample)
    setError(null)
    setStep('review')
  }, [resetCapture])

  const finishRecording = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current)
    timerRef.current = null
    setIsRecording(false)
    const recorder = recorderRef.current
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop()
      } catch {
        resetCapture()
        setError('Recording stopped unexpectedly. Try Record again, or use Upload.')
      }
    }
  }, [resetCapture])

  const startRecording = async () => {
    resetCapture()
    setError(null)
    if (typeof MediaRecorder === 'undefined'
      || typeof MediaRecorder.isTypeSupported !== 'function'
      || typeof navigator.mediaDevices?.getUserMedia !== 'function') {
      setError(RECORDING_UNAVAILABLE)
      return
    }
    const epoch = ++captureEpochRef.current

    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    } catch {
      if (epoch === captureEpochRef.current) {
        setError('Microphone access is unavailable. Allow microphone access and try Record again, or use Upload.')
      }
      return
    }

    if (epoch !== captureEpochRef.current) {
      stream.getTracks().forEach((track) => track.stop())
      return
    }

    const mimeType = RECORDING_MIME_TYPES.find((type) => MediaRecorder.isTypeSupported(type))
    if (!mimeType) {
      stream.getTracks().forEach((track) => track.stop())
      setError(RECORDING_UNAVAILABLE)
      return
    }

    let recorder: MediaRecorder
    try {
      recorder = new MediaRecorder(stream, { mimeType })
    } catch {
      stream.getTracks().forEach((track) => track.stop())
      setError(RECORDING_UNAVAILABLE)
      return
    }

    streamRef.current = stream
    recorderRef.current = recorder
    chunksRef.current = []
    elapsedRef.current = 0
    recorder.ondataavailable = (event) => {
      if (epoch === captureEpochRef.current && event.data.size > 0) chunksRef.current.push(event.data)
    }
    recorder.onstop = async () => {
      if (streamRef.current === stream) streamRef.current = null
      stream.getTracks().forEach((track) => track.stop())
      if (recorderRef.current === recorder) recorderRef.current = null
      if (epoch !== captureEpochRef.current) return

      const durationSeconds = elapsedRef.current
      if (durationSeconds < VOICE_CLONE_MIN_SECONDS) {
        chunksRef.current = []
        setError(`Record at least ${VOICE_CLONE_MIN_SECONDS} seconds before stopping.`)
        return
      }
      if (durationSeconds > VOICE_CLONE_MAX_SECONDS) {
        chunksRef.current = []
        setError(`Record no more than ${VOICE_CLONE_MAX_SECONDS} seconds.`)
        return
      }

      const blob = new Blob(chunksRef.current, { type: mimeType })
      chunksRef.current = []
      const file = new File([blob], `recording.${recordingExtension(mimeType)}`, { type: mimeType })
      try {
        const prepared = await normalizeBrowserVoiceSample(file)
        if (epoch !== captureEpochRef.current) return
        acceptSample({ source: 'recording', file: prepared.file, durationSeconds: prepared.durationSeconds })
      } catch (sampleError) {
        if (epoch !== captureEpochRef.current) return
        setError(sampleError instanceof Error ? sampleError.message : 'This recording could not be prepared. Try again or upload a file.')
      }
    }
    recorder.onerror = () => {
      if (epoch !== captureEpochRef.current) return
      resetCapture()
      setError('Recording stopped unexpectedly. Try Record again, or use Upload.')
    }

    try {
      recorder.start()
    } catch {
      if (epoch === captureEpochRef.current) {
        resetCapture()
        setError('Recording could not start. Try Record again, or use Upload.')
      } else {
        stream.getTracks().forEach((track) => track.stop())
      }
      return
    }
    setIsRecording(true)
    setRecordingDuration(0)
    timerRef.current = setInterval(() => {
      elapsedRef.current += 1
      setRecordingDuration(elapsedRef.current)
      if (elapsedRef.current >= VOICE_CLONE_MAX_SECONDS) finishRecording()
    }, 1000)
  }

  const selectUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0]
    if (!selected) return
    if (selected.size === 0) {
      setError('Choose an audio file that cannot be empty.')
      event.target.value = ''
      return
    }
    if (selected.size >= VOICE_CLONE_MAX_BYTES) {
      setError('Choose an audio file under 10 MB.')
      event.target.value = ''
      return
    }
    const normalized = normalizeUpload(selected)
    if (!normalized) {
      setError('Choose a WAV, MP3, M4A, or WebM audio file.')
      event.target.value = ''
      return
    }
    const epoch = ++captureEpochRef.current
    try {
      const prepared = extensionOf(normalized.name) === 'webm'
        ? await normalizeBrowserVoiceSample(normalized)
        : { file: normalized, ...(await inspectBrowserVoiceSample(normalized)) }
      if (epoch !== captureEpochRef.current) return
      acceptSample({ source: 'upload', file: prepared.file, durationSeconds: prepared.durationSeconds })
    } catch (sampleError) {
      if (epoch !== captureEpochRef.current) return
      setError(sampleError instanceof Error ? sampleError.message : 'This audio file could not be prepared. Try another sample.')
      event.target.value = ''
    }
  }

  const playOrPause = async () => {
    if (!sample) return
    if (audioRef.current && isPlaying) {
      audioRef.current.pause()
      setIsPlaying(false)
      return
    }

    const audio = audioRef.current ?? new Audio(sample.previewUrl)
    audioRef.current = audio
    audio.onended = () => setIsPlaying(false)
    audio.onerror = () => {
      setIsPlaying(false)
      setError('This sample cannot be previewed in your browser. You can still create the clone.')
    }
    try {
      await audio.play()
      setIsPlaying(true)
    } catch {
      setIsPlaying(false)
      setError('This sample cannot be previewed in your browser. You can still create the clone.')
    }
  }

  const removeSample = () => {
    resetCapture()
    setError(null)
    setStep('capture')
  }

  const submit = async () => {
    if (!sample || submittingRef.current) return
    if (transcript.trim().length > 5_000) {
      setError('Use a transcript that is 5,000 characters or fewer.')
      return
    }
    if (!isQwenAudioCloneLanguage(languageHint)) {
      setError('Choose the language spoken in this recording.')
      return
    }

    let attempt = retainedAttemptRef.current
    if (!attempt) {
      attempt = {
        cloneId: crypto.randomUUID(),
        name,
        file: sample.file,
        transcript: transcript.trim(),
        languageHint,
        durationSeconds: sample.durationSeconds,
      }
      retainedAttemptRef.current = attempt
      setRetainedAttempt(attempt)
      onCreateStarted({ cloneId: attempt.cloneId, name: attempt.name })
    }

    const form = new FormData()
    form.set('clone_id', attempt.cloneId)
    form.set('name', attempt.name)
    form.set('languageHint', attempt.languageHint)
    form.set('audio', attempt.file)
    if (attempt.transcript) form.set('ref_text', attempt.transcript)
    if (attempt.durationSeconds !== null) {
      form.set('sample_duration_seconds', String(attempt.durationSeconds))
    }
    if (clientWorkspaceId) form.set('client_workspace_id', clientWorkspaceId)

    const requestEpoch = ++requestEpochRef.current
    submittingRef.current = true
    setSubmitting(true)
    setError(null)
    let outcome: VoiceCloneCreateOutcome = 'ambiguous'
    // Decided inside the request, acted on in `finally` — resetting mid-try would bump the epoch the
    // rest of this function still guards on.
    let clearSheetOnFinish = false
    let reopenSheetOnFinish = false

    // Creation progress belongs to the library once its stable browser ID has
    // been handed off. Closing here keeps the studio usable while the provider
    // request continues; callbacks below still reconcile this exact attempt.
    onOpenChange(false)

    try {
      const response = await fetch('/api/voices', { method: 'POST', body: form })
      let body: unknown = null
      try {
        body = await response.json()
      } catch {
        body = null
      }
      const candidate = body && typeof body === 'object'
        ? (body as { voice?: unknown }).voice
        : null
      const safeVoice = isStudioClonedVoice(candidate) ? candidate : null
      if (safeVoice) onCreated(safeVoice)

      if (response.ok && (safeVoice?.status === 'ready' || safeVoice?.status === 'registering')) {
        outcome = 'created'
        clearSheetOnFinish = requestEpoch === requestEpochRef.current
        return
      }

      const failure = safeFailure(response.status, safeVoice)
      outcome = failure.outcome
      if (requestEpoch === requestEpochRef.current && mountedRef.current) {
        setError(failure.message)
        reopenSheetOnFinish = true
      }
    } catch {
      if (requestEpoch === requestEpochRef.current && mountedRef.current) {
        setError(AMBIGUOUS_RESULT)
        reopenSheetOnFinish = true
      }
    } finally {
      onCreateFinished({ cloneId: attempt.cloneId, outcome })
      if (requestEpoch === requestEpochRef.current) {
        if (outcome !== 'ambiguous') {
          // A DEFINITIVE failure releases the attempt: the user may need a different sample or more
          // credits, so the sample unlocks and the next try is a fresh clone id. An AMBIGUOUS one
          // keeps it, because retrying with the SAME id is what makes the retry safe.
          retainedAttemptRef.current = null
          setRetainedAttempt(null)
        }
        submittingRef.current = false
        if (mountedRef.current) setSubmitting(false)

        if (mountedRef.current) {
          if (clearSheetOnFinish) {
            // The library owns this clone now; clear so the next open starts fresh. The close in
            // `submit()` deliberately skipped this while the request was in flight.
            resetSheet()
          } else if (reopenSheetOnFinish && !openRef.current) {
            // Nothing has told the user this failed — the sheet closed optimistically. Bring it back
            // with the error and, for an ambiguous result, the same-id Retry the copy tells them to use.
            failureReopenRef.current = true
            onOpenChange(true)
          }
        }
      }
    }
  }

  const stepNumber = step === 'name' ? 1 : step === 'capture' ? 2 : 3
  const choiceClass = 'min-h-[88px] min-w-[44px] flex-1 flex-col gap-2 rounded-sm border-border bg-card text-foreground hover:border-primary hover:bg-accent sm:min-h-[112px]'

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent
        side="right"
        className="inset-0 flex h-full w-full max-w-none flex-col overflow-y-auto border-l-0 bg-background p-5 lg:inset-y-0 lg:left-auto lg:right-0 lg:w-full lg:max-w-lg lg:border-l lg:p-8"
        onOpenAutoFocus={() => {
          if (!returnFocusRef.current && document.activeElement instanceof HTMLElement) {
            returnFocusRef.current = document.activeElement
          }
        }}
        onCloseAutoFocus={(event) => {
          if (!returnFocusRef.current) return
          event.preventDefault()
          returnFocusRef.current.focus()
          returnFocusRef.current = null
        }}
      >
        <SheetHeader className="pr-12 text-left">
          <p className="text-xs font-semibold uppercase tracking-wide text-primary">Step {stepNumber} of 3</p>
          <SheetTitle className="font-display text-2xl font-medium">Clone your voice</SheetTitle>
          <SheetDescription>
            Name it, add a clear sample, then review the credit reservation.
          </SheetDescription>
        </SheetHeader>

        <div className="grid grid-cols-3 gap-2" aria-hidden="true">
          {[1, 2, 3].map((part) => (
            <div key={part} className={`h-1 rounded-sm ${part <= stepNumber ? 'bg-primary' : 'bg-border'}`} />
          ))}
        </div>

        {error && (
          <div role="alert" aria-live="polite" className="flex items-start gap-2 rounded-sm border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p>{error}</p>
          </div>
        )}

        <div className="flex-1 py-2">
          {step === 'name' && (
            <div className="space-y-2">
              <Label htmlFor="clone-voice-name">Voice name</Label>
              <Input
                id="clone-voice-name"
                autoFocus
                value={name}
                onChange={(event) => {
                  setName(event.target.value)
                  setError(null)
                }}
                placeholder="Maya"
                aria-describedby="clone-name-help"
                className="min-h-[44px]"
              />
              <p id="clone-name-help" className="text-sm text-muted-foreground">Use the name you want to see in My Voices.</p>
            </div>
          )}

          {step === 'capture' && (
            <div className="space-y-5">
              <div>
                <h3 className="font-display text-lg font-medium text-foreground">Add a voice sample</h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  Use 10–60 seconds with one clear speaker and little background noise.
                </p>
              </div>

              {!sample && !isRecording && (
                <div className="flex flex-col gap-3 sm:flex-row">
                  <Button type="button" variant="outline" className={choiceClass} onClick={startRecording}>
                    <Mic className="h-5 w-5" aria-hidden="true" />
                    Record
                  </Button>
                  <Button type="button" variant="outline" className={choiceClass} onClick={() => fileInputRef.current?.click()}>
                    <Upload className="h-5 w-5" aria-hidden="true" />
                    Upload
                  </Button>
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept={UPLOAD_ACCEPT}
                aria-label="Voice sample upload"
                className="sr-only"
                onChange={selectUpload}
              />

              {isRecording && (
                <div className="rounded-sm border border-border bg-card p-4">
                  <p className="font-medium text-foreground" aria-live="polite">Recording — {recordingDuration} seconds</p>
                  <p className="mt-1 text-sm text-muted-foreground">Speak naturally in a quiet space.</p>
                  <Button type="button" variant="outline" className="mt-4 min-h-[44px]" onClick={finishRecording}>
                    Stop recording
                  </Button>
                </div>
              )}

              {sample && (
                <SampleReview sample={sample} isPlaying={isPlaying} locked={false} onPlay={playOrPause} onRemove={removeSample} />
              )}
            </div>
          )}

          {step === 'review' && sample && (
            <div className="space-y-6">
              <div className="border-y border-border py-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Voice name</p>
                <p className="mt-1 font-display text-xl font-medium text-foreground">{name}</p>
              </div>

              <SampleReview sample={sample} isPlaying={isPlaying} locked={retainedAttempt !== null} onPlay={playOrPause} onRemove={removeSample} />

              <div className="space-y-2">
                <Label htmlFor="clone-sample-language">Language spoken in this recording</Label>
                <p id="clone-sample-language-help" className="text-sm text-muted-foreground">
                  Choose the language spoken in your sample. We do not infer this from your recording.
                </p>
                <select
                  id="clone-sample-language"
                  value={languageHint}
                  required
                  disabled={retainedAttempt !== null}
                  onChange={(event) => {
                    const value = event.target.value
                    setLanguageHint(isQwenAudioCloneLanguage(value) ? value : '')
                    setError(null)
                  }}
                  aria-describedby="clone-sample-language-help"
                  className="flex min-h-[44px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <option value="" disabled>Choose a language</option>
                  {QWEN_AUDIO_CLONE_LANGUAGES.map((language) => (
                    <option key={language.code} value={language.code}>{language.label}</option>
                  ))}
                </select>
              </div>

              <div className="space-y-2">
                <Label htmlFor="clone-transcript">Transcript (optional)</Label>
                <p id="clone-transcript-help" className="text-sm text-muted-foreground">
                  Add the words spoken in the sample. This may improve clone quality.
                </p>
                <Textarea
                  id="clone-transcript"
                  value={transcript}
                  onChange={(event) => setTranscript(event.target.value)}
                  disabled={retainedAttempt !== null}
                  aria-describedby="clone-transcript-help"
                  rows={4}
                  placeholder="Type what is spoken in the sample."
                />
              </div>

              <div className="rounded-sm border border-border bg-editorial-callout p-4 text-sm text-foreground">
                <p className="font-semibold">Creation reservation: {VOICE_CLONE_COST} credits</p>
                <p className="mt-1">
                  Creating temporarily reserves {VOICE_CLONE_COST} credits. The reservation becomes a one-time creation charge only after the provider accepts the voice. Voice generation pricing remains separate.
                </p>
                {availableCredits !== null && availableCredits < VOICE_CLONE_COST && (
                  <p className="mt-3 text-destructive">
                    You currently have {availableCredits} credits.{' '}
                    <Link href="/dashboard/settings?tab=billing" className="font-medium underline underline-offset-2">
                      Get more credits
                    </Link>
                    .
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        <SheetFooter className="gap-3 border-t border-border pt-5 sm:space-x-0">
          {step !== 'name' && (
            <Button
              type="button"
              variant="outline"
              className="min-h-[44px]"
              disabled={submitting || retainedAttempt !== null}
              onClick={() => {
                setError(null)
                setStep(step === 'review' ? 'capture' : 'name')
              }}
            >
              Back
            </Button>
          )}
          {step === 'name' && (
            <Button type="button" className="min-h-[44px]" onClick={continueFromName}>Continue</Button>
          )}
          {step === 'capture' && sample && (
            <Button type="button" className="min-h-[44px]" onClick={() => setStep('review')}>Continue to review</Button>
          )}
          {step === 'review' && sample && (
            <Button
              type="button"
              className="min-h-[44px]"
              disabled={submitting || languageHint === '' || (availableCredits !== null && availableCredits < VOICE_CLONE_COST)}
              onClick={submit}
            >
              {submitting
                ? 'Creating voice…'
                : `${retainedAttempt ? 'Retry' : 'Create'} “${retainedAttempt?.name ?? name}” — ${VOICE_CLONE_COST} credits`}
            </Button>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}

function SampleReview({
  sample,
  isPlaying,
  locked,
  onPlay,
  onRemove,
}: {
  sample: Sample
  isPlaying: boolean
  locked: boolean
  onPlay(): void
  onRemove(): void
}) {
  const detail = sample.source === 'recording'
    ? `Recording — ${sample.durationSeconds} seconds`
    : sample.file.name
  return (
    <div className="rounded-sm border border-border bg-card p-4">
      <p className="font-medium text-foreground">{detail}</p>
      <p className="mt-1 text-sm text-muted-foreground">
        {sample.source === 'recording'
          ? `${sample.durationSeconds} seconds, measured by this recording.`
          : 'The provider checks uploaded samples during creation.'}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button type="button" variant="outline" className="min-h-[44px]" disabled={locked} onClick={onPlay}>
          {isPlaying ? <Pause className="mr-2 h-4 w-4" aria-hidden="true" /> : <Play className="mr-2 h-4 w-4" aria-hidden="true" />}
          {isPlaying ? 'Pause sample' : 'Play sample'}
        </Button>
        <Button type="button" variant="outline" className="min-h-[44px]" disabled={locked} onClick={onRemove}>Remove sample</Button>
        <Button type="button" variant="ghost" className="min-h-[44px]" disabled={locked} onClick={onRemove}>Replace sample</Button>
      </div>
    </div>
  )
}
