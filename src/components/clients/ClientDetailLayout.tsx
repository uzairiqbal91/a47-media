'use client'

import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'

import { ClientMetadataHeader } from './ClientMetadataHeader'
import { IntakeBanner } from './IntakeBanner'
import { PipelineStepper } from './PipelineStepper'
import type { WorkspaceRow } from '@/lib/workspace/workspace-types'
import type {
  ClientInterview,
  EditorialGuidelineVersion,
} from '@/types/database'

/**
 * Shape returned by `getCurrentLensVersion` — duplicated here so the layout
 * doesn't have to import the helper's return type.
 */
export interface LensVersionLite {
  lensId: string
  versionId: string
  versionNumber: number
  jsonPayload: Record<string, unknown>
}

export interface ClientDetailLayoutProps {
  workspace: WorkspaceRow
  amName: string | null
  lastEditedByName: string | null
  sampleLens: LensVersionLite | null
  qaLens: LensVersionLite | null
  masterLens: LensVersionLite | null
  interview: ClientInterview | null
  staffPublishers: Array<{ id: string; name: string }>
  // ─── Editorial Guideline (Step 5) ───
  currentGuidelineVersion: EditorialGuidelineVersion | null
  guidelineVersions: EditorialGuidelineVersion[]
  masterLensDefinitiveSet: boolean
  masterLensDefinitiveAt: string | null
  sampleInputsUpdatedAt: string | null
  currentUserId: string
  currentUserDisplayName: string
}

/**
 * Top-level layout for the per-client detail page (U9). Renders the metadata
 * header strip on top and the four-step pipeline stepper below.
 *
 * Both children are client components — this wrapper exists so the Server
 * Component `page.tsx` only deals with data fetching, never JSX layout.
 */
export function ClientDetailLayout(props: ClientDetailLayoutProps) {
  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <Link
          href="/dashboard/clients"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          All clients
        </Link>
        {/*
          Both surfaces existed only in the database until now. The approval queue was built
          and took one prop but had no way in — a regulated piece could enter the compliance
          gate with no screen to approve it on. And the only way to mark a workspace regulated
          in the first place was to open the SQL editor.
        */}
        <div className="flex items-center gap-4">
          <Link
            href={`/dashboard/clients/${props.workspace.id}/compliance`}
            className="inline-flex items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
          >
            Compliance
          </Link>
          <Link
            href={`/dashboard/clients/${props.workspace.id}/approvals`}
            className="inline-flex items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
          >
            Approvals
          </Link>
        </div>
      </div>
      <IntakeBanner workspace={props.workspace} />
      <ClientMetadataHeader
        workspace={props.workspace}
        amName={props.amName}
        lastEditedByName={props.lastEditedByName}
        staffPublishers={props.staffPublishers}
      />
      <PipelineStepper
        workspaceId={props.workspace.id}
        workspaceName={props.workspace.name}
        amName={props.amName}
        sampleLens={props.sampleLens}
        qaLens={props.qaLens}
        masterLens={props.masterLens}
        interview={props.interview}
        initialSampleInputs={props.workspace.sample_inputs ?? []}
        currentGuidelineVersion={props.currentGuidelineVersion}
        guidelineVersions={props.guidelineVersions}
        masterLensDefinitiveSet={props.masterLensDefinitiveSet}
        masterLensDefinitiveAt={props.masterLensDefinitiveAt}
        sampleInputsUpdatedAt={props.sampleInputsUpdatedAt}
        currentUserId={props.currentUserId}
        currentUserDisplayName={props.currentUserDisplayName}
      />
    </div>
  )
}
