'use client'

import { CheckCircle, AlertCircle, FileText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { EditorialGuidelineEditor } from '@/components/clients/EditorialGuidelineEditor'
import type { OnboardingStatus } from '@/lib/workspace/workspace-types'
import { EditorialGuidelineApproveDialog } from '@/components/clients/EditorialGuidelineApproveDialog'
import { BrandResearchPanel } from '@/components/clients/BrandResearchPanel'
import { summarizeGuidelineMarkers } from '@/lib/clients/editorial-guideline-markers'
import { useEditorialGuidelineActions } from '@/lib/clients/use-editorial-guideline-actions'
import type { EditorialGuidelineVersion } from '@/types/database'
import type { EditorialGuidelinePayload } from '@/lib/clients/editorial-guideline-types'

/**
 * O3 — the canonical Brand-doc editorial guideline surface (workspace Brand tab).
 *
 * Reuses the SAME editor components the staff Clients pipeline uses
 * (`EditorialGuidelineEditor` for the marker-annotated per-section editing +
 * `EditorialGuidelineApproveDialog` for the CAS approve), driven by the shared
 * `useEditorialGuidelineActions` hook — a re-mount, not a rebuild (Load-bearing convention #6).
 * It deliberately omits the pipeline-only affordances (Generate draft, transcript extraction,
 * question set, rollback) and the Master-Lens-Definitive lock: this is the post-onboarding
 * "everything the agent knows + correct it" view, not the generation pipeline.
 *
 * Editing a field flips its StatusMarker (INFERRED → confirmed) via the save route's
 * `transitionMarkerOnEdit`; Approve is a single-row CAS on `version` — a stale version loses the
 * race and the dialog surfaces it, never clobbering a concurrent edit. Approval writes
 * `rendered_markdown` (O2) and — for a workspace still `onboarding` — is what unlocks the agent
 * reading it.
 */

function formatApprovedAt(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })
  } catch {
    return iso
  }
}

export interface WorkspaceBrandGuidelineProps {
  workspaceId: string
  currentGuidelineVersion: EditorialGuidelineVersion | null
  /** Whether this actor may edit + approve (is_staff today; client_reviewer later). */
  canApprove: boolean
  currentUserDisplayName: string
  /** From the workspace row — drives the "not yet feeding the agent" hint copy. */
  onboardingStatus: OnboardingStatus
}

export function WorkspaceBrandGuideline({
  workspaceId,
  currentGuidelineVersion,
  canApprove,
  currentUserDisplayName,
  onboardingStatus,
}: WorkspaceBrandGuidelineProps) {
  const { state, actions } = useEditorialGuidelineActions({
    workspaceId,
    initialCurrentVersion: currentGuidelineVersion,
    initialVersions: currentGuidelineVersion ? [currentGuidelineVersion] : [],
  })

  const version = state.version

  if (!version) {
    return (
      <div className="rounded-lg border border-dashed border-border bg-muted/30 p-6 text-center">
        <FileText className="mx-auto h-5 w-5 text-muted-foreground" aria-hidden="true" />
        <p className="mt-2 font-sans text-sm text-muted-foreground">
          No editorial guideline has been generated for this client yet. Start the client in
          Mission&nbsp;Control&nbsp;→&nbsp;onboarding to build one.
        </p>
      </div>
    )
  }

  const payload = version.json_payload as unknown as EditorialGuidelinePayload
  const editsSinceApproval =
    version.is_approved &&
    version.version_at_approval != null &&
    version.version > version.version_at_approval

  return (
    <div className="space-y-4">
      {/* Approval status line */}
      {version.is_approved ? (
        <div className="flex flex-wrap items-center gap-2">
          <Badge
            variant="outline"
            className="gap-1 border-emerald-200 bg-emerald-50 text-emerald-700"
          >
            <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" />
            Approved{version.approved_by_name ? ` by ${version.approved_by_name}` : ''}
            {version.approved_at ? ` · ${formatApprovedAt(version.approved_at)}` : ''}
          </Badge>
          {editsSinceApproval && (
            <Badge variant="outline" className="gap-1 border-amber-200 bg-amber-50 text-amber-700">
              <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
              Edited since approval — re-approve to update the agent
            </Badge>
          )}
        </div>
      ) : (
        <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
          <p className="font-sans text-sm text-amber-800">
            This guideline is a <strong>draft</strong> — the agent is not reading it yet.
            {onboardingStatus === 'onboarding'
              ? ' Approving it completes onboarding and unlocks the workspace.'
              : ' Approve it to make the agent use it.'}
          </p>
        </div>
      )}

      {/* Deep research (staff only) — seeds §17/§18 with cited, confirm-me findings. */}
      {canApprove && (
        <BrandResearchPanel
          workspaceId={workspaceId}
          onCompleted={() => actions.refetchEverything()}
        />
      )}

      <EditorialGuidelineEditor
        workspaceId={workspaceId}
        guidelineId={version.editorial_guideline_id}
        payload={payload}
        version={version.version}
        onPatch={actions.handleEditorPatch}
        onError={actions.handleEditorError}
        readOnly={!canApprove || state.isApproving}
      />

      {canApprove && (
        <div className="flex justify-end">
          <Button
            type="button"
            onClick={() => actions.setApproveOpen(true)}
            disabled={state.isApproving}
            className="gap-2"
          >
            <CheckCircle className="h-4 w-4" aria-hidden="true" />
            {version.is_approved ? 'Re-approve current edits' : 'Approve & feed the agent'}
          </Button>
        </div>
      )}

      <EditorialGuidelineApproveDialog
        open={state.approveOpen}
        onClose={() => actions.setApproveOpen(false)}
        approverName={currentUserDisplayName}
        currentVersionNumber={version.version_number}
        expectedVersion={version.version}
        versionId={version.id}
        markerSummary={summarizeGuidelineMarkers(payload)}
        onApprove={actions.handleApprove}
      />
    </div>
  )
}
