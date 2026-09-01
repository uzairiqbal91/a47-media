'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { AudioLines, Loader2, Play, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { VoiceHistoryList } from './VoiceHistoryList'
import {
  AI_VOICE_MODELS,
  ILMU_TTS_MODEL,
  billableWords,
  calculateVoiceCreditCost,
  maxCharsFor,
  type AiVoiceGeneration,
  type VoiceWithSample,
} from '@/lib/ai/ai-voice-models'
import { consumeCreationPrefill } from '@/lib/dashboard/creation-prefill'
import type { OnboardingDraft } from '@/lib/onboarding/creator-onboarding'

interface VoiceStudioProps {
  voices: VoiceWithSample[]
  initialGenerations: AiVoiceGeneration[]
  initialDraft?: Extract<OnboardingDraft, { mode: 'voice' }>
}

export function VoiceStudio({ voices, initialGenerations, initialDraft }: VoiceStudioProps) {
  const [generations, setGenerations] = useState<AiVoiceGeneration[]>(initialGenerations)
  const [text, setText] = useState('')
  const [model] = useState(ILMU_TTS_MODEL) // single model at launch; the picker shell is ready for more
  const [voiceId, setVoiceId] = useState(voices[0]?.id ?? 'voice_1')
  const [submitting, setSubmitting] = useState(false)
  const [playingSample, setPlayingSample] = useState<string | null>(null)
  const sampleAudioRef = useRef<HTMLAudioElement | null>(null)

  useEffect(() => {
    const draft = initialDraft ?? consumeCreationPrefill('voice')
    if (draft) setText(draft.script)
  }, [initialDraft])

  const maxChars = maxCharsFor(model)
  // The SAME measure the server bills on. Using `countWords` here while the route
  // charges `billableWords` would show "1 credit" and take 7 for a spaceless script.
  const wordCount = useMemo(() => billableWords(model, text), [model, text])
  const creditCost = wordCount > 0 ? calculateVoiceCreditCost(model, wordCount) : 0
  // Measured on the TRIMMED length, matching what the route caps — otherwise
  // trailing newlines block a script the server would have accepted.
  const trimmedLength = text.trim().length
  const overCap = trimmedLength > maxChars
  const canSubmit = !submitting && wordCount > 0 && !overCap

  // Nothing else stops a preview: the element lives in a ref, not the DOM, so
  // navigating away mid-clip left it playing over whatever page came next.
  useEffect(() => {
    return () => {
      sampleAudioRef.current?.pause()
      sampleAudioRef.current = null
    }
  }, [])

  const toggleSample = (voice: VoiceWithSample) => {
    if (!voice.sampleUrl) return
    if (playingSample === voice.id) {
      sampleAudioRef.current?.pause()
      setPlayingSample(null)
      return
    }
    sampleAudioRef.current?.pause()
    const audio = new Audio(voice.sampleUrl)
    // Every callback checks it is still the CURRENT element before clearing the
    // indicator. Switching pills quickly otherwise let the superseded clip's late
    // `onerror`/rejected `play()` turn off the pill for the one now playing.
    const clearIfCurrent = () => {
      if (sampleAudioRef.current === audio) setPlayingSample(null)
    }
    audio.onended = clearIfCurrent
    audio.onerror = clearIfCurrent
    sampleAudioRef.current = audio
    setPlayingSample(voice.id)
    void audio.play().catch(clearIfCurrent)
  }

  const handleGenerate = async () => {
    if (!canSubmit) return
    setSubmitting(true)
    try {
      const res = await fetch('/api/ai-voice', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, model, voiceId }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(body.error ?? 'Generation failed')
        return
      }
      setGenerations((prev) => [{ ...body.generation, audioUrl: body.audioUrl }, ...prev])
      setText('') // clear for the next job — the script lives on in the library entry
      toast.success('Voiceover ready')
    } catch {
      toast.error('Network error — nothing was generated')
    } finally {
      setSubmitting(false)
    }
  }

  const handleDelete = async (id: string) => {
    // Snapshot only the ROW being removed, never the whole array.
    //
    // The rollback used to restore a `generations` value captured in this
    // closure, which silently discarded anything added since — a generate that
    // completed during the request, or another row a concurrent delete had
    // already removed. Reinserting the single row via a functional update leaves
    // every other concurrent change intact.
    const removed = generations.find((g) => g.id === id)
    setGenerations((g) => g.filter((x) => x.id !== id))

    let ok = false
    try {
      const res = await fetch(`/api/ai-voice/${id}`, { method: 'DELETE' })
      // A 404 means it is already gone — restoring it would resurrect a row that no
      // longer exists and that every retry would 404 on again.
      ok = res.ok || res.status === 404
      if (!ok) {
        const body = await res.json().catch(() => ({}))
        toast.error(body.error ?? 'Could not delete that generation')
      }
    } catch {
      toast.error('Network error — the voiceover was not deleted')
    }

    if (!ok && removed) {
      setGenerations((g) =>
        g.some((x) => x.id === id)
          ? g
          : [...g, removed].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      )
    }
  }

  const modelConfig = AI_VOICE_MODELS[model]

  // KTD4 — no creation sheet and no lifecycle change here. This studio is already a
  // centred single column with the form above the history and a synchronous generate,
  // so U10 is sizing only: `<main>`'s own `px-4` is the phone gutter, and the 24px of
  // inner padding would otherwise leave 240px of content on a 320px screen.
  return (
    <div className="mx-auto max-w-3xl space-y-6 p-0 lg:space-y-8 lg:p-6">
      <header>
        <h2 className="flex items-center gap-2 text-xl font-semibold text-foreground">
          <AudioLines className="h-6 w-6" aria-hidden="true" />
          AI Voice
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Turn text into voice. 1 credit ≈ 1 minute of speech ({modelConfig.wordsPerCredit} words).
        </p>
      </header>

      {/* Model picker — one entry at launch, shell ready for more */}
      <section>
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">Model</div>
        <div className="inline-flex items-center gap-1.5 rounded-full border border-primary bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary">
          {modelConfig.name}
        </div>
      </section>

      {/* Voice picker with sample playback */}
      <section>
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">Voice</div>
        <div className="flex flex-wrap gap-2">
          {voices.map((v) => (
            // R4 — the pill and both of its controls reach 44px on touch and keep
            // their cursor-sized boxes from `lg` up.
            <div
              key={v.id}
              className={`inline-flex min-h-[44px] items-center gap-1 rounded-full border pl-3 pr-1.5 py-1 text-xs transition lg:min-h-0 ${
                voiceId === v.id
                  ? 'border-primary bg-primary/10 text-primary font-medium'
                  : 'border-editorial-rule text-muted-foreground hover:border-foreground/40'
              }`}
            >
              <button
                type="button"
                onClick={() => setVoiceId(v.id)}
                aria-pressed={voiceId === v.id}
                className="min-h-[44px] py-0.5 lg:min-h-0"
              >
                {v.label}
              </button>
              {v.sampleUrl && (
                <button
                  type="button"
                  aria-label={`Play ${v.label} sample`}
                  onClick={() => toggleSample(v)}
                  className="flex h-11 w-11 items-center justify-center rounded-full p-1 hover:bg-primary/10 lg:h-auto lg:w-auto"
                >
                  {playingSample === v.id
                    ? <Square className="h-3 w-3" aria-hidden="true" />
                    : <Play className="h-3 w-3" aria-hidden="true" />}
                </button>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* Script */}
      <section>
        <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">Script</div>
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Paste or write the script to voice — Bahasa Melayu, English, or both…"
          minRows={8}
          maxRows={24}
          expandLabel="Edit script"
        />
        {/* Wraps below `sm`: the word/character line and the credit cost do not fit on
            one row at 320px, and `justify-between` would otherwise squeeze both. */}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className={overCap ? 'text-destructive' : ''}>
            {wordCount.toLocaleString()} words · {trimmedLength.toLocaleString()}/{maxChars.toLocaleString()} characters
            {overCap && ' — over the model limit'}
          </span>
          <span data-testid="credit-cost" className="font-medium text-foreground">
            {creditCost > 0 ? `${creditCost} credit${creditCost === 1 ? '' : 's'}` : '—'}
          </span>
        </div>
      </section>

      {/* KTD4 — generation is synchronous here, so this in-place spinner IS the feedback
          mechanism. `aria-busy` states it for anything not reading the label. */}
      <Button onClick={handleGenerate} disabled={!canSubmit} aria-busy={submitting} className="h-auto min-h-[44px] w-full whitespace-normal py-2">
        {submitting ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
            Generating… long scripts can take a few minutes
          </>
        ) : (
          `Generate voiceover${creditCost > 0 ? ` — ${creditCost} credit${creditCost === 1 ? '' : 's'}` : ''}`
        )}
      </Button>

      <VoiceHistoryList generations={generations} voices={voices} onDelete={handleDelete} />
    </div>
  )
}
