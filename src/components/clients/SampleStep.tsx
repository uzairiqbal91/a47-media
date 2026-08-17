'use client'

import { useState, useMemo, useCallback } from 'react'
import { toast } from 'sonner'
import { useDebouncedSave } from '@/lib/clients/use-debounced-save'
import {
  Loader2,
  Plus,
  Trash2,
  Sparkles,
  Download,
  AlertCircle,
  ArrowRight,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { SampleLensCards } from './SampleLensCards'
import { LensVersionHistoryList } from './LensVersionHistoryList'
import type { LensVersionLite } from '@/lib/clients/lens-types'

/**
 * Pipeline step 1 — Sample Lens generation (U10).
 *
 * Pattern:
 *   - 3 starting textareas (max 10). Add / remove respect [3, 10] bounds.
 *   - Generate button stays disabled until ≥3 entries have ≥100 chars.
 *   - The R24 uniform UX contract: spinner + status text while in flight,
 *     red inline error + Retry on failure, atomic preview replacement on
 *     success. Existing preview stays visible during re-generation.
 */

const MIN_SAMPLES = 3
const MAX_SAMPLES = 10
const MIN_SAMPLE_CHARS = 100

export interface SampleStepProps {
  workspaceId: string
  workspaceName: string
  currentLens: LensVersionLite | null
  initialSampleInputs: string[]
  onLensUpdated: () => void
  /**
   * Called when the AM clicks "Continue to Interview" after the Sample Lens is
   * generated and not mid-edit. Parent (PipelineStepper, U5) handles advancing
   * the accordion to Step 2.
   */
  onContinueToInterview?: () => void
}

export function SampleStep({
  workspaceId,
  workspaceName,
  currentLens,
  initialSampleInputs,
  onLensUpdated,
  onContinueToInterview,
}: SampleStepProps) {
  // Seed from the persisted draft (DB column client_workspaces.sample_inputs).
  // Pad up to MIN_SAMPLES so the AM always sees at least 3 textareas.
  const [samples, setSamples] = useState<string[]>(() => {
    const seed = [...initialSampleInputs]
    while (seed.length < MIN_SAMPLES) seed.push('')
    return seed.slice(0, MAX_SAMPLES)
  })

  // Auto-save drafts (debounced 1s) to client_workspaces.sample_inputs so a
  // page reload doesn't blank the AM's pasted content. The trigger
  // increment_client_workspace_version skips bumping `version` on this column,
  // so this won't 409 the editorial-metadata save path.
  const saveSampleInputs = useCallback(
    async (next: string[]) => {
      try {
        await fetch(`/api/clients/${workspaceId}/sample-inputs`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sample_inputs: next }),
        })
      } catch {
        // Best-effort autosave — never block the AM mid-type with a toast.
        // A failure means the next save attempt retries.
      }
    },
    [workspaceId]
  )
  useDebouncedSave(samples, saveSampleInputs)
  const [isGenerating, setIsGenerating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Snapshot of `currentLens` we render. We update this only on success so
  // re-gen failures don't blank the preview — atomic-replace contract.
  const [displayedLens, setDisplayedLens] = useState<LensVersionLite | null>(
    currentLens
  )

  // Tracks whether a section card is currently in edit mode. Used to gate the
  // Continue button so the AM can't skip to Step 2 while a save is pending.
  const [isEditingSection, setIsEditingSection] = useState(false)

  const validCount = useMemo(
    () => samples.filter(s => s.trim().length >= MIN_SAMPLE_CHARS).length,
    [samples]
  )
  const canGenerate = validCount >= MIN_SAMPLES && !isGenerating

  function updateSample(idx: number, value: string) {
    setSamples(prev => prev.map((s, i) => (i === idx ? value : s)))
  }

  function addSample() {
    if (samples.length >= MAX_SAMPLES) return
    setSamples(prev => [...prev, ''])
  }

  function removeSample(idx: number) {
    if (samples.length <= MIN_SAMPLES) return
    setSamples(prev => prev.filter((_, i) => i !== idx))
  }

  async function handleGenerate() {
    setIsGenerating(true)
    setError(null)
    try {
      // Only send entries that pass the min-chars gate — the server gates too,
      // but trimming here matches what the AM sees on screen.
      const payload = samples
        .map(s => s.trim())
        .filter(s => s.length >= MIN_SAMPLE_CHARS)

      const res = await fetch(
        `/api/clients/${workspaceId}/sample-lens/generate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ samples: payload }),
        }
      )

      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        const msg =
          body?.error ?? `Sample Lens generation failed (${res.status})`
        throw new Error(msg)
      }

      const body = (await res.json()) as {
        lens_id: string
        version_id: string
        version_number: number
        json_payload: Record<string, unknown>
      }

      // Atomic-replace: only update the visible preview now that we have new
      // payload in hand.
      setDisplayedLens({
        lensId: body.lens_id,
        versionId: body.version_id,
        versionNumber: body.version_number,
        jsonPayload: body.json_payload,
      })
      toast.success(
        `Sample Lens v${body.version_number} generated for ${workspaceName}`
      )
      onLensUpdated()
    } catch (err) {
      const msg = (err as Error).message || 'Sample Lens generation failed'
      setError(msg)
      toast.error(msg)
    } finally {
      setIsGenerating(false)
    }
  }

  const lensMarkdown =
    (displayedLens?.jsonPayload?.sample_lens_md as string | undefined) ?? ''
  const isRegen = !!displayedLens

  return (
    <div className="p-6 space-y-6">
      <div>
        <h3 className="text-base font-display font-semibold text-foreground">
          Writing samples
        </h3>
        <p className="text-xs text-muted-foreground font-sans mt-1">
          Paste 3–10 representative pieces of writing. Each sample must be at
          least {MIN_SAMPLE_CHARS} characters so the model can hear the voice.
        </p>
      </div>

      <div className="space-y-3">
        {samples.map((value, idx) => {
          const len = value.trim().length
          const isValid = len >= MIN_SAMPLE_CHARS
          const isEmpty = len === 0
          return (
            <div key={idx} className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-foreground font-sans">
                  Sample {idx + 1}
                </label>
                <div className="flex items-center gap-2 text-xs font-sans">
                  {!isEmpty && !isValid && (
                    <span className="inline-flex items-center gap-1 text-amber-600">
                      <AlertCircle className="w-3 h-3" /> Need {
                        MIN_SAMPLE_CHARS
                      }
                      + chars
                    </span>
                  )}
                  <span
                    className={
                      isValid
                        ? 'text-emerald-600'
                        : isEmpty
                          ? 'text-muted-foreground'
                          : 'text-amber-600'
                    }
                  >
                    {len}/{MIN_SAMPLE_CHARS}
                  </span>
                  {samples.length > MIN_SAMPLES && (
                    <button
                      type="button"
                      onClick={() => removeSample(idx)}
                      className="text-muted-foreground hover:text-destructive transition-colors p-1"
                      aria-label={`Remove sample ${idx + 1}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <Textarea
                value={value}
                onChange={e => updateSample(idx, e.target.value)}
                placeholder={`Paste sample ${idx + 1} here…`}
                minRows={4}
                maxRows={20}
                expandLabel={`Edit sample ${idx + 1}`}
                disabled={isGenerating}
              />
            </div>
          )
        })}

        {samples.length < MAX_SAMPLES && (
          <button
            type="button"
            onClick={addSample}
            disabled={isGenerating}
            className="text-xs text-primary hover:underline inline-flex items-center gap-1 font-sans disabled:opacity-50"
          >
            <Plus className="w-3 h-3" /> Add another sample
          </button>
        )}
      </div>

      {/* Inline error banner with retry */}
      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 flex items-start gap-3">
          <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
          <div className="flex-1 text-sm">
            <p className="font-semibold text-destructive">
              Generation failed
            </p>
            <p className="text-destructive/80 mt-0.5">{error}</p>
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={handleGenerate}
              disabled={!canGenerate}
            >
              Retry
            </Button>
          </div>
        </div>
      )}

      {/* Primary action — disabled-tooltip explains why */}
      <div className="flex items-center gap-3">
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              {/* Wrapper span so the tooltip works while disabled */}
              <span tabIndex={0}>
                <Button
                  onClick={handleGenerate}
                  disabled={!canGenerate}
                  className="gap-2"
                >
                  {isGenerating ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      {isRegen
                        ? 'Re-generating…'
                        : 'Generating Sample Lens…'}
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" />
                      {isRegen
                        ? 'Re-generate Sample Lens'
                        : 'Generate Sample Lens'}
                    </>
                  )}
                </Button>
              </span>
            </TooltipTrigger>
            {!canGenerate && !isGenerating && (
              <TooltipContent>
                Need {MIN_SAMPLES} samples with at least {MIN_SAMPLE_CHARS}{' '}
                characters each
              </TooltipContent>
            )}
          </Tooltip>
        </TooltipProvider>
        {displayedLens && (
          <a
            href={`/dashboard/clients/${workspaceId}/sample-lens/print?version=${displayedLens.versionNumber}&print=1`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline font-sans"
          >
            <Download className="w-4 h-4" /> Download as PDF
          </a>
        )}
      </div>

      {/* Preview — stays visible during regen, replaces atomically on success.
          Each section card is independently editable via SampleLensCards. */}
      {displayedLens && lensMarkdown && (
        <div className="rounded-xl border border-border bg-card p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-display font-semibold text-foreground">
              Sample Lens — v{displayedLens.versionNumber}
            </h4>
            {isGenerating && (
              <span className="text-xs text-muted-foreground inline-flex items-center gap-1">
                <Loader2 className="w-3 h-3 animate-spin" />
                Regenerating…
              </span>
            )}
          </div>

          <SampleLensCards
            workspaceId={workspaceId}
            lensId={displayedLens.lensId}
            initialMd={lensMarkdown}
            onEditingChange={setIsEditingSection}
            onSaved={({ versionNumber, sampleLensMd }) => {
              setDisplayedLens(prev =>
                prev
                  ? {
                      ...prev,
                      versionNumber,
                      jsonPayload: {
                        ...(prev.jsonPayload ?? {}),
                        sample_lens_md: sampleLensMd,
                      },
                    }
                  : prev
              )
              onLensUpdated()
            }}
          />

          {/* Continue to Interview — only enabled when no section is mid-edit.
              Per R5/AE2, clicking advances PipelineStepper to Step 2. */}
          <div className="flex items-center justify-end pt-2 border-t border-border">
            <TooltipProvider>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span tabIndex={0}>
                    <Button
                      onClick={onContinueToInterview}
                      disabled={isEditingSection || !onContinueToInterview}
                      className="gap-1.5"
                    >
                      Continue to Interview
                      <ArrowRight className="w-4 h-4" />
                    </Button>
                  </span>
                </TooltipTrigger>
                {isEditingSection && (
                  <TooltipContent>
                    Save or cancel your section edit first
                  </TooltipContent>
                )}
              </Tooltip>
            </TooltipProvider>
          </div>
        </div>
      )}

      <LensVersionHistoryList workspaceId={workspaceId} lensType="sample" />
    </div>
  )
}
