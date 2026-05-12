'use client'

import { useState, useMemo, useCallback } from 'react'
import { useDebouncedSave } from '@/lib/clients/use-debounced-save'
import { toast } from 'sonner'
import {
  Loader2,
  Sparkles,
  AlertCircle,
  AlertTriangle,
  Plus,
  X,
  Save,
  RefreshCw,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from '@/components/ui/tabs'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { ExtractedFromTranscriptBadge } from './ExtractedFromTranscriptBadge'
import { InterviewExtractOverwriteDialog } from './InterviewExtractOverwriteDialog'
import type { LensVersionLite } from './ClientDetailLayout'
import type { ClientInterview } from '@/types/database'

/**
 * Pipeline step 2 — Interview (U10).
 *
 * Largest component in the pipeline. Three stacked sub-sections:
 *
 *   1. Question generation — POSTs the generate-questions endpoint with a
 *      Sample-Lens prereq, then renders the resulting 6-section question set
 *      as an editable list (add / remove / inline edit). Saves via PATCH.
 *   2. Transcript paste + Manual capture — tabs share the same downstream
 *      capture form. The Transcript tab runs the extract endpoint with a
 *      token estimate and merge-on-overwrite confirmation; the Manual tab
 *      lets the AM type answers directly.
 *   3. Capture form — six section textareas + notes. Each AI-extracted field
 *      shows an `ExtractedFromTranscriptBadge` until the AM mutates it.
 *      "Generate House Lens by Q&A" is gated on all six fields being filled.
 *
 * The R24 uniform UX contract applies to all three AI buttons.
 */

const SECTION_KEYS = [
  'brand_voice',
  'target_audience',
  'topics_covered',
  'tone_style',
  'editorial_perspective',
  'content_goals',
] as const
type SectionKey = (typeof SECTION_KEYS)[number]

const SECTION_LABELS: Record<SectionKey, string> = {
  brand_voice: 'Brand Voice & Personality',
  target_audience: 'Target Audience',
  topics_covered: 'Topics Covered',
  tone_style: 'Tone & Style',
  editorial_perspective: 'Editorial Perspective',
  content_goals: 'Content Goals',
}

const TRANSCRIPT_TOKEN_LIMIT = 25_000
/** Rough estimate: 1 token ≈ 4 chars. Cheap; no tokenizer dependency. */
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}
function wordCount(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0
}

interface QuestionSection {
  section: string
  questions: string[]
}

interface QuestionSetShape {
  sections: QuestionSection[]
}

export interface InterviewStepProps {
  workspaceId: string
  workspaceName: string
  sampleLens: LensVersionLite | null
  qaLens: LensVersionLite | null
  interview: ClientInterview | null
  onInterviewUpdated: () => void
  onQaLensGenerated: () => void
}

export function InterviewStep({
  workspaceId,
  workspaceName,
  sampleLens,
  interview,
  onInterviewUpdated,
  onQaLensGenerated,
}: InterviewStepProps) {
  // ────────────────────────────────────────────────────────────
  // Sub 1 — Question generation
  // ────────────────────────────────────────────────────────────
  // The DB column defaults to `{}` (empty object) — only treat it as a real
  // question set when it has a populated `sections` array.
  const rawQuestionSet = interview?.interview_question_set as
    | Partial<QuestionSetShape>
    | null
    | undefined
  const initialQuestionSet: QuestionSetShape | null =
    rawQuestionSet && Array.isArray(rawQuestionSet.sections)
      ? (rawQuestionSet as QuestionSetShape)
      : null
  const [questionSet, setQuestionSet] = useState<QuestionSetShape | null>(
    initialQuestionSet
  )
  const [isGeneratingQuestions, setIsGeneratingQuestions] = useState(false)
  const [questionsError, setQuestionsError] = useState<string | null>(null)
  const [isSavingQuestions, setIsSavingQuestions] = useState(false)
  const canGenerateQuestions = !!sampleLens && !isGeneratingQuestions

  async function handleGenerateQuestions() {
    setIsGeneratingQuestions(true)
    setQuestionsError(null)
    try {
      const res = await fetch(
        `/api/clients/${workspaceId}/interview/generate-questions`,
        { method: 'POST' }
      )
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        const msg = body?.error ?? `Question generation failed (${res.status})`
        throw new Error(msg)
      }
      const body = (await res.json()) as {
        question_set: QuestionSetShape
        interview_id: string
      }
      setQuestionSet(body.question_set)
      toast.success('Interview questions generated')
      onInterviewUpdated()
    } catch (err) {
      const msg = (err as Error).message || 'Question generation failed'
      setQuestionsError(msg)
      toast.error(msg)
    } finally {
      setIsGeneratingQuestions(false)
    }
  }

  function updateQuestion(
    sectionIdx: number,
    questionIdx: number,
    value: string
  ) {
    setQuestionSet(prev => {
      if (!prev) return prev
      const next = {
        ...prev,
        sections: prev.sections.map((s, i) =>
          i === sectionIdx
            ? {
                ...s,
                questions: s.questions.map((q, j) =>
                  j === questionIdx ? value : q
                ),
              }
            : s
        ),
      }
      return next
    })
  }

  function removeQuestion(sectionIdx: number, questionIdx: number) {
    setQuestionSet(prev => {
      if (!prev) return prev
      return {
        ...prev,
        sections: prev.sections.map((s, i) =>
          i === sectionIdx
            ? {
                ...s,
                questions: s.questions.filter((_, j) => j !== questionIdx),
              }
            : s
        ),
      }
    })
  }

  function addQuestion(sectionIdx: number) {
    setQuestionSet(prev => {
      if (!prev) return prev
      return {
        ...prev,
        sections: prev.sections.map((s, i) =>
          i === sectionIdx ? { ...s, questions: [...s.questions, ''] } : s
        ),
      }
    })
  }

  async function handleSaveQuestions() {
    if (!questionSet) return
    setIsSavingQuestions(true)
    try {
      const res = await fetch(`/api/clients/${workspaceId}/interview`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ interview_question_set: questionSet }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body?.error ?? `Save failed (${res.status})`)
      }
      toast.success('Question set saved')
      onInterviewUpdated()
    } catch (err) {
      toast.error((err as Error).message || 'Save failed')
    } finally {
      setIsSavingQuestions(false)
    }
  }

  // ────────────────────────────────────────────────────────────
  // Sub 2 — Transcript + Manual
  // ────────────────────────────────────────────────────────────
  const [transcript, setTranscript] = useState(interview?.transcript ?? '')
  const tokenEstimate = useMemo(() => estimateTokens(transcript), [transcript])
  const transcriptTooLarge = tokenEstimate > TRANSCRIPT_TOKEN_LIMIT
  const [isExtracting, setIsExtracting] = useState(false)
  const [extractError, setExtractError] = useState<string | null>(null)

  // Auto-save the transcript draft (debounced 1.5s) to client_interviews.transcript
  // so a page reload doesn't blank the AM's paste. Only fires when an interview
  // row already exists for this workspace (the row is created the first time
  // questions are generated). If the AM pastes a transcript before generating
  // questions, the draft is held in memory until the row exists.
  const saveTranscriptDraft = useCallback(
    async (next: string) => {
      if (!interview?.id) return
      try {
        const res = await fetch(`/api/clients/${workspaceId}/interview`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ transcript: next }),
        })
        if (!res.ok) {
          // A non-2xx here is silent data loss from the AM's POV. Log it
          // so it's at least visible in the browser console + any error
          // monitoring; we still don't toast (would interrupt typing
          // mid-paste). Surfacing this via a passive "Save failed —
          // your transcript may not be saved" status indicator is the
          // intended v2 fix.
          console.error(
            `[clients/interview] transcript autosave failed: ${res.status} ${res.statusText}`
          )
        }
      } catch (err) {
        // Network failure path — same posture as the !res.ok branch.
        console.error(
          '[clients/interview] transcript autosave threw',
          err
        )
      }
    },
    [workspaceId, interview?.id]
  )
  useDebouncedSave(transcript, saveTranscriptDraft, 1500)

  // ────────────────────────────────────────────────────────────
  // Sub 3 — Capture form (shared by both tabs)
  // ────────────────────────────────────────────────────────────
  const captured = (interview?.captured_answers ?? {}) as Record<string, string>
  const [answers, setAnswers] = useState<Record<SectionKey, string>>(() => ({
    brand_voice: captured.brand_voice ?? '',
    target_audience: captured.target_audience ?? '',
    topics_covered: captured.topics_covered ?? '',
    tone_style: captured.tone_style ?? '',
    editorial_perspective: captured.editorial_perspective ?? '',
    content_goals: captured.content_goals ?? '',
  }))
  const [notes, setNotes] = useState<string>(
    (captured.additional_notes as string | undefined) ?? ''
  )
  // Server-truth flags from the interview row; these flip to false locally
  // when the AM mutates an extracted value, and to true when the Extract
  // call writes new values.
  const [flags, setFlags] = useState<Record<string, boolean>>(
    () => (interview?.field_origin_flags ?? {}) as Record<string, boolean>
  )
  // Snapshot of the most recent extraction values, so the badge clears the
  // moment the field diverges from what extraction produced.
  const [extractedSnapshot, setExtractedSnapshot] = useState<
    Partial<Record<SectionKey, string>>
  >({})
  const [isSavingAnswers, setIsSavingAnswers] = useState(false)
  const [isGeneratingQa, setIsGeneratingQa] = useState(false)
  const [qaError, setQaError] = useState<string | null>(null)

  // Merge dialog state
  const [mergeOpen, setMergeOpen] = useState(false)
  const [pendingExtraction, setPendingExtraction] = useState<{
    extracted: Partial<Record<SectionKey, string>>
    notes: string | null
  } | null>(null)

  const updateAnswer = useCallback((key: SectionKey, value: string) => {
    setAnswers(prev => ({ ...prev, [key]: value }))
  }, [])

  function showBadge(key: SectionKey) {
    return (
      flags[key] === true &&
      extractedSnapshot[key] !== undefined &&
      extractedSnapshot[key] === answers[key]
    )
  }

  const allAnswersFilled = SECTION_KEYS.every(
    k => (answers[k] ?? '').trim().length > 0
  )

  // Apply the extracted payload to local state, populating empty fields and
  // the explicitly-confirmed `overwriteKeys`.
  const applyExtraction = useCallback(
    (
      extracted: Partial<Record<SectionKey, string>>,
      additionalNotes: string | null,
      overwriteKeys: string[]
    ) => {
      const nextAnswers = { ...answers }
      const nextFlags = { ...flags }
      const snapshot: Partial<Record<SectionKey, string>> = {}
      for (const k of SECTION_KEYS) {
        const incoming = extracted[k]
        if (incoming === undefined) continue
        const currentFilled = (nextAnswers[k] ?? '').trim().length > 0
        if (!currentFilled || overwriteKeys.includes(k)) {
          nextAnswers[k] = incoming
          nextFlags[k] = true
          snapshot[k] = incoming
        }
      }
      setAnswers(nextAnswers)
      setFlags(nextFlags)
      setExtractedSnapshot(snapshot)
      if (
        additionalNotes !== null &&
        additionalNotes !== undefined &&
        (notes.trim().length === 0 || overwriteKeys.includes('additional_notes'))
      ) {
        setNotes(additionalNotes)
      }
    },
    [answers, flags, notes]
  )

  async function callExtract() {
    if (!interview) {
      toast.error(
        'No interview row yet. Generate questions first to seed an interview.'
      )
      return
    }
    setIsExtracting(true)
    setExtractError(null)
    try {
      const res = await fetch(
        `/api/clients/${workspaceId}/interview/extract-from-transcript`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            transcript,
            interview_id: interview.id,
          }),
        }
      )
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        const msg = body?.error ?? `Extraction failed (${res.status})`
        throw new Error(msg)
      }
      const body = (await res.json()) as {
        extracted_answers: Partial<Record<SectionKey, string>>
        additional_notes: string | null
        transcript_token_estimate: number
      }

      // Detect any sections that already have content — those need merge
      // confirmation. The rest will populate unconditionally.
      const conflicts = SECTION_KEYS.filter(k => {
        return (
          body.extracted_answers[k] !== undefined &&
          (answers[k] ?? '').trim().length > 0
        )
      })

      if (conflicts.length === 0) {
        applyExtraction(body.extracted_answers, body.additional_notes, [])
        toast.success('Extraction applied')
      } else {
        // Park the extraction and open the merge dialog.
        setPendingExtraction({
          extracted: body.extracted_answers,
          notes: body.additional_notes,
        })
        setMergeOpen(true)
      }
    } catch (err) {
      const msg = (err as Error).message || 'Extraction failed'
      setExtractError(msg)
      toast.error(msg)
    } finally {
      setIsExtracting(false)
    }
  }

  function handleMergeConfirm(overwriteKeys: string[]) {
    if (pendingExtraction) {
      applyExtraction(
        pendingExtraction.extracted,
        pendingExtraction.notes,
        overwriteKeys
      )
      toast.success(
        overwriteKeys.length > 0
          ? `Merged: overwrote ${overwriteKeys.length} field${
              overwriteKeys.length === 1 ? '' : 's'
            }`
          : 'Merged: empty fields populated, existing content kept'
      )
    }
    setMergeOpen(false)
    setPendingExtraction(null)
  }

  // R13 / AE4 — Re-extract uses the stored transcript without re-pasting.
  const hasStoredTranscript = !!interview?.transcript
  async function handleReExtract() {
    if (!interview?.transcript) {
      toast.error('No stored transcript to re-extract from')
      return
    }
    // Pre-load textarea with stored value so estimate updates, then run.
    setTranscript(interview.transcript)
    await callExtract()
  }

  async function handleSaveAnswers() {
    setIsSavingAnswers(true)
    try {
      // Compute the local flag overrides: any extracted field that the AM
      // has since mutated should flip to false. The server runs the same
      // diff against the prior row — sending what we know is harmless.
      const flagOverrides: Record<string, boolean> = {}
      for (const k of SECTION_KEYS) {
        const wasExtracted = flags[k] === true
        const stillMatchesSnapshot =
          extractedSnapshot[k] !== undefined &&
          extractedSnapshot[k] === answers[k]
        if (wasExtracted) {
          flagOverrides[k] = stillMatchesSnapshot
        }
      }
      const res = await fetch(`/api/clients/${workspaceId}/interview`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          captured_answers: answers,
          additional_notes: notes,
          field_origin_flags: flagOverrides,
        }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body?.error ?? `Save failed (${res.status})`)
      }
      toast.success('Answers saved')
      onInterviewUpdated()
    } catch (err) {
      toast.error((err as Error).message || 'Save failed')
    } finally {
      setIsSavingAnswers(false)
    }
  }

  async function handleGenerateQaLens() {
    setIsGeneratingQa(true)
    setQaError(null)
    try {
      // Persist current answers first so the server reads the latest values.
      await handleSaveAnswers()
      const res = await fetch(
        `/api/clients/${workspaceId}/interview/generate-qa-lens`,
        { method: 'POST' }
      )
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        const msg = body?.error ?? `Q&A Lens generation failed (${res.status})`
        throw new Error(msg)
      }
      const body = (await res.json()) as { version_number: number }
      toast.success(`Q&A Lens v${body.version_number} generated`)
      onQaLensGenerated()
    } catch (err) {
      const msg = (err as Error).message || 'Q&A Lens generation failed'
      setQaError(msg)
      toast.error(msg)
    } finally {
      setIsGeneratingQa(false)
    }
  }

  // ────────────────────────────────────────────────────────────
  // Render
  // ────────────────────────────────────────────────────────────
  return (
    <div className="p-6 space-y-8">
      {/* ─── Sub 1: Question generation ─── */}
      <section className="space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-base font-display font-semibold text-foreground">
              Interview questions
            </h3>
            <p className="text-xs text-muted-foreground font-sans mt-1">
              Generate a 6-section question set from the Sample Lens, then
              tailor it for the AM's live interview.
            </p>
          </div>
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0}>
                  <Button
                    onClick={handleGenerateQuestions}
                    disabled={!canGenerateQuestions}
                    size="sm"
                    className="gap-2"
                  >
                    {isGeneratingQuestions ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Generating…
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4" />
                        {questionSet
                          ? 'Re-generate questions'
                          : 'Generate questions'}
                      </>
                    )}
                  </Button>
                </span>
              </TooltipTrigger>
              {!sampleLens && (
                <TooltipContent>Need a Sample Lens first</TooltipContent>
              )}
            </Tooltip>
          </TooltipProvider>
        </div>

        {questionsError && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 flex items-start gap-3 text-sm">
            <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-semibold text-destructive">
                Question generation failed
              </p>
              <p className="text-destructive/80 mt-0.5">{questionsError}</p>
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={handleGenerateQuestions}
              >
                Retry
              </Button>
            </div>
          </div>
        )}

        {questionSet && questionSet.sections.length > 0 && (
          <div className="space-y-4 rounded-xl border border-border bg-card p-4">
            {questionSet.sections.map((section, sIdx) => (
              <div key={`${section.section}-${sIdx}`} className="space-y-2">
                <h4 className="text-sm font-display font-semibold text-foreground">
                  {section.section}
                </h4>
                <div className="space-y-1.5">
                  {section.questions.map((q, qIdx) => (
                    <div
                      key={qIdx}
                      className="flex items-start gap-2 group"
                    >
                      <textarea
                        value={q}
                        onChange={e => updateQuestion(sIdx, qIdx, e.target.value)}
                        rows={1}
                        className="flex-1 px-3 py-1.5 text-sm bg-background border border-input rounded-md focus:outline-none focus:ring-1 focus:ring-ring font-sans resize-none leading-relaxed [field-sizing:content] min-h-[2.25rem]"
                      />
                      <button
                        type="button"
                        onClick={() => removeQuestion(sIdx, qIdx)}
                        aria-label={`Remove question ${qIdx + 1}`}
                        className="mt-2 text-muted-foreground hover:text-destructive transition-colors opacity-0 group-hover:opacity-100"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => addQuestion(sIdx)}
                    className="text-xs text-primary hover:underline inline-flex items-center gap-1 font-sans"
                  >
                    <Plus className="w-3 h-3" /> Add question
                  </button>
                </div>
              </div>
            ))}
            <div className="border-t border-border pt-3 flex justify-end">
              <Button
                onClick={handleSaveQuestions}
                disabled={isSavingQuestions}
                size="sm"
                variant="outline"
                className="gap-2"
              >
                {isSavingQuestions ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                Save question set
              </Button>
            </div>
          </div>
        )}
      </section>

      {/* ─── Sub 2: Transcript / Manual tabs ─── */}
      <section className="space-y-4">
        <div>
          <h3 className="text-base font-display font-semibold text-foreground">
            Capture answers
          </h3>
          <p className="text-xs text-muted-foreground font-sans mt-1">
            Paste a transcript to let AI fill the fields, or type answers
            manually. Both paths feed the same capture form below.
          </p>
        </div>

        <Tabs defaultValue="transcript" className="w-full">
          <TabsList>
            <TabsTrigger value="transcript">Transcript</TabsTrigger>
            <TabsTrigger value="manual">Manual</TabsTrigger>
          </TabsList>
          <TabsContent value="transcript" className="space-y-3 pt-4">
            <Textarea
              value={transcript}
              onChange={e => setTranscript(e.target.value)}
              placeholder="Paste the interview transcript here…"
              rows={10}
              disabled={isExtracting}
            />
            <div className="flex items-center justify-between text-xs font-sans">
              <span
                className={
                  transcriptTooLarge
                    ? 'text-destructive'
                    : 'text-muted-foreground'
                }
              >
                ~{tokenEstimate.toLocaleString()} tokens (limit:{' '}
                {TRANSCRIPT_TOKEN_LIMIT.toLocaleString()})
              </span>
              {hasStoredTranscript && (
                <button
                  type="button"
                  onClick={handleReExtract}
                  disabled={isExtracting}
                  className="text-primary hover:underline inline-flex items-center gap-1 disabled:opacity-50"
                >
                  <RefreshCw className="w-3 h-3" /> Re-extract from stored
                  transcript
                </button>
              )}
            </div>
            {transcriptTooLarge && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3 flex items-start gap-2 text-xs">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <p className="text-amber-700">
                  Transcript too large. Trim or split before extracting.
                </p>
              </div>
            )}
            {extractError && (
              <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 flex items-start gap-2 text-sm">
                <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
                <div className="flex-1">
                  <p className="font-semibold text-destructive">
                    Extraction failed
                  </p>
                  <p className="text-destructive/80 mt-0.5">{extractError}</p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="mt-2"
                    onClick={callExtract}
                    disabled={isExtracting || transcriptTooLarge}
                  >
                    Retry
                  </Button>
                </div>
              </div>
            )}
            <Button
              onClick={callExtract}
              disabled={
                isExtracting ||
                transcriptTooLarge ||
                transcript.trim().length === 0
              }
              className="gap-2"
            >
              {isExtracting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Extracting…
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" /> Extract from transcript
                </>
              )}
            </Button>
          </TabsContent>
          <TabsContent value="manual" className="pt-4">
            <p className="text-xs text-muted-foreground font-sans italic">
              Skip the transcript — type answers directly into the form below.
            </p>
          </TabsContent>
        </Tabs>
      </section>

      {/* ─── Sub 3: Capture form ─── */}
      <section className="space-y-4">
        <h3 className="text-base font-display font-semibold text-foreground">
          Answers
        </h3>
        <div className="space-y-4">
          {SECTION_KEYS.map(key => (
            <div key={key} className="space-y-1.5">
              <div className="flex items-center gap-2">
                <label
                  htmlFor={`answer-${key}`}
                  className="text-sm font-semibold text-foreground font-sans"
                >
                  {SECTION_LABELS[key]}
                </label>
                {showBadge(key) && <ExtractedFromTranscriptBadge />}
              </div>
              <Textarea
                id={`answer-${key}`}
                value={answers[key]}
                onChange={e => updateAnswer(key, e.target.value)}
                rows={3}
                placeholder={`Notes on ${SECTION_LABELS[key].toLowerCase()}…`}
              />
            </div>
          ))}
          <div className="space-y-1.5">
            <label
              htmlFor="additional-notes"
              className="text-sm font-semibold text-foreground font-sans"
            >
              Additional notes
            </label>
            <Textarea
              id="additional-notes"
              value={notes}
              onChange={e => setNotes(e.target.value)}
              rows={3}
              placeholder="Anything else worth capturing…"
            />
          </div>
        </div>

        {qaError && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 flex items-start gap-3 text-sm">
            <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
            <div className="flex-1">
              <p className="font-semibold text-destructive">
                Q&A Lens generation failed
              </p>
              <p className="text-destructive/80 mt-0.5">{qaError}</p>
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={handleGenerateQaLens}
                disabled={isGeneratingQa || !allAnswersFilled}
              >
                Retry
              </Button>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between border-t border-border pt-4 gap-3">
          <Button
            variant="outline"
            onClick={handleSaveAnswers}
            disabled={isSavingAnswers}
            className="gap-2"
          >
            {isSavingAnswers ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Save className="w-4 h-4" />
            )}
            Save answers
          </Button>
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0}>
                  <Button
                    onClick={handleGenerateQaLens}
                    disabled={isGeneratingQa || !allAnswersFilled}
                    className="gap-2"
                  >
                    {isGeneratingQa ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Generating Q&A Lens…
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4" />
                        Generate House Lens by Q&A
                      </>
                    )}
                  </Button>
                </span>
              </TooltipTrigger>
              {!allAnswersFilled && (
                <TooltipContent>
                  All six sections need content first
                </TooltipContent>
              )}
            </Tooltip>
          </TooltipProvider>
        </div>
      </section>

      <InterviewExtractOverwriteDialog
        open={mergeOpen}
        onClose={() => {
          setMergeOpen(false)
          setPendingExtraction(null)
        }}
        fieldsWithContent={
          pendingExtraction
            ? SECTION_KEYS.filter(
                k =>
                  pendingExtraction.extracted[k] !== undefined &&
                  (answers[k] ?? '').trim().length > 0
              ).map(k => ({
                key: k,
                label: SECTION_LABELS[k],
                currentWords: wordCount(answers[k] ?? ''),
                extractedWords: wordCount(
                  pendingExtraction.extracted[k] ?? ''
                ),
              }))
            : []
        }
        onConfirm={handleMergeConfirm}
      />
    </div>
  )
}

