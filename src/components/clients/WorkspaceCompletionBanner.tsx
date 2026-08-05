'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { UNLOCK_RULE } from '@/lib/clients/onboarding-copy'

/**
 * Whether the workspace is live, and if not, whether that is expected (U9a · R32).
 *
 * ─── Why this state is derived on the SERVER ───
 *
 * The obvious design threads the promotion response's `unlock` field down through React state. It
 * does not work here, and the reason is worth keeping: `PipelineStepper` calls the generate route
 * and reads the body only on failure, the two calls that DO parse it live in `MasterLensStep`, and
 * `onDefinitivePromoted` carries only a version id. Every one of those is a place to forget. The
 * server already knows both facts — is there a Definitive master lens, and is the workspace live —
 * so this renders from props and the existing `router.refresh()` keeps it current. The `unlock`
 * field still ships in the response for the one dialog that already parses it, but nothing
 * load-bearing depends on a client remembering to read it.
 *
 * ─── Why it lives in OnboardingFlow and not in MasterLensStep ───
 *
 * `WizardAccordion` renders a step's content only while it is ACTIVE and its summary only while it
 * is COMPLETED-and-inactive. For a workspace with no sample lens, `computeInitialStepIndex` returns
 * past the end and `computeMaxStepReached` returns 0 — so no step is either, and a banner inside a
 * step would render to nobody in exactly the state that needs it most.
 */
export type WorkspaceCompletionState =
  /** No Definitive master lens yet. Onboarding is simply in progress — render nothing. */
  | 'pending'
  /** A Definitive master lens exists but the workspace is NOT live. This is the failure R32 exists for. */
  | 'promoted_not_live'

export interface WorkspaceCompletionBannerProps {
  state: WorkspaceCompletionState
  workspaceId: string
  /** The master lens id, needed to re-drive promotion on retry. Null disables the retry action. */
  lensId: string | null
  /** The version the retry should target — the current master version. */
  currentVersionId: string | null
}

export function WorkspaceCompletionBanner({
  state,
  workspaceId,
  lensId,
  currentVersionId,
}: WorkspaceCompletionBannerProps) {
  const router = useRouter()
  const [retrying, setRetrying] = useState(false)

  if (state === 'pending') return null

  const canRetry = Boolean(lensId && currentVersionId)

  async function retry() {
    if (!lensId || !currentVersionId) return
    setRetrying(true)
    try {
      // Lands on the RPC's `already_definitive` branch, which returns before touching the workspace
      // — which is exactly why `markMasterDefinitive` fires the unlock on that branch too. Without
      // that, this button would report success and change nothing, forever.
      const res = await fetch(`/api/clients/${workspaceId}/master-lens/${lensId}/definitive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmed: true, target_version_id: currentVersionId }),
      })
      const body = (await res.json().catch(() => ({}))) as { unlock?: string; error?: string }
      if (!res.ok) {
        toast.error(body.error || 'Could not take the workspace live')
        return
      }
      if (body.unlock === 'unlocked' || body.unlock === 'already_unlocked') {
        toast.success('Workspace is live')
      } else {
        toast.error('Promotion succeeded but the workspace is still not live — staff have been alerted')
      }
      router.refresh()
    } catch (err) {
      toast.error((err as Error).message || 'Could not take the workspace live')
    } finally {
      setRetrying(false)
    }
  }

  return (
    <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-4">
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
        <div className="space-y-2">
          <p className="font-display text-sm font-semibold text-foreground">
            Master Lens is Definitive, but this workspace is not live
          </p>
          <p className="font-sans text-sm text-muted-foreground">
            {UNLOCK_RULE} That step did not complete for this client, so generating, publishing and
            automations are still closed. Retrying is safe — it will not create a new lens version.
          </p>
          {canRetry ? (
            <button
              type="button"
              onClick={retry}
              disabled={retrying}
              className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-1.5 font-sans text-sm text-foreground transition-colors hover:border-foreground disabled:opacity-60"
            >
              {retrying ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              {retrying ? 'Taking live…' : 'Retry taking it live'}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
