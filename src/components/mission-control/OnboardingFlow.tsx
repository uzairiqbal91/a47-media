'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { OnboardingBasicsStep } from './OnboardingBasicsStep'
import { PipelineStepper, type PipelineStepperProps } from '@/components/clients/PipelineStepper'
import { BrandSources } from '@/components/workspace/BrandSources'
import { BrandResearchPanel } from '@/components/clients/BrandResearchPanel'
import {
  ClientConfirmationCard,
  type ClientConfirmationState,
} from '@/components/clients/ClientConfirmationCard'
import {
  WorkspaceCompletionBanner,
  type WorkspaceCompletionState,
} from '@/components/clients/WorkspaceCompletionBanner'

/**
 * O4 — the client onboarding flow, hosted at `/mission-control/onboard/[workspaceId]`.
 *
 * A guided, resumable sequence whose single deliverable is a verified, APPROVED editorial
 * guideline (Decision 5). It re-mounts the existing pipeline (`PipelineStepper` — a move, not a
 * rebuild) as the visible spine, with the two onboarding-only prerequisites stacked above it:
 *
 *   1. Basics       — content language + regulated flag.
 *   2. Sources      — IG / YouTube / site ingest → visual identity (reuses BrandSources).
 *   3. Deep research — staff-triggered multi-source pass (inserted by O5).
 *   4. The guideline — samples → interview → master lens → verify & APPROVE (PipelineStepper).
 *
 * U9a moved the hard gate: PROMOTING the Master Lens to Definitive is what flips the workspace to
 * `onboarded` and opens its full surface (R15). Approving the guideline no longer does — it is
 * optional configuration that switches on the agent's brand document and the per-masthead anti-slop
 * check (R21, R29, KD13).
 */

export interface OnboardingFlowProps {
  workspaceName: string
  basics: {
    workspaceId: string
    initialContentLanguage: string | null
    initialRegulated: boolean
    initialJurisdiction: string | null
    initialRegulator: string | null
  }
  pipeline: PipelineStepperProps
  /**
   * U9a / R32 — derived on the server, never from a promotion response. See
   * `WorkspaceCompletionBanner` for why the response-threaded version does not work.
   */
  completion: {
    state: WorkspaceCompletionState
    lensId: string | null
    currentVersionId: string | null
    liveSince: string | null
    liveBy: string | null
  }
  /**
   * R35 — the client's confirmation of the current master lens.
   *
   * `state` is the read's THREE-way result, not `ClientConfirmation | null`: a failed read must not
   * render as "none recorded", because the record action's write is an unconditional UPDATE.
   */
  clientConfirmation: {
    state: ClientConfirmationState
    currentVersionNumber: number | null
  }
}

function OnboardingSection({
  index,
  title,
  description,
  children,
}: {
  index: number
  title: string
  description: string
  children: React.ReactNode
}) {
  return (
    <section className="space-y-4">
      <div className="flex items-baseline gap-3">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-border font-mono text-xs text-muted-foreground">
          {index}
        </span>
        <div>
          <h3 className="font-display text-base font-semibold text-foreground">{title}</h3>
          <p className="font-sans text-sm text-muted-foreground">{description}</p>
        </div>
      </div>
      <div className="pl-9">{children}</div>
    </section>
  )
}

export function OnboardingFlow({
  workspaceName,
  basics,
  pipeline,
  completion,
  clientConfirmation,
}: OnboardingFlowProps) {
  const router = useRouter()
  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <div className="space-y-2">
        <Link
          href="/mission-control"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          Mission Control
        </Link>
        <div>
          <h1 className="font-display text-2xl font-bold text-foreground">
            Onboarding {workspaceName}
          </h1>
          <p className="mt-1 font-sans text-sm text-muted-foreground">
            Build this client&apos;s Master Lens. It goes live automatically the moment the lens
            reaches Definitive — no approval step in between.
          </p>
        </div>
      </div>

      <OnboardingSection
        index={1}
        title="Basics"
        description="The language the agent writes in, and whether this client is regulated."
      >
        <OnboardingBasicsStep {...basics} />
      </OnboardingSection>

      <OnboardingSection
        index={2}
        title="Sources"
        description="Scrape the client's own channels — Instagram, YouTube, website — for their real voice and imagery."
      >
        <BrandSources workspaceId={basics.workspaceId} />
      </OnboardingSection>

      <WorkspaceCompletionBanner
        state={completion.state}
        workspaceId={basics.workspaceId}
        lensId={completion.lensId}
        currentVersionId={completion.currentVersionId}
        liveSince={completion.liveSince}
        liveBy={completion.liveBy}
      />

      <ClientConfirmationCard
        workspaceId={basics.workspaceId}
        lensId={completion.lensId}
        currentVersionId={completion.currentVersionId}
        currentVersionNumber={clientConfirmation.currentVersionNumber}
        state={clientConfirmation.state}
        isLive={completion.state === 'live'}
      />

      <OnboardingSection
        index={3}
        title="Build & approve the guideline"
        description="Paste writing samples and generate the Master Lens. Promoting it to Definitive is what takes the workspace live. The 23-section editorial guideline below is optional configuration you can add at any time afterwards — approving it switches on the agent's brand document and the per-masthead anti-slop check."
      >
        <PipelineStepper {...pipeline} />
      </OnboardingSection>

      <OnboardingSection
        index={4}
        title="Deep research (optional)"
        description="Run this AFTER the guideline exists — it sweeps the live web to enrich §17/§18 (competitors, audience) with cited, needs-validation findings, then flags the guideline for a quick re-approval."
      >
        <BrandResearchPanel workspaceId={basics.workspaceId} onCompleted={() => router.refresh()} />
      </OnboardingSection>
    </div>
  )
}
