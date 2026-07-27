'use client'

import { useEffect, useRef, useState } from 'react'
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
import { MasterLensCards } from './MasterLensCards'
import { DefinitiveConfirmDialog } from './DefinitiveConfirmDialog'
import { LensVersionHistoryList } from './LensVersionHistoryList'
import { buildMasterLensFilename } from '@/lib/clients/master-lens-filename'
import type { LensVersionLite } from '@/lib/clients/lens-types'
import type { HouseLensGenerationState } from './PipelineStepper'

/**
 * Pipeline step 3 — Master Lens (U7 streamline).
 *
 * Modes:
 *   - No master lens, chain in flight (from Step 2 Generate House Lens) →
 *     single-label progress banner.
 *   - No master lens, chain failed → error banner with Retry.
 *   - No master lens, qaLens exists, nothing running →
 *     **auto-trigger** master-lens/generate on mount (refresh-recovery).
 *   - No master lens, no qaLens → "Complete Step 2 first" prompt.
 *   - Master lens exists → render `<MasterLensCards>` + Re-generate +
 *     Definitive promotion + version history.
 *
 * The "Generate Master Lens" button is intentionally gone (R19, AE6) — the
 * AM never clicks anything on this step; generation either chains from
 * Step 2 or auto-fires on entry.
 *
 * Atomic-replace contract (R24) is preserved: the last successfully rendered
 * lens stays mounted across re-gen / save failures.
 */
export interface MasterLensStepProps {
  workspaceId: string
  workspaceName: string
  amName: string | null
  qaLens: LensVersionLite | null
  masterLens: LensVersionLite | null
  /**
   * Whether the CURRENT master version is Definitive, as the server sees it —
   * `PipelineStepper` derives this from the `lens_versions.is_definitive` COLUMN
   * (plus its own version-latched optimistic flag for the window before the RSC
   * refetch lands).
   *
   * This has to come in as a prop: `is_definitive` is a column, and the only thing
   * `getCurrentLensVersion` returns is `json_payload` — which as of ENG-173 carries
   * no `is_definitive` key at all. There is no longer any in-payload source a
   * component could fall back to, by design.
   */
  masterLensDefinitiveSet?: boolean
  onMasterUpdated: () => void
  /**
   * Fired once, after a promotion the server confirmed (HTTP 2xx). Lets the
   * stepper record the promotion and advance to the Editorial Guideline step
   * without waiting for the RSC refetch.
   *
   * Carries the version that was promoted, because this component is the only one
   * that reliably knows it: after a chained generation the parent's `masterLens`
   * prop is still null until the refetch lands, while `displayed` here already
   * holds the freshly generated version.
   *
   * Deliberately NOT fired on 409 or any other failure: the dialog returns
   * early on those, so this is the same success-only edge as `onConfirmed`.
   */
  onDefinitivePromoted?: (versionId: string) => void
  /**
   * State of the parent-orchestrated chained generation (qa → master).
   * Drives the single-label progress UI and disables the (now removed)
   * manual Generate button.
   */
  houseLensGenerationState?: HouseLensGenerationState
  /** Error surface for the chained generation. Shown when state === 'failed'. */
  houseLensError?: string | null
  /** Retry handler from the parent — re-runs the chained flow. */
  onRetryHouseLens?: () => void
}

function readExtractedAt(payload: Record<string, unknown>): string | null {
  const v = payload.extracted_at
  return typeof v === 'string' ? v : null
}

function downloadMarkdown(args: {
  workspaceId: string
  workspaceName: string
  versionNumber: number
  markdown: string
}): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return
  const filename = buildMasterLensFilename(
    { id: args.workspaceId, name: args.workspaceName },
    args.versionNumber,
  )
  const blob = new Blob([args.markdown], { type: 'text/markdown' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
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
  masterLensDefinitiveSet = false,
  onMasterUpdated,
  onDefinitivePromoted,
  houseLensGenerationState = 'idle',
  houseLensError = null,
  onRetryHouseLens,
}: MasterLensStepProps) {
  const isChainedGenerating =
    houseLensGenerationState === 'qa_running' ||
    houseLensGenerationState === 'master_running'
  const isChainedFailed = houseLensGenerationState === 'failed'

  const [autoGenerating, setAutoGenerating] = useState(false)
  const [autoError, setAutoError] = useState<string | null>(null)
  const [displayed, setDisplayed] = useState<LensVersionLite | null>(masterLens)
  /**
   * Definitive-ness the inline card save just returned, pinned to the version it
   * describes.
   *
   * This replaces what used to be a `jsonPayload.is_definitive` write (ENG-173).
   * `lens_versions.is_definitive` is a COLUMN; the payload copy was a generate-time
   * duplicate nothing kept in sync, and it diverged in BOTH directions on prod —
   * including 5 rows where an unapproved Draft rendered as Definitive. The save
   * route returns the real column value, so we keep it here in local state instead
   * of smuggling it back into the blob that mirrors the row.
   *
   * Pinned by `versionId` because it must not outlive the version it came from: a
   * re-generate swaps `displayed` to a brand-new draft, and a stale `true` there
   * would badge it Definitive — the label that means the writer agent may publish
   * autonomously.
   */
  const [savedDefinitive, setSavedDefinitive] = useState<{
    versionId: string
    value: boolean
  } | null>(null)
  const [definitiveChecked, setDefinitiveChecked] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  // Retry counter — bumping this re-runs the auto-trigger effect deterministically
  // (replaces a previous `setDisplayed(prev => prev)` no-op which React may bail on).
  const [retryTick, setRetryTick] = useState(0)

  // Auto-trigger guard (R18 refresh-recovery) — ensures master-lens/generate
  // fires at most once across re-renders. The route itself is also idempotent
  // via the advisory-lock pattern in CLAUDE.md.
  const autoTriggeredRef = useRef(false)

  // Stable ref to the latest workspaceName so the in-flight fetch toast reads
  // the freshest value even when the parent re-renders mid-request without
  // forcing a dep-array re-trigger of the auto-generate effect.
  const workspaceNameRef = useRef(workspaceName)
  useEffect(() => {
    workspaceNameRef.current = workspaceName
  }, [workspaceName])

  // Sync prop → state on changes (prevents the useState-prop mount-capture
  // anti-pattern documented in docs/solutions/ui-bugs/...).
  useEffect(() => {
    setDisplayed(masterLens)
    // The refetch that changed this prop carries the server's own column value, so
    // the locally-pinned save result has been superseded — drop it rather than let
    // it keep winning over fresher server truth.
    setSavedDefinitive(null)
  }, [masterLens])

  // Reset the auto-trigger guard when the workspace changes — otherwise a
  // second workspace mounted in the same layout would silently skip
  // auto-generation because the ref still carries the previous workspace's
  // `true`.
  useEffect(() => {
    autoTriggeredRef.current = false
  }, [workspaceId])

  // Refresh-recovery: if we land here with qaLens but no masterLens and no
  // chain currently running, kick off master-lens/generate exactly once.
  useEffect(() => {
    if (autoTriggeredRef.current) return
    if (displayed) return
    if (isChainedGenerating || isChainedFailed) return
    if (!qaLens) return

    autoTriggeredRef.current = true
    setAutoGenerating(true)
    setAutoError(null)

    // Track unmount so the post-fetch setState / toast doesn't fire on an
    // unmounted component during the 300s generation window.
    let isMounted = true

    fetch(`/api/clients/${workspaceId}/master-lens/generate`, {
      method: 'POST',
    })
      .then(async res => {
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as {
            error?: string
          }
          throw new Error(
            body?.error ?? `Master Lens generation failed (${res.status})`
          )
        }
        const body = (await res.json()) as {
          lens_id: string
          version_id: string
          version_number: number
          json_payload: Record<string, unknown>
        }
        if (!isMounted) return
        setDisplayed({
          lensId: body.lens_id,
          versionId: body.version_id,
          versionNumber: body.version_number,
          jsonPayload: body.json_payload,
        })
        toast.success(
          `Master Lens v${body.version_number} generated for ${workspaceNameRef.current}`
        )
        onMasterUpdated()
      })
      .catch(err => {
        if (!isMounted) return
        const msg = (err as Error).message || 'Master Lens generation failed'
        setAutoError(msg)
        toast.error(msg)
      })
      .finally(() => {
        if (!isMounted) return
        setAutoGenerating(false)
      })

    return () => {
      isMounted = false
    }
    // We intentionally exclude `displayed` / `isChainedGenerating` /
    // `isChainedFailed` from the dep array — the ref guard makes the effect
    // idempotent, and re-evaluating on every state flip would double-fire
    // during the post-success refresh round-trip. `workspaceName` is read via
    // ref to keep the toast text fresh without retriggering. `retryTick` is
    // included so the Retry button can force a re-run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qaLens?.lensId, workspaceId, retryTick])

  function handleRetryAuto() {
    autoTriggeredRef.current = false
    setAutoError(null)
    // Force the auto-trigger effect to re-evaluate by bumping the retry tick.
    setRetryTick(n => n + 1)
  }

  async function handleRegenerate() {
    if (typeof window !== 'undefined') {
      const ok = window.confirm(
        'Re-generating will replace the current draft. Continue?'
      )
      if (!ok) return
    }
    setAutoGenerating(true)
    setAutoError(null)
    try {
      const res = await fetch(
        `/api/clients/${workspaceId}/master-lens/generate`,
        { method: 'POST' }
      )
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(
          body?.error ?? `Master Lens generation failed (${res.status})`
        )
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
      setAutoError(msg)
      toast.error(msg)
    } finally {
      setAutoGenerating(false)
    }
  }

  // ─── No-master branch ───
  if (!displayed) {
    const showProgress = isChainedGenerating || autoGenerating
    const errorMessage = isChainedFailed ? houseLensError : autoError
    const showError = !!errorMessage && !showProgress
    const showCompleteStep2 =
      !qaLens && !showProgress && !showError

    return (
      <div className="p-6 space-y-6">
        <div>
          <h3 className="text-base font-display font-semibold text-foreground">
            Master Lens
          </h3>
          <p className="text-xs text-muted-foreground font-sans mt-1">
            Synthesizes the Sample Lens + interview answers into the
            Definitive voice anchor for autonomous publishing.
          </p>
        </div>

        {/* Single-label progress UI (R19, AE6). One container, one label. */}
        {showProgress && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-lg border border-primary/30 bg-primary/5 p-4 flex items-start gap-3"
          >
            <Loader2 className="w-4 h-4 text-primary shrink-0 mt-0.5 animate-spin" />
            <div className="flex-1 text-sm">
              <p className="font-semibold text-foreground">
                Generating House Lens…
              </p>
              <p className="text-muted-foreground mt-0.5">
                This usually takes 2-3 minutes.
              </p>
            </div>
          </div>
        )}

        {showError && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 flex items-start gap-3">
            <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
            <div className="flex-1 text-sm">
              <p className="font-semibold text-destructive">
                House Lens generation failed
              </p>
              <p className="text-destructive/80 mt-0.5">{errorMessage}</p>
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={isChainedFailed ? onRetryHouseLens : handleRetryAuto}
              >
                Retry
              </Button>
            </div>
          </div>
        )}

        {showCompleteStep2 && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-4 flex items-start gap-3">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="flex-1 text-sm">
              <p className="font-semibold text-foreground">
                Complete the interview first
              </p>
              <p className="text-muted-foreground mt-0.5">
                Go back to Step 2 and click <strong>Generate House Lens</strong>{' '}
                — the Master Lens is generated automatically from there.
              </p>
            </div>
          </div>
        )}

        <LensVersionHistoryList workspaceId={workspaceId} lensType="master" />
      </div>
    )
  }

  // ─── Has-master branch ───
  // `is_definitive` is a COLUMN on `lens_versions` and the ONLY source of truth.
  // There is no payload fallback any more: the `json_payload.is_definitive` copy was
  // a generate-time duplicate nothing kept in sync, and it diverged in both
  // directions on prod — it is deleted (ENG-173). Reading it was why an
  // already-Definitive lens still rendered the Draft badge AND the "Mark as
  // Definitive" Submit block, which is what let an AM submit a second time and
  // produce the 500 (ENG-122).
  //
  // Two local sources, in precedence order:
  //
  // 1. `savedDefinitive` — the real column value the inline card save just returned,
  //    valid only for the version it describes. It leads the props until the
  //    refetch lands.
  // 2. `masterLensDefinitiveSet` — the server flag, allowed to speak ONLY for the
  //    version it actually describes. `displayed` can LEAD the props: a re-generate
  //    writes the new version into local state immediately while `masterLens` still
  //    describes the previous one. Applying the flag across that gap would badge a
  //    brand-new draft "Definitive" — the label that means the writer agent may
  //    publish autonomously — and hide the Submit block the AM needs to promote it.
  //
  // Neither matching means Draft, which is the safe direction: it shows the Submit
  // block rather than claiming an unapproved voice is signed off.
  const serverFlagDescribesDisplayed =
    masterLens != null && masterLens.versionId === displayed.versionId
  const isDefinitive =
    savedDefinitive != null && savedDefinitive.versionId === displayed.versionId
      ? savedDefinitive.value
      : masterLensDefinitiveSet && serverFlagDescribesDisplayed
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
          onClick={handleRegenerate}
          disabled={autoGenerating}
          className="gap-2 shrink-0"
        >
          {autoGenerating ? (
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

      {autoError && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 flex items-start gap-3">
          <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
          <div className="flex-1 text-sm">
            <p className="font-semibold text-destructive">
              Re-generation failed
            </p>
            <p className="text-destructive/80 mt-0.5">{autoError}</p>
            <Button
              variant="outline"
              size="sm"
              className="mt-3"
              onClick={handleRegenerate}
              disabled={autoGenerating}
            >
              Retry
            </Button>
          </div>
        </div>
      )}

      <MasterLensCards
        workspaceId={workspaceId}
        lensId={displayed.lensId}
        initialMd={md}
        initialVersion={displayed.versionNumber}
        isDefinitive={isDefinitive}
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
          // The save route returns the real `lens_versions.is_definitive` column.
          // Keep it in dedicated state pinned to this version rather than writing it
          // back into `jsonPayload` — that blob mirrors the DB row, and a second
          // copy of the column there is exactly the duplicate ENG-173 removed.
          setSavedDefinitive({ versionId: displayed.versionId, value: next.isDefinitive })
          onMasterUpdated()
        }}
      />

      <div className="flex items-center justify-between gap-4 border-t border-border pt-4 flex-wrap">
        <div className="flex items-center gap-4 flex-wrap">
          <a
            href={`/dashboard/clients/${workspaceId}/master-lens/print?version=${displayed.versionNumber}&print=1`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline font-sans"
          >
            <Download className="w-4 h-4" /> Download as PDF
          </a>
          <button
            type="button"
            onClick={() =>
              downloadMarkdown({
                workspaceId,
                workspaceName,
                versionNumber: displayed.versionNumber,
                markdown: md,
              })
            }
            className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline font-sans"
          >
            <Download className="w-4 h-4" /> Download as Markdown
          </button>
        </div>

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
        /**
         * Runs only after the route answered 2xx — the dialog returns early on
         * 409 and on every other `!res.ok`, so a failed promotion never reaches
         * here and never flips state optimistically (R6).
         *
         * The write has already persisted by this point, but nothing the AM could
         * see said so, and that gap is what produced the second click — which is
         * what produced the 500 (ENG-122). The optimistic flip deliberately does
         * NOT live here: `onDefinitivePromoted` hands it to `PipelineStepper`,
         * which owns it for two reasons. Advancing to the guideline step unmounts
         * THIS component, so any local state set here dies in the same tick; and a
         * local `savedDefinitive` write would be cleared by the prop-sync effect as
         * soon as `onMasterUpdated()`'s refetch lands.
         */
        onConfirmed={() => {
          setDefinitiveChecked(false)
          onDefinitivePromoted?.(displayed.versionId)
          onMasterUpdated()
        }}
      />

      <LensVersionHistoryList workspaceId={workspaceId} lensType="master" />
    </div>
  )
}
