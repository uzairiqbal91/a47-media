'use client'

import { useRef, useState } from 'react'
import { Loader2, RefreshCw, X } from 'lucide-react'
import { format } from 'date-fns'

/**
 * Stale-input badge for Step 5 (U7, R19 + R20).
 *
 * Surfaces an amber soft banner when the Master Lens Definitive timestamp OR
 * `client_workspaces.sample_inputs` `updated_at` is newer than the current
 * editorial guideline version's `created_at`. The AM can either dismiss the
 * banner for the session or click "Regenerate from current inputs" to spawn
 * a fresh draft.
 *
 * Dismiss uses a `useRef`-backed flag so it survives `router.refresh()` — a
 * `useState` flag would be reset by every parent re-render from a save
 * callback. (The pattern was originally lifted from `IntakeBanner.tsx`, which
 * was deleted with the dead `ClientDetailLayout` tree on 2026-07-25.)
 *
 * Returns `null` when:
 *   - inputs are not stale (timestamps cleaner than the guideline);
 *   - the AM has dismissed in this session;
 *   - the parent has not yet computed any input timestamps (both null).
 */
export interface EditorialGuidelineStaleInputBadgeProps {
  /**
   * ISO timestamp of the latest Definitive Master Lens for this workspace.
   * Null if no lens has ever been promoted to Definitive.
   */
  workspaceLensDefinitiveAt: string | null
  /**
   * ISO timestamp of the latest update to `client_workspaces.sample_inputs`.
   * Null if the workspace has no sample inputs.
   */
  workspaceSampleInputsUpdatedAt: string | null
  /**
   * ISO timestamp of the current editorial-guideline version (`created_at`).
   * The "newer than this" comparison gates whether to render at all.
   */
  guidelineCreatedAt: string
  /**
   * When true, the regenerate CTA shows a spinner and is disabled. Parent
   * orchestrates the actual POST + re-fetch.
   */
  isRegenerating: boolean
  /**
   * Disables the CTA without claiming a regenerate is running. Set when a
   * sibling Generate is in flight — it hits the same per-workspace-serialised
   * endpoint, so a click here would only earn a 409.
   */
  disabled?: boolean
  /** Click handler for the "Regenerate from current inputs" CTA. */
  onRegenerate: () => Promise<void>
}

export function EditorialGuidelineStaleInputBadge({
  workspaceLensDefinitiveAt,
  workspaceSampleInputsUpdatedAt,
  guidelineCreatedAt,
  isRegenerating,
  disabled = false,
  onRegenerate,
}: EditorialGuidelineStaleInputBadgeProps) {
  // useRef (not useState) so the dismiss flag survives parent re-renders
  // (router.refresh, version-bump re-fetch).
  const dismissedRef = useRef(false)
  const [, forceRender] = useState({})

  const guidelineTime = new Date(guidelineCreatedAt).getTime()
  const lensTime = workspaceLensDefinitiveAt
    ? new Date(workspaceLensDefinitiveAt).getTime()
    : null
  const samplesTime = workspaceSampleInputsUpdatedAt
    ? new Date(workspaceSampleInputsUpdatedAt).getTime()
    : null

  const lensStale = lensTime !== null && lensTime > guidelineTime
  const samplesStale = samplesTime !== null && samplesTime > guidelineTime

  if (dismissedRef.current) return null
  if (!lensStale && !samplesStale) return null

  const dismiss = () => {
    dismissedRef.current = true
    forceRender({})
  }

  let copy: string
  if (lensStale && samplesStale) {
    copy = 'Master Lens and writing samples updated since this guideline was generated'
  } else if (lensStale) {
    const date = format(new Date(workspaceLensDefinitiveAt as string), 'MMM d, yyyy')
    copy = `Master Lens updated ${date} — editorial guideline may be out of date`
  } else {
    const date = format(
      new Date(workspaceSampleInputsUpdatedAt as string),
      'MMM d, yyyy'
    )
    copy = `Writing samples updated ${date} — editorial guideline may be out of date`
  }

  return (
    <div
      role="status"
      className="bg-amber-50 text-amber-700 border border-amber-200 rounded-lg p-4 flex items-start gap-4"
    >
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold">Inputs updated</p>
        <p className="text-sm mt-1">{copy}</p>
      </div>
      <button
        type="button"
        onClick={() => {
          void onRegenerate()
        }}
        disabled={isRegenerating || disabled}
        className="flex-shrink-0 inline-flex items-center gap-2 rounded-md border border-amber-300 bg-amber-100/50 px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-amber-300"
        aria-label="Regenerate editorial guideline from current inputs"
      >
        {isRegenerating ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            Regenerating…
          </>
        ) : (
          <>
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            Regenerate from current inputs
          </>
        )}
      </button>
      <button
        type="button"
        onClick={dismiss}
        disabled={isRegenerating}
        aria-label="Dismiss for this session"
        className="flex-shrink-0 rounded-md p-1 hover:bg-amber-100 focus:outline-none focus:ring-2 focus:ring-amber-300 disabled:opacity-50"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  )
}
