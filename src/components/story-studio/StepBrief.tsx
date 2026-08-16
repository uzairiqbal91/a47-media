'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Spinner } from '@/components/ui/spinner'
import { Sparkles, RefreshCw, Check } from 'lucide-react'
import {
  BRIEF_LENGTHS, BRIEF_ENDINGS, BRIEF_TONES, BRIEF_LENGTH_SPEC, BRIEF_ENDING_LABELS, BRIEF_TONE_LABELS,
  type Brief, type BriefLength, type BriefEnding, type BriefTone, type ClarifyQuestion,
} from '@/types/story-studio'

interface StepBriefProps {
  brief: Brief | null
  generating: boolean
  error: string | null
  // true when the idea is a pasted story/script → auto-draft the brief + infer tone/ending
  richInput: boolean
  episodeId: string
  onGenerate: (options: { length: BriefLength; ending?: BriefEnding; tone?: BriefTone; answers?: Array<{ q: string; a: string }> }) => void
  onChange: (brief: Brief) => void
  onConfirm: (brief: Brief) => void
}

function Pills<T extends string>({ label, options, value, labelFor, onSelect, disabled }: {
  label: string
  options: readonly T[]
  value: T
  labelFor: (v: T) => string
  onSelect: (v: T) => void
  disabled: boolean
}) {
  return (
    <div>
      <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <div className="flex flex-wrap gap-2">
        {options.map(o => (
          <button
            key={o}
            type="button"
            disabled={disabled}
            onClick={() => onSelect(o)}
            className={`rounded-full border px-3 py-1 text-xs transition-colors disabled:opacity-50 ${
              o === value ? 'border-primary bg-primary/10 font-medium text-primary' : 'border-border text-muted-foreground hover:border-foreground/40'
            }`}
          >
            {labelFor(o)}
          </button>
        ))}
      </div>
    </div>
  )
}

export function StepBrief({ brief, generating, error, richInput, episodeId, onGenerate, onChange, onConfirm }: StepBriefProps) {
  const [length, setLength] = useState<BriefLength>(brief?.length ?? (richInput ? 'extended' : 'standard'))
  const [ending, setEnding] = useState<BriefEnding>(brief?.ending ?? 'resolved')
  const [tone, setTone] = useState<BriefTone>(brief?.tone ?? 'serious')

  // Phase 2 clarify: triage the idea on entry (non-rich, no brief). Questions
  // surface a sub-genre conflict or thin-idea gaps; answers feed generation.
  const [clarifyState, setClarifyState] = useState<'idle' | 'loading' | 'done'>('idle')
  const [questions, setQuestions] = useState<ClarifyQuestion[]>([])
  const [answers, setAnswers] = useState<Record<number, string>>({})
  const clarifyTried = useRef(false)
  useEffect(() => {
    if (richInput || brief || clarifyTried.current) return
    clarifyTried.current = true
    setClarifyState('loading')
    fetch(`/api/story-studio/episodes/${episodeId}/clarify`, { method: 'POST' })
      .then(r => r.json())
      .then(j => setQuestions(Array.isArray(j.questions) ? j.questions : []))
      .catch(() => setQuestions([]))
      .finally(() => setClarifyState('done'))
  }, [richInput, brief, episodeId])

  const answeredList = () => questions
    .map((q, i) => (answers[i]?.trim() ? { q: q.question, a: answers[i].trim() } : null))
    .filter((x): x is { q: string; a: string } => !!x)

  // keep the pills in sync when a brief arrives or is regenerated
  useEffect(() => {
    if (brief) { setLength(brief.length); setEnding(brief.ending); setTone(brief.tone) }
  }, [brief])

  // Fast path: a pasted story auto-drafts the brief on entry (default Extended,
  // tone+ending inferred from the source) so the user just confirms. Fires once;
  // an error drops to the manual picker below.
  const autoTried = useRef(false)
  useEffect(() => {
    if (richInput && !brief && !generating && !error && !autoTried.current) {
      autoTried.current = true
      onGenerate({ length: 'extended' })
    }
  }, [richInput, brief, generating, error, onGenerate])

  // a pill change updates local state and, once a brief exists, the brief itself
  // (persisted on confirm; the options feed the beat prompt directly).
  const chooseLength = (v: BriefLength) => { setLength(v); if (brief) onChange({ ...brief, length: v, confirmed: false }) }
  const chooseEnding = (v: BriefEnding) => { setEnding(v); if (brief) onChange({ ...brief, ending: v, confirmed: false }) }
  const chooseTone = (v: BriefTone) => { setTone(v); if (brief) onChange({ ...brief, tone: v, confirmed: false }) }

  const optionPills = (
    <div className="space-y-3">
      <Pills label="Length" options={BRIEF_LENGTHS} value={length} labelFor={v => BRIEF_LENGTH_SPEC[v].label}
        onSelect={chooseLength} disabled={generating} />
      <Pills label="Ending" options={BRIEF_ENDINGS} value={ending} labelFor={v => BRIEF_ENDING_LABELS[v]}
        onSelect={chooseEnding} disabled={generating} />
      <Pills label="Tone" options={BRIEF_TONES} value={tone} labelFor={v => BRIEF_TONE_LABELS[v]}
        onSelect={chooseTone} disabled={generating} />
    </div>
  )

  // ── Rich input: auto-drafting on entry → show progress (unless it errored) ──
  if (!brief && richInput && !error) {
    return (
      <div className="flex flex-col items-center gap-3 px-5 py-10 text-center">
        <Spinner className="h-6 w-6" />
        <p className="max-w-md text-sm text-muted-foreground">
          Reading your story and drafting a brief you can confirm — one moment…
        </p>
      </div>
    )
  }

  // ── Clarify triage in flight (non-rich) ──
  if (!brief && clarifyState === 'loading' && !error) {
    return (
      <div className="flex flex-col items-center gap-3 px-5 py-10 text-center">
        <Spinner className="h-6 w-6" />
        <p className="max-w-md text-sm text-muted-foreground">Reviewing your idea…</p>
      </div>
    )
  }

  // ── No brief yet: clarify questions (if any) + pick direction → generate ──
  if (!brief) {
    return (
      <div className="space-y-4 px-5 py-5">
        <p className="text-sm text-muted-foreground">
          Shape the story before it&rsquo;s built: {questions.length > 0 ? 'answer what fits, then ' : ''}pick a direction and generate a one-screen brief you confirm.
        </p>

        {questions.length > 0 && (
          <div className="space-y-3">
            {questions.map((q, i) => (
              <div key={i} className="rounded-lg border border-border bg-muted/30 p-3">
                <p className="text-sm font-medium text-foreground">{q.question}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {q.options.map(opt => (
                    <button
                      key={opt} type="button" disabled={generating}
                      onClick={() => setAnswers(a => ({ ...a, [i]: opt }))}
                      className={`rounded-full border px-3 py-1 text-xs transition-colors disabled:opacity-50 ${
                        answers[i] === opt ? 'border-primary bg-primary/10 font-medium text-primary' : 'border-border text-muted-foreground hover:border-foreground/40'
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
                <input
                  value={answers[i] && !q.options.includes(answers[i]) ? answers[i] : ''}
                  placeholder="or type your own…" disabled={generating} maxLength={600}
                  onChange={e => setAnswers(a => ({ ...a, [i]: e.target.value }))}
                  className="mt-2 w-full rounded-md border border-border bg-background px-2 py-1.5 text-xs disabled:opacity-50"
                />
              </div>
            ))}
          </div>
        )}

        {optionPills}
        {error && <p className="text-sm text-destructive">{error}</p>}
        <div className="flex justify-end">
          <Button
            onClick={() => onGenerate({ length, ending, tone, answers: answeredList().length ? answeredList() : undefined })}
            disabled={generating}
          >
            {generating ? <Spinner className="mr-2 h-4 w-4" /> : <Sparkles className="mr-2 h-4 w-4" />}
            {generating ? 'Writing the brief…' : 'Generate brief'}
          </Button>
        </div>
      </div>
    )
  }

  // ── Brief exists: edit → confirm (hard gate to beats) ──
  const update = (patch: Partial<Brief>) => onChange({ ...brief, ...patch, confirmed: false })
  const updateLead = (patch: Partial<Brief['lead']>) => onChange({ ...brief, lead: { ...brief.lead, ...patch }, confirmed: false })

  return (
    <div className="space-y-4 px-5 py-5">
      {optionPills}

      <div className="space-y-3 rounded-lg border border-border p-4">
        <div>
          <label className="block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Logline</label>
          <Textarea value={brief.logline} minRows={2} maxRows={8} maxLength={400} disabled={generating} className="mt-1 text-sm"
            onChange={e => update({ logline: e.target.value })} />
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Lead — name (optional)</label>
            <input value={brief.lead.name ?? ''} maxLength={80} disabled={generating}
              className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm disabled:opacity-50"
              onChange={e => updateLead({ name: e.target.value || undefined })} />
          </div>
          <div>
            <label className="block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Lead — role</label>
            <input value={brief.lead.role} maxLength={160} disabled={generating}
              className="mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm disabled:opacity-50"
              onChange={e => updateLead({ role: e.target.value })} />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Wants</label>
            <Textarea value={brief.lead.wants} minRows={2} maxRows={8} maxLength={300} disabled={generating} className="mt-1 text-sm"
              onChange={e => updateLead({ wants: e.target.value })} />
          </div>
          <div>
            <label className="block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Flaw / wound</label>
            <Textarea value={brief.lead.flaw} minRows={2} maxRows={8} maxLength={300} disabled={generating} className="mt-1 text-sm"
              onChange={e => updateLead({ flaw: e.target.value })} />
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-medium uppercase tracking-wide text-muted-foreground">Setting</label>
          <Textarea value={brief.setting} minRows={2} maxRows={8} maxLength={500} disabled={generating} className="mt-1 text-sm"
            onChange={e => update({ setting: e.target.value })} />
        </div>
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="flex items-center justify-between gap-2">
        <Button variant="outline" disabled={generating} onClick={() => onGenerate({ length, ending, tone })}>
          {generating ? <Spinner className="mr-2 h-4 w-4" /> : <RefreshCw className="mr-2 h-4 w-4" />}
          Regenerate
        </Button>
        <Button disabled={generating || !brief.logline.trim() || !brief.lead.role.trim() || !brief.setting.trim()} onClick={() => onConfirm(brief)}>
          {generating ? <Spinner className="mr-2 h-4 w-4" /> : <Check className="mr-2 h-4 w-4" />}
          Confirm &amp; build beats
        </Button>
      </div>
    </div>
  )
}
