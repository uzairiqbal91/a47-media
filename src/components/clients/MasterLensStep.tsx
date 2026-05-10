'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import {
  Loader2,
  Sparkles,
  Download,
  AlertCircle,
  CheckCircle,
  ShieldCheck,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { MasterLensEditor } from './MasterLensEditor'
import { DefinitiveConfirmDialog } from './DefinitiveConfirmDialog'
import { LensVersionHistoryList } from './LensVersionHistoryList'
import type { LensVersionLite } from './ClientDetailLayout'

/**
 * Pipeline step 4 — Master Lens (U11).
 *
 * Two modes:
 *   - No master lens yet → "Generate Master Lens" button (gated on Q&A Lens
 *     existing). POSTs U7's generate route. Empty preview, no editor.
 *   - Master lens present → status badge (Definitive vs Draft), re-generate
 *     affordance (supersedes any non-Definitive draft per U7), editor with
 *     side-by-side preview, PDF download link, and the Definitive submit
 *     workflow when the current version is not already Definitive.
 *
 * The R24 atomic-replace contract applies — we hold the last successfully
 * rendered lens in local state so a re-gen failure does not blank the editor.
 */
export interface MasterLensStepProps {
  workspaceId: string
  workspaceName: string
  amName: string | null
  qaLens: LensVersionLite | null
  masterLens: LensVersionLite | null
  onMasterUpdated: () => void
}

/**
 * Extract the `is_definitive` flag from the master json_payload. Defensive:
 * the generator persists `is_definitive: false`, the saver inherits it from
 * the prior version. After a Definitive promotion the underlying row column
 * is true but the JSON payload won't reflect that until the next save; the
 * parent re-fetch after `onMasterUpdated` is what surfaces the new state.
 */
function readIsDefinitive(payload: Record<string, unknown>): boolean {
  const v = payload.is_definitive
  return typeof v === 'boolean' ? v : false
}

function readExtractedAt(payload: Record<string, unknown>): string | null {
  const v = payload.extracted_at
  return typeof v === 'string' ? v : null
}

function formatDate(iso: string | null): string {
  if (!iso) return ''
  try {
    const d = new Date(iso)
    if (Number.isNaN(d.getTime())) return ''
    return d.toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })
  } catch {
    return ''
  }
}

export function MasterLensStep({
  workspaceId,
  workspaceName,
  amName,
  qaLens,
  masterLens,
  onMasterUpdated,
}: MasterLensStepProps) {
  const [isGenerating, setIsGenerating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Hold the last successfully rendered master so re-gen / save failures
  // never blank the editor (R24 atomic-replace contract).
  const [displayed, setDisplayed] = useState<LensVersionLite | null>(masterLens)
  const [definitiveChecked, setDefinitiveChecked] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)

  const canGenerate = qaLens !== null && !isGenerating

  async function handleGenerate(isRegen: boolean) {
    if (isRegen && typeof window !== 'undefined') {
      const ok = window.confirm(
        'Re-generating will replace the current draft. Continue?'
      )
      if (!ok) return
    }
    setIsGenerating(true)
    setError(null)
    try {
      const res = await fetch(
        `/api/clients/${workspaceId}/master-lens/generate`,
        { method: 'POST' }
      )
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        const msg =
          body?.error ?? `Master Lens generation failed (${res.status})`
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
      setDefinitiveChecked(false)
      toast.success(
        `Master Lens v${body.version_number} generated for ${workspaceName}`
      )
      onMasterUpdated()
    } catch (err) {
      const msg = (err as Error).message || 'Master Lens generation failed'
      setError(msg)
      toast.error(msg)
    } finally {
      setIsGenerating(false)
    }
  }

  // No current master — generation entry point.
  if (!displayed) {
    return (
      <div className="p-6 space-y-6">
        <div>
          <h3 className="text-base font-display font-semibold text-foreground">
            Generate the Master Lens
          </h3>
          <p className="text-xs text-muted-foreground font-sans mt-1">
            Synthesizes the Sample Lens + Q&A Lens into the Definitive voice
            anchor for autonomous publishing.
          </p>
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
                onClick={() => handleGenerate(false)}
                disabled={!canGenerate}
              >
                Retry
              </Button>
            </div>
          </div>
        )}

        <div className="flex items-center gap-3">
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0}>
                  <Button
                    onClick={() => handleGenerate(false)}
                    disabled={!canGenerate}
                    className="gap-2"
                  >
                    {isGenerating ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Generating Master Lens…
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4" />
                        Generate Master Lens
                      </>
                    )}
                  </Button>
                </span>
              </TooltipTrigger>
              {qaLens === null && (
                <TooltipContent>Need a Q&amp;A Lens first</TooltipContent>
              )}
            </Tooltip>
          </TooltipProvider>
        </div>

        <LensVersionHistoryList workspaceId={workspaceId} lensType="master" />
      </div>
    )
  }

  // Master exists — render badge + editor + Definitive controls.
  const isDefinitive = readIsDefinitive(displayed.jsonPayload)
  const extractedAt = readExtractedAt(displayed.jsonPayload)
  const md =
    (displayed.jsonPayload.master_lens_md as string | undefined) ?? ''

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-2">
          <div className="flex items-center gap-3 flex-wrap">
            {isDefinitive ? (
              <Badge className="bg-emerald-100 text-emerald-700 border-emerald-200 font-semibold gap-1">
                <CheckCircle className="w-3 h-3" />
                Definitive
              </Badge>
            ) : (
              <Badge className="bg-amber-100 text-amber-700 border-amber-200 font-semibold gap-1">
                <Sparkles className="w-3 h-3" />
                Draft
              </Badge>
            )}
            <h3 className="text-base font-display font-semibold text-foreground">
              Master Lens — v{displayed.versionNumber}
            </h3>
          </div>
          {isDefinitive && (
            <p className="text-xs text-muted-foreground font-sans">
              Approver: <strong className="text-foreground">{amName ?? '—'}</strong>
              {extractedAt && (
                <>
                  {' '}· <span>{formatDate(extractedAt)}</span>
                </>
              )}
            </p>
          )}
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={() => handleGenerate(true)}
          disabled={isGenerating}
          className="gap-2 shrink-0"
        >
          {isGenerating ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" /> Re-generating…
            </>
          ) : (
            <>
              <Sparkles className="w-4 h-4" /> Re-generate Master Lens
            </>
          )}
        </Button>
      </div>

      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 flex items-start gap-3">
          <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
          <div className="flex-1 text-sm">
            <p className="font-semibold text-destructive">
              Re-generation failed
            </p>
            <p className="text-destructive/80 mt-0.5">{error}</p>
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={() => handleGenerate(true)}
              disabled={isGenerating}
            >
              Retry
            </Button>
          </div>
        </div>
      )}

      <MasterLensEditor
        workspaceId={workspaceId}
        lensId={displayed.lensId}
        initialMd={md}
        initialVersion={displayed.versionNumber}
        onSaved={next => {
          setDisplayed(prev =>
            prev
              ? {
                  ...prev,
                  versionNumber: next.versionNumber,
                  jsonPayload: {
                    ...prev.jsonPayload,
                    master_lens_md: next.masterLensMd,
                  },
                }
              : prev
          )
          onMasterUpdated()
        }}
      />

      <div className="flex items-center justify-between gap-4 border-t border-border pt-4 flex-wrap">
        <a
          href={`/dashboard/clients/${workspaceId}/master-lens/print?version=${displayed.versionNumber}&print=1`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline font-sans"
        >
          <Download className="w-4 h-4" /> Download as PDF
        </a>

        {!isDefinitive && (
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-sm font-sans text-foreground cursor-pointer">
              <input
                type="checkbox"
                checked={definitiveChecked}
                onChange={e => setDefinitiveChecked(e.target.checked)}
                className="h-4 w-4 rounded border-input text-primary focus:ring-2 focus:ring-ring"
              />
              Mark this Master Lens as Definitive
            </label>
            <Button
              onClick={() => setConfirmOpen(true)}
              disabled={!definitiveChecked}
              className="gap-2"
            >
              <ShieldCheck className="w-4 h-4" />
              Submit
            </Button>
          </div>
        )}
      </div>

      <DefinitiveConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        workspaceId={workspaceId}
        lensId={displayed.lensId}
        versionId={displayed.versionId}
        workspaceName={workspaceName}
        amName={amName}
        onConfirmed={() => {
          setDefinitiveChecked(false)
          onMasterUpdated()
        }}
      />

      <LensVersionHistoryList workspaceId={workspaceId} lensType="master" />
    </div>
  )
}
