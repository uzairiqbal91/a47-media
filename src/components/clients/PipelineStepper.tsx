'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { WizardAccordion, type WizardStep } from '@/components/ui/wizard-accordion'
import { SampleStep } from './SampleStep'
import { InterviewStep } from './InterviewStep'
import { QaLensStep } from './QaLensStep'
import { MasterLensStep } from './MasterLensStep'
import { EditorialGuidelineStep } from './EditorialGuidelineStep'
import type {
  ClientInterview,
  EditorialGuidelineVersion,
} from '@/types/database'
import type { LensVersionLite } from './ClientDetailLayout'

/**
 * Four-step House Lens pipeline stepper (U9 scaffolding).
 *
 * Wraps the general-purpose `WizardAccordion` primitive with pipeline
 * gating rules: downstream steps stay disabled until upstream input exists.
 * All four slots are now wired to real components (U10 + U11). `StepPlaceholder`
 * is retained in the directory for potential future stepper additions but is
 * no longer referenced here.
 */

export const PIPELINE_STEPS: WizardStep[] = [
  {
    id: 'sample',
    title: 'Sample Lens',
    description: 'Generate from 3+ writing samples',
  },
  {
    id: 'interview',
    title: 'Interview',
    description: 'Generate questions, capture answers',
  },
  {
    id: 'qa',
    title: 'Q&A Lens',
    description: 'Synthesize from interview answers',
  },
  {
    id: 'master',
    title: 'Master Lens',
    description: 'Sample + Q&A → Definitive lens',
  },
  {
    id: 'editorial_guideline',
    title: 'Editorial Guideline',
    description: 'Per-client guideline for the downstream newsroom',
  },
]

export interface PipelineStepperProps {
  workspaceId: string
  workspaceName: string
  amName: string | null
  sampleLens: LensVersionLite | null
  qaLens: LensVersionLite | null
  masterLens: LensVersionLite | null
  interview: ClientInterview | null
  initialSampleInputs: string[]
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
 * Compute the highest index of a step whose prerequisites are satisfied:
 *   - 0 (Sample)               — always reachable
 *   - 1 (Interview)            — reachable iff sample lens exists
 *   - 2 (Q&A)                  — reachable iff interview has any captured answers
 *   - 3 (Master)               — reachable iff Q&A lens exists
 *   - 4 (Editorial Guideline)  — reachable iff Master Lens is Definitive
 *
 * Exported for the test suite.
 */
export function computeMaxStepReached(args: {
  sampleLens: LensVersionLite | null
  qaLens: LensVersionLite | null
  interview: ClientInterview | null
  masterLensDefinitiveSet?: boolean
}): number {
  if (!args.sampleLens) return 0
  // Sample exists → Interview unlocked.
  let reached = 1
  // Have any captured answers? Treat the row as in-progress regardless of
  // which questions were answered; U10 will tighten this once it knows what
  // "complete" looks like.
  const answerKeys = args.interview?.captured_answers
    ? Object.keys(args.interview.captured_answers)
    : []
  const hasCapturedAnswers = answerKeys.some(
    k => k !== 'additional_notes' && args.interview!.captured_answers[k] !== undefined
  )
  if (hasCapturedAnswers) reached = 2
  if (args.qaLens) reached = 3
  // Editorial Guideline (Step 5) unlocks only when the Master Lens is
  // Definitive. R1 — defense-in-depth in the API ensures the gate isn't
  // bypassable; here we just hide the affordance.
  if (args.masterLensDefinitiveSet === true && reached >= 3) reached = 4
  return reached
}

export function PipelineStepper(props: PipelineStepperProps) {
  const router = useRouter()
  const maxStepReached = computeMaxStepReached({
    sampleLens: props.sampleLens,
    qaLens: props.qaLens,
    interview: props.interview,
    masterLensDefinitiveSet: props.masterLensDefinitiveSet,
  })

  // Start focused on the next actionable step. The user can navigate back
  // freely; `WizardAccordion` clamps clicks to `index <= maxStepReached`.
  const [currentStepIndex, setCurrentStepIndex] = useState(maxStepReached)

  // Each step component calls this on success to re-fetch Server-Component
  // data (lens versions, interview row). Wrapped so steps don't need to
  // import `useRouter` themselves.
  const refresh = () => {
    router.refresh()
  }

  // Caller-visible map of stepId → index for `proceedToMaster` etc.
  const stepIndexById = (id: string) =>
    PIPELINE_STEPS.findIndex(s => s.id === id)

  const renderContent = (stepId: string) => {
    if (stepId === 'sample') {
      return (
        <SampleStep
          workspaceId={props.workspaceId}
          workspaceName={props.workspaceName}
          currentLens={props.sampleLens}
          initialSampleInputs={props.initialSampleInputs}
          onLensUpdated={refresh}
        />
      )
    }
    if (stepId === 'interview') {
      return (
        <InterviewStep
          workspaceId={props.workspaceId}
          workspaceName={props.workspaceName}
          sampleLens={props.sampleLens}
          qaLens={props.qaLens}
          interview={props.interview}
          onInterviewUpdated={refresh}
          onQaLensGenerated={() => {
            refresh()
            setCurrentStepIndex(stepIndexById('qa'))
          }}
        />
      )
    }
    if (stepId === 'qa') {
      return (
        <QaLensStep
          workspaceId={props.workspaceId}
          workspaceName={props.workspaceName}
          qaLens={props.qaLens}
          onQaLensUpdated={refresh}
          onProceedToMaster={() => setCurrentStepIndex(stepIndexById('master'))}
        />
      )
    }
    if (stepId === 'master') {
      return (
        <MasterLensStep
          workspaceId={props.workspaceId}
          workspaceName={props.workspaceName}
          amName={props.amName}
          qaLens={props.qaLens}
          masterLens={props.masterLens}
          onMasterUpdated={refresh}
        />
      )
    }
    if (stepId === 'editorial_guideline') {
      return (
        <EditorialGuidelineStep
          workspaceId={props.workspaceId}
          currentGuidelineVersion={props.currentGuidelineVersion}
          guidelineVersions={props.guidelineVersions}
          masterLensDefinitiveSet={props.masterLensDefinitiveSet}
          masterLensDefinitiveAt={props.masterLensDefinitiveAt}
          sampleInputsUpdatedAt={props.sampleInputsUpdatedAt}
          currentUserId={props.currentUserId}
          currentUserDisplayName={props.currentUserDisplayName}
        />
      )
    }
    return null
  }

  return (
    <div className="rounded-2xl border border-border bg-card shadow-sm">
      <WizardAccordion
        steps={PIPELINE_STEPS}
        currentStepIndex={currentStepIndex}
        maxStepReached={maxStepReached}
        onStepClick={setCurrentStepIndex}
        renderContent={renderContent}
      />
    </div>
  )
}
