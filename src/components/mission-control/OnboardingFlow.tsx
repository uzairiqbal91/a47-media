'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { OnboardingBasicsStep } from './OnboardingBasicsStep'
import { PipelineStepper, type PipelineStepperProps } from '@/components/clients/PipelineStepper'
import { BrandSources } from '@/components/workspace/BrandSources'
import { BrandResearchPanel } from '@/components/clients/BrandResearchPanel'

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
 * Approving the guideline (inside the stepper) is the hard gate: it flips the workspace to
 * `onboarded` and unlocks its full surface.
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

export function OnboardingFlow({ workspaceName, basics, pipeline }: OnboardingFlowProps) {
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
            Build this client&apos;s verified editorial guideline. Approving it completes onboarding
            and unlocks the workspace.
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

      <OnboardingSection
        index={3}
        title="Build & approve the guideline"
        description="Paste writing samples and generate the 23-section editorial guideline (the voice lens is built and locked automatically under the hood). Review, correct, and approve it — approval is what unlocks the workspace."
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
