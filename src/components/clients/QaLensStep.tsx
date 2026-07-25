'use client'

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import {
  Loader2,
  Sparkles,
  Download,
  AlertCircle,
  ArrowRight,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { GuideRenderer } from '@/components/handbook/GuideRenderer'
import { LensVersionHistoryList } from './LensVersionHistoryList'
import type { LensVersionLite } from '@/lib/clients/lens-types'

/**
 * Pipeline step 3 — Q&A Lens preview + re-generate (U10).
 *
 * The first generation of the Q&A Lens happens inside `InterviewStep` (via
 * "Generate House Lens by Q&A"). This step is purely a preview surface for
 * the resulting lens, with a re-gen affordance for the AM to ask for a fresh
 * synthesis from the same captured answers, plus the CTA that advances the
 * stepper to the Master step.
 */

export interface QaLensStepProps {
  workspaceId: string
  workspaceName: string
  qaLens: LensVersionLite | null
  onQaLensUpdated: () => void
  onProceedToMaster: () => void
}

export function QaLensStep({
  workspaceId,
  workspaceName,
  qaLens,
  onQaLensUpdated,
  onProceedToMaster,
}: QaLensStepProps) {
  const [isGenerating, setIsGenerating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Hold the last successfully rendered lens so re-gen failure doesn't blank
  // the preview (R24 atomic-replace contract).
  const [displayed, setDisplayed] = useState<LensVersionLite | null>(qaLens)

  // Sync prop → local state when the server-fetched lens points at a newer
  // versionId. Without this, `useState(qaLens)` captures only the mount-time
  // value, so a Q&A Lens generated from the previous step (Interview →
  // "Generate House Lens by Q&A" → router.refresh()) is invisible here even
  // though `LensVersionHistoryList` shows the new row.
  useEffect(() => {
    if (qaLens && qaLens.versionId !== displayed?.versionId) {
      setDisplayed(qaLens)
    }
  }, [qaLens, displayed?.versionId])

  async function handleRegenerate() {
    setIsGenerating(true)
    setError(null)
    try {
      const res = await fetch(
        `/api/clients/${workspaceId}/interview/generate-qa-lens`,
        { method: 'POST' }
      )
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        const msg = body?.error ?? `Q&A Lens generation failed (${res.status})`
        throw new Error(msg)
      }
      const body = (await res.json()) as {
        lens_id: string
        version_id: string
        version_number: number
        json_payload: Record<string, unknown>
      }
      setDisplayed({
        lensId: body.lens_id,
        versionId: body.version_id,
        versionNumber: body.version_number,
        jsonPayload: body.json_payload,
      })
      toast.success(
        `Q&A Lens v${body.version_number} generated for ${workspaceName}`
      )
      onQaLensUpdated()
    } catch (err) {
      const msg = (err as Error).message || 'Q&A Lens generation failed'
      setError(msg)
      toast.error(msg)
    } finally {
      setIsGenerating(false)
    }
  }

  const md = (displayed?.jsonPayload?.qa_lens_md as string | undefined) ?? ''

  if (!displayed) {
    return (
      <div className="p-6 space-y-4">
        <h3 className="text-base font-display font-semibold text-foreground">
          Q&A Lens
        </h3>
        <p className="text-sm text-muted-foreground font-sans">
          No Q&A Lens yet. Finish the interview answers in the previous step,
          then click <strong>Generate House Lens by Q&A</strong>.
        </p>
        <LensVersionHistoryList workspaceId={workspaceId} lensType="qa" />
      </div>
    )
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-base font-display font-semibold text-foreground">
            Q&A Lens — v{displayed.versionNumber}
          </h3>
          <p className="text-xs text-muted-foreground font-sans mt-1">
            Synthesised from the captured interview answers.
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <a
            href={`/dashboard/clients/${workspaceId}/qa-lens/print?version=${displayed.versionNumber}&print=1`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline font-sans"
          >
            <Download className="w-4 h-4" /> Download as PDF
          </a>
          <Button
            variant="outline"
            size="sm"
            onClick={handleRegenerate}
            disabled={isGenerating}
          >
            {isGenerating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" /> Re-generating…
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" /> Re-generate
              </>
            )}
          </Button>
        </div>
      </div>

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
              onClick={handleRegenerate}
              disabled={isGenerating}
            >
              Retry
            </Button>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-border bg-card p-6">
        {md ? (
          <GuideRenderer markdown={md} />
        ) : (
          <p className="text-sm italic text-muted-foreground">
            This Q&A Lens version is missing its markdown body.
          </p>
        )}
      </div>

      <div className="flex items-center justify-end border-t border-border pt-4">
        <Button onClick={onProceedToMaster} className="gap-2">
          Generate Master Lens
          <ArrowRight className="w-4 h-4" />
        </Button>
      </div>

      <LensVersionHistoryList workspaceId={workspaceId} lensType="qa" />
    </div>
  )
}
