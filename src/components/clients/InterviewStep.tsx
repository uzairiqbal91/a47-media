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
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { ExtractedFromTranscriptBadge } from './ExtractedFromTranscriptBadge'
import { InterviewExtractOverwriteDialog } from './InterviewExtractOverwriteDialog'
import type { LensVersionLite } from '@/lib/clients/lens-types'
import type { ClientInterview } from '@/types/database'

/**
 * Pipeline step 2 — Interview (U4 refactor, May 2026).
 *
 * Three stacked sub-sections:
 *
 *   1. Question generation — POSTs the generate-questions endpoint with a
 *      Sample-Lens prereq, then renders the resulting 6-section question set
 *      as an editable list (add / remove / inline edit). Saves via PATCH.
 *   2. Transcript paste (transcript-only, May 2026) — Manual capture mode
 *      was removed. Transcript is the only path: paste, Extract, fill the
 *      capture form below.
 *   3. Capture form — HIDDEN until Extract from Transcript has produced
 *      content (or a prior session saved answers). Once visible, each of the
 *      six section textareas auto-grows to its content and carries a
 *      per-section Save Answer button gated by per-section dirty state. The
 *      action button at the bottom is "Generate House Lens" (renamed May
 *      2026 from "Generate House Lens by Q&A"), gated on all six sections
 *      being filled.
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
  /**
   * Fired after answers are saved when the AM clicks "Generate House Lens".
   * The parent (`PipelineStepper`, U5) owns the chained qa-lens → master-lens
   * generation, navigates the user to Step 4, and exposes the in-progress UI.
   * This component just persists the latest answers and hands off.
   */
  onGenerateHouseLens: () => void
  /**
   * Set by the parent while a chained generation is in flight. Used to keep
   * the Generate House Lens button disabled + spinner-visible across the
   * hand-off boundary (otherwise it would briefly look idle between answer
   * save and qa-lens POST kickoff).
   */
  isGeneratingHouseLens?: boolean
}

export function InterviewStep({
  workspaceId,
  workspaceName,
  sampleLens,
  interview,
  onInterviewUpdated,
  onGenerateHouseLens,
  isGeneratingHouseLens,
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
  const initialAnswers: Record<SectionKey, string> = {
    brand_voice: captured.brand_voice ?? '',
    target_audience: captured.target_audience ?? '',
    topics_covered: captured.topics_covered ?? '',
    tone_style: captured.tone_style ?? '',
    editorial_perspective: captured.editorial_perspective ?? '',
    content_goals: captured.content_goals ?? '',
  }
  const [answers, setAnswers] = useState<Record<SectionKey, string>>(
    initialAnswers
  )
  // Last-saved snapshot per section — drives per-section dirty state. Updated
  // when the server PATCH succeeds for that section. Compared against the
  // current textarea value to determine whether the Save Answer button is
  // active (different) or inactive (matching saved value).
  const [savedSnapshots, setSavedSnapshots] = useState<
    Record<SectionKey, string>
  >(initialAnswers)
  const [notes, setNotes] = useState<string>(
    (captured.additional_notes as string | undefined) ?? ''
  )
  const [savedNotesSnapshot, setSavedNotesSnapshot] = useState<string>(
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
  // `'__all__'` sentinel: the Generate House Lens pre-save writes every
  // section in one PATCH; while it's in-flight, per-section Save buttons must
  // be disabled to prevent racing two writers against the same row. The
  // existing per-section logic checks `savingSection !== null` for that
  // guard, so the sentinel naturally piggybacks.
  const [savingSection, setSavingSection] = useState<
    SectionKey | 'notes' | '__all__' | null
  >(null)
  const [isGeneratingQa, setIsGeneratingQa] = useState(false)
  const [qaError, setQaError] = useState<string | null>(null)

  // R12 + AE3 gate: the capture form (six textareas + notes + Generate House
  // Lens) stays hidden until Extract from Transcript has populated answers OR
  // a prior session has saved answers. Question generation alone does NOT
  // reveal the form — questions exist but the capture surfaces only appear
  // once there is actual content to display.
  const hasAnyCapturedContent = SECTION_KEYS.some(
    k => (savedSnapshots[k] ?? '').trim().length > 0
  )
  const hasAnyExtractedFlag = SECTION_KEYS.some(k => flags[k] === true)
  const captureFormVisible = hasAnyCapturedContent || hasAnyExtractedFlag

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

  /**
   * Persist the full captured_answers + notes + field_origin_flags to the
   * server. Used both by per-section Save Answer (where only one section's
   * snapshot updates after a successful save) and by Generate House Lens
   * (which saves everything first as a write-through).
   *
   * `sectionContext` indicates which section's button is responsible for the
   * save — its loading state is wired to `savingSection`, and on success
   * its snapshot is updated. Pass `'all'` to update all snapshots (the
   * Generate House Lens pre-save path).
   */
  async function handleSaveAnswers(
    sectionContext: SectionKey | 'notes' | 'all'
  ) {
    // For 'all' we set the `'__all__'` sentinel so per-section Save buttons
    // share the same `savingSection !== null` disable guard — otherwise a
    // user could click a per-section Save while the Generate House Lens
    // pre-save is in flight and race the PATCH.
    setSavingSection(sectionContext === 'all' ? '__all__' : sectionContext)
    try {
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

      // Update snapshots so dirty indicators clear. Per-section save only
      // updates that section's snapshot; the 'all' context updates them all
      // (used by Generate House Lens to clear everything pre-generation).
      if (sectionContext === 'all') {
        setSavedSnapshots({ ...answers })
        setSavedNotesSnapshot(notes)
        toast.success('Answers saved')
      } else if (sectionContext === 'notes') {
        setSavedNotesSnapshot(notes)
        toast.success('Notes saved')
      } else {
        setSavedSnapshots(prev => ({ ...prev, [sectionContext]: answers[sectionContext] }))
        toast.success(`${SECTION_LABELS[sectionContext]} saved`)
      }
      onInterviewUpdated()
    } catch (err) {
      toast.error((err as Error).message || 'Save failed')
    } finally {
      setSavingSection(null)
    }
  }

  async function handleGenerateHouseLens() {
    setIsGeneratingQa(true)
    setQaError(null)
    try {
      // Persist current answers first so the chained generation reads the
      // latest values. Once saved, hand off to the parent stepper which runs
      // the two backend generations (qa-lens then master-lens) and navigates
      // the user to Step 4. We don't await — the parent surfaces its own
      // in-progress UI inside Step 4 and disables our button via the
      // `isGeneratingHouseLens` prop.
      await handleSaveAnswers('all')
      onGenerateHouseLens()
    } catch (err) {
      const msg = (err as Error).message || 'Could not save answers'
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

      {/* ─── Sub 2: Transcript paste (transcript-only as of May 2026) ─── */}
      <section className="space-y-3">
        <div>
          <h3 className="text-base font-display font-semibold text-foreground">
            Capture answers
          </h3>
          <p className="text-xs text-muted-foreground font-sans mt-1">
            Paste the interview transcript below. Click Extract from
            transcript to let AI fill the six section fields, then review
            and save.
          </p>
        </div>

        <Textarea
          value={transcript}
          onChange={e => setTranscript(e.target.value)}
          placeholder="Paste the interview transcript here…"
          minRows={10}
          maxRows={26}
          expandLabel="Edit transcript"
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
      </section>

      {/* ─── Sub 3: Capture form (gated on captureFormVisible) ─── */}
      {captureFormVisible && (
        <section className="space-y-4">
          <h3 className="text-base font-display font-semibold text-foreground">
            Answers
          </h3>
          <div className="space-y-5">
            {SECTION_KEYS.map(key => {
              const isDirty = (answers[key] ?? '') !== (savedSnapshots[key] ?? '')
              const isSavingThis = savingSection === key
              return (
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
                    className="resize-none [field-sizing:content]"
                  />
                  <div className="flex justify-end">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleSaveAnswers(key)}
                      disabled={!isDirty || isSavingThis || savingSection !== null}
                      className="gap-2"
                      aria-label={`Save ${SECTION_LABELS[key]}`}
                    >
                      {isSavingThis ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Save className="w-3.5 h-3.5" />
                      )}
                      Save answer
                    </Button>
                  </div>
                </div>
              )
            })}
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
                className="resize-none [field-sizing:content]"
              />
              <div className="flex justify-end">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => handleSaveAnswers('notes')}
                  disabled={
                    notes === savedNotesSnapshot ||
                    savingSection === 'notes' ||
                    savingSection !== null
                  }
                  className="gap-2"
                  aria-label="Save notes"
                >
                  {savingSection === 'notes' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  Save notes
                </Button>
              </div>
            </div>
          </div>

          {qaError && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 flex items-start gap-3 text-sm">
              <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
              <div className="flex-1">
                <p className="font-semibold text-destructive">
                  House Lens generation failed
                </p>
                <p className="text-destructive/80 mt-0.5">{qaError}</p>
                <Button
                  variant="outline"
                  size="sm"
                  className="mt-3"
                  onClick={handleGenerateHouseLens}
                  disabled={isGeneratingQa || isGeneratingHouseLens || !allAnswersFilled}
                >
                  Retry
                </Button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-end border-t border-border pt-4 gap-3">
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span tabIndex={0}>
                    <Button
                      onClick={handleGenerateHouseLens}
                      disabled={isGeneratingQa || isGeneratingHouseLens || !allAnswersFilled}
                      className="gap-2"
                    >
                      {(isGeneratingQa || isGeneratingHouseLens) ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Generating House Lens…
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-4 h-4" />
                          Generate House Lens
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
      )}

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

