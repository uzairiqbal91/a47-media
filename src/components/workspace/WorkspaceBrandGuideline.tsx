'use client'

import { CheckCircle, AlertCircle, FileText } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { EditorialGuidelineEditor } from '@/components/clients/EditorialGuidelineEditor'
import type { OnboardingStatus } from '@/lib/workspace/workspace-types'
import { EditorialGuidelineApproveDialog } from '@/components/clients/EditorialGuidelineApproveDialog'
import { GuidelineRefreshControl } from '@/components/clients/GuidelineRefreshControl'
import { summarizeGuidelineMarkers } from '@/lib/clients/editorial-guideline-markers'
import { rulesSpecForPayload } from '@/lib/clients/product-brand-rules'
import { useEditorialGuidelineActions } from '@/lib/clients/use-editorial-guideline-actions'
import type { EditorialGuidelineVersion } from '@/types/database'
import type { EditorialGuidelinePayload } from '@/lib/clients/editorial-guideline-types'
import Link from 'next/link'
import { GUIDELINE_OPTIONAL } from '@/lib/clients/onboarding-copy'
import {
  GUIDELINE_ACCOUNT_MANAGER,
  GUIDELINE_APPROVAL_NOTE,
  GUIDELINE_DRAFT_CLIENT,
  GUIDELINE_DRAFT_STAFF,
  GUIDELINE_EDITS_PENDING,
  GUIDELINE_EDITS_PENDING_STAFF,
  IMMEDIATE_SECTIONS_NOTE,
  RULES_SUMMARY_LINE,
} from '@/lib/clients/brand-setup-copy'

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
 * race and the dialog surfaces it, never clobbering a concurrent edit. Approval writes BOTH
 * snapshots (U16 · KTD19): `rendered_markdown` (the full document — this view, the export) and
 * `rendered_generation_markdown` (the asserted business rules — what the agent's brand
 * document reads; pre-U16 approvals fall back to the full render).
 *
 * Approval does NOT unlock the workspace (U9a · R3). Promoting the Master Lens to Definitive does
 * (R15). Under KD13 a client may never approve a guideline at all, and that is a defined steady
 * state rather than unfinished onboarding — which is why the empty state below offers a route back
 * rather than telling the operator to go and finish something.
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
  /**
   * From the workspace row, NORMALISED server-side through `isWorkspaceUnlocked` (the brand-doc
   * route) before it crosses the wire — so the literal comparison below is against a two-value
   * union that fails closed, not a raw column (U9a; the `ClientRoster` pattern). Drives the "not
   * yet feeding the agent" hint copy only.
   */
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
    // A permanent steady state, not a transient onboarding one: under KD13 the rules are optional
    // and a client may never have them.
    //
    // ENG-421 R26/KD9 removed the link OUT of here. It pointed at the onboarding page, which for a
    // live client is a page they are done with — and which hard-redirects a non-staff owner to
    // `/dashboard`, ejecting them from their own workspace. The action that builds these rules now
    // sits directly above this empty state, in the same chapter: Refresh rebuilds them from the
    // client's voice. A link away from the thing that does the job was always the weaker answer.
    //
    // ENG-481: the Refresh control is mounted HERE as well as above the editor. The Brand Book
    // used to mount a second copy of it outside this component, which was the only Refresh a
    // staff member saw in this empty state — and rendered twice once a version existed. One
    // mount inside each branch, none outside.
    return (
      <div className="space-y-4">
        {canApprove && (
          <GuidelineRefreshControl
            workspaceId={workspaceId}
            onCompleted={() => actions.refetchEverything()}
          />
        )}
        <div className="rounded-lg border border-dashed border-border bg-muted/30 p-6 text-center">
          <FileText className="mx-auto h-5 w-5 text-muted-foreground" aria-hidden="true" />
          <p className="mt-2 font-sans text-sm text-muted-foreground">
            No rules yet. {GUIDELINE_OPTIONAL}
          </p>
          <p className="mt-2 font-sans text-xs text-muted-foreground">
            {canApprove
              ? 'Refresh builds them from this client’s voice.'
              : 'Your account manager builds these from the client’s voice.'}
          </p>
        </div>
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
      {/* ENG-367 · R1/R2 — the scoping line, rendered in EVERY state including "nothing pending".
          That is deliberate: the confusion this fixes arose when nothing was pending at all, so a
          notice conditioned on the pending state would have been absent exactly when it was needed.
          It is also the only thing on this page that says the OTHER sections do not wait. */}
      {/* ENG-1332 — one line first; the full scoping text, unchanged, one click away. */}
      <div className="space-y-1">
        <p className="font-sans text-sm text-foreground">{RULES_SUMMARY_LINE}</p>
        <details className="group">
          <summary className="cursor-pointer list-none font-sans text-xs font-semibold text-primary [&::-webkit-details-marker]:hidden">
            How changes apply
          </summary>
          <p className="mt-1 font-sans text-xs text-muted-foreground">
            {GUIDELINE_APPROVAL_NOTE} {IMMEDIATE_SECTIONS_NOTE}
          </p>
        </details>
      </div>

      {/* Approval status line */}
      {version.is_approved ? (
        <div className="flex flex-wrap items-center gap-2">
          <Badge
            variant="outline"
            className="gap-1 border-success/30 bg-success/[0.08] text-success"
          >
            <CheckCircle className="h-3.5 w-3.5" aria-hidden="true" />
            Approved{version.approved_by_name ? ` by ${version.approved_by_name}` : ''}
            {version.approved_at ? ` · ${formatApprovedAt(version.approved_at)}` : ''}
          </Badge>
          {editsSinceApproval && (
            <Badge variant="outline" className="gap-1 border-warning/30 bg-warning/[0.08] text-warning">
              <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
              {/* KTD4 — this badge has ALWAYS rendered for every viewer; only the language moves.
                  The editor above is staff-only, so the old "Edited since approval" told a client
                  they had left something half-done. Second person appears in the staff variant
                  alone, where there is actually a button to press. */}
              {canApprove ? GUIDELINE_EDITS_PENDING_STAFF : GUIDELINE_EDITS_PENDING}
            </Badge>
          )}
        </div>
      ) : (
        <div className="flex items-start gap-2 rounded-md border border-warning/30 bg-warning/[0.08] px-3 py-2">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
          <p className="font-sans text-sm text-warning">
            {/* KTD3 — same fork as the empty state below. The severe never-approved LAYOUT banner
                stays staff-only (ENG-316); this in-block line explains the state to whoever is
                looking, and only names an action for the person who has one. */}
            {canApprove ? GUIDELINE_DRAFT_STAFF : GUIDELINE_DRAFT_CLIENT}
            {canApprove && onboardingStatus === 'onboarding'
              ? ' It does not affect whether this workspace is live — promoting the Master Lens does that.'
              : ''}
          </p>
        </div>
      )}

      {/*
        Deep research (staff only) — the web sweep that fills §9, §14, §17 and §20 with cited,
        confirm-me findings.

        ─── It was hidden during onboarding, and it is back ───

        ENG-477 hid it while a workspace was ONBOARDING, because it refuses to run until the voice
        guide has been applied — and under the first cut of the seven-screen flow that did not
        happen until the very last click. Its only possible contribution during onboarding was the
        error Andre hit twice: *"I click on 'Refresh these rules'... an error message that says,
        'Build and apply this client's voice guide before Refreshing the rules'."*

        That premise no longer holds. The voice guide is now settled on screen 4, three screens
        before go-live, so by the time an operator reaches the guideline screen the precondition is
        satisfied and the sweep runs. Andre, sixth run-through: *"where is the button for deep
        research? There's no option for me to enhance the guidelines with additional stuff on the
        web here at all."*

        Hiding it was the right call for the flow as it stood and the wrong one for the flow as it
        is. The lesson is in the shape: a control disabled because of a precondition elsewhere has
        to be revisited when that precondition moves, and nothing links the two but a comment.
      */}
      {canApprove && (
        <GuidelineRefreshControl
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

      {canApprove ? (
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
      ) : (
        // KTD3 — where the action would be, a viewer who has none is told who does. NO LINK:
        // `/mission-control/...` hard-redirects a non-staff caller to `/dashboard`, the defect #2
        // this component's empty state already shipped and fixed once.
        //
        // Gated on there being something pending, so an approved-and-unedited guideline shows the
        // client nothing but the scoping line above — a standing "your account manager approves
        // changes" on a settled document is a nag about a decision nobody needs to make. The draft
        // state carries its own pointer inside GUIDELINE_DRAFT_CLIENT, so it is excluded here too.
        editsSinceApproval && (
          <p className="font-sans text-sm text-muted-foreground">{GUIDELINE_ACCOUNT_MANAGER}</p>
        )
      )}

      <EditorialGuidelineApproveDialog
        open={state.approveOpen}
        onClose={() => actions.setApproveOpen(false)}
        approverName={currentUserDisplayName}
        currentVersionNumber={version.version_number}
        expectedVersion={version.version}
        versionId={version.id}
        // ENG-2209: a product brand's rules are counted against the product fields the editor shows.
        markerSummary={summarizeGuidelineMarkers(payload, rulesSpecForPayload(payload))}
        onApprove={actions.handleApprove}
      />
    </div>
  )
}
