'use client'

import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { AudioLines, Loader2, Play, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { VoiceHistoryList } from './VoiceHistoryList'
import {
  AI_VOICE_MODELS,
  ILMU_TTS_MODEL,
  calculateVoiceCreditCost,
  countWords,
  maxCharsFor,
  type AiVoiceGeneration,
  type VoiceWithSample,
} from '@/lib/ai/ai-voice-models'

interface VoiceStudioProps {
  voices: VoiceWithSample[]
  initialGenerations: AiVoiceGeneration[]
}

export function VoiceStudio({ voices, initialGenerations }: VoiceStudioProps) {
  const [generations, setGenerations] = useState<AiVoiceGeneration[]>(initialGenerations)
  const [text, setText] = useState('')
  const [model] = useState(ILMU_TTS_MODEL) // single model at launch; the picker shell is ready for more
  const [voiceId, setVoiceId] = useState(voices[0]?.id ?? 'voice_1')
  const [submitting, setSubmitting] = useState(false)
  const [playingSample, setPlayingSample] = useState<string | null>(null)
  const sampleAudioRef = useRef<HTMLAudioElement | null>(null)

  const maxChars = maxCharsFor(model)
  const wordCount = useMemo(() => countWords(text), [text])
  const creditCost = wordCount > 0 ? calculateVoiceCreditCost(model, wordCount) : 0
  const overCap = text.length > maxChars
  const canSubmit = !submitting && wordCount > 0 && !overCap

  const toggleSample = (voice: VoiceWithSample) => {
    if (!voice.sampleUrl) return
    if (playingSample === voice.id) {
      sampleAudioRef.current?.pause()
      setPlayingSample(null)
      return
    }
    sampleAudioRef.current?.pause()
    const audio = new Audio(voice.sampleUrl)
    audio.onended = () => setPlayingSample(null)
    audio.onerror = () => setPlayingSample(null)
    sampleAudioRef.current = audio
    setPlayingSample(voice.id)
    void audio.play().catch(() => setPlayingSample(null))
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
    const prev = generations
    setGenerations((g) => g.filter((x) => x.id !== id))
    const res = await fetch(`/api/ai-voice/${id}`, { method: 'DELETE' })
    if (!res.ok) {
      setGenerations(prev) // revert — and say so, a silent reappear reads as a glitch
      toast.error('Could not delete that generation')
    }
  }

  const modelConfig = AI_VOICE_MODELS[model]

  return (
    <div className="mx-auto max-w-3xl space-y-8 p-6">
      <header>
        <h1 className="font-serif text-2xl text-foreground flex items-center gap-2">
          <AudioLines className="h-6 w-6" />
          AI Voice
        </h1>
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
            <div
              key={v.id}
              className={`inline-flex items-center gap-1 rounded-full border pl-3 pr-1.5 py-1 text-xs transition ${
                voiceId === v.id
                  ? 'border-primary bg-primary/10 text-primary font-medium'
                  : 'border-editorial-rule text-muted-foreground hover:border-foreground/40'
              }`}
            >
              <button type="button" onClick={() => setVoiceId(v.id)} className="py-0.5">
                {v.label}
              </button>
              {v.sampleUrl && (
                <button
                  type="button"
                  aria-label={`Play ${v.label} sample`}
                  onClick={() => toggleSample(v)}
                  className="rounded-full p-1 hover:bg-primary/10"
                >
                  {playingSample === v.id ? <Square className="h-3 w-3" /> : <Play className="h-3 w-3" />}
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
          rows={8}
          className="resize-y"
        />
        <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
          <span className={overCap ? 'text-destructive' : ''}>
            {wordCount.toLocaleString()} words · {text.length.toLocaleString()}/{maxChars.toLocaleString()} characters
            {overCap && ' — over the model limit'}
          </span>
          <span data-testid="credit-cost" className="font-medium text-foreground">
            {creditCost > 0 ? `${creditCost} credit${creditCost === 1 ? '' : 's'}` : '—'}
          </span>
        </div>
      </section>

      <Button onClick={handleGenerate} disabled={!canSubmit} className="w-full">
        {submitting ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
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
