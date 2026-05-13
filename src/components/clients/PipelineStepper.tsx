'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { WizardAccordion, type WizardStep } from '@/components/ui/wizard-accordion'
import { SampleStep } from './SampleStep'
import { InterviewStep } from './InterviewStep'
import { MasterLensStep } from './MasterLensStep'
import type {
  ClientInterview,
  EditorialGuidelineVersion,
} from '@/types/database'
import type { LensVersionLite } from './ClientDetailLayout'

/**
 * Three-step House Lens pipeline stepper (U5 streamline).
 *
 * Steps surfaced to the AM:
 *   1. Sample Lens
 *   2. Interview
 *   3. Master Lens
 *
 * The Q&A Lens (formerly step 3) and Editorial Guideline (formerly step 5)
 * steps are intentionally hidden but their components, API routes, and DB
 * paths remain functional (R29 — reactivation guarantee). To restore them,
 * append their entries back to `PIPELINE_STEPS` below and re-add the
 * `renderContent` branches; no other code changes required.
 *
 * When the AM clicks "Generate House Lens" in Step 2, this stepper runs the
 * chained backend flow (qa-lens-generate → master-lens-generate) on its own
 * and optimistically advances the user to Step 3 so they see progress feedback
 * in the Master Lens panel rather than waiting on a frozen button.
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
    id: 'master',
    title: 'Master Lens',
    description: 'Sample + interview → Definitive lens',
  },
]

export type HouseLensGenerationState =
  | 'idle'
  | 'qa_running'
  | 'master_running'
  | 'failed'

export interface PipelineStepperProps {
  workspaceId: string
  workspaceName: string
  amName: string | null
  sampleLens: LensVersionLite | null
  qaLens: LensVersionLite | null
  masterLens: LensVersionLite | null
  interview: ClientInterview | null
  initialSampleInputs: string[]
  // R29 reactivation reservations — these props feed `EditorialGuidelineStep`
  // (currently hidden) when its entry is re-added to `PIPELINE_STEPS`. They
  // look unused under the streamlined 3-step flow but are NOT dead code:
  // removing them silently breaks the plan's reactivation guarantee. Do not
  // delete without coordinating with the Editorial Guideline reactivation
  // plan.
  currentGuidelineVersion: EditorialGuidelineVersion | null
  guidelineVersions: EditorialGuidelineVersion[]
  masterLensDefinitiveSet: boolean
  masterLensDefinitiveAt: string | null
  sampleInputsUpdatedAt: string | null
  currentUserId: string
  currentUserDisplayName: string
}

/**
 * Compute the highest index reachable under the streamlined 3-step flow.
 *   - 0 (Sample)     — always reachable
 *   - 1 (Interview)  — reachable iff sample lens exists
 *   - 2 (Master)     — reachable iff qa lens exists (the chained generation
 *     also bumps this to 2 optimistically so the user lands on Step 3 while
 *     the backend runs)
 *
 * Exported for the test suite.
 */
export function computeMaxStepReached(args: {
  sampleLens: LensVersionLite | null
  qaLens: LensVersionLite | null
  interview: ClientInterview | null
}): number {
  if (!args.sampleLens) return 0
  let reached = 1
  if (args.qaLens) reached = 2
  return reached
}

export function PipelineStepper(props: PipelineStepperProps) {
  const router = useRouter()
  const maxStepReachedFromData = computeMaxStepReached({
    sampleLens: props.sampleLens,
    qaLens: props.qaLens,
    interview: props.interview,
  })

  // The chained generation optimistically advances the user to the master
  // step before qaLens is even persisted — so we OR the data-derived max
  // with a state flag.
  const [optimisticMasterReached, setOptimisticMasterReached] = useState(false)
  const maxStepReached = Math.max(
    maxStepReachedFromData,
    optimisticMasterReached ? 2 : 0
  )

  const [currentStepIndex, setCurrentStepIndex] = useState(maxStepReached)
  const [houseLensGenerationState, setHouseLensGenerationState] =
    useState<HouseLensGenerationState>('idle')
  const [houseLensError, setHouseLensError] = useState<string | null>(null)

  // Track the in-flight AbortController for the chained generation so an
  // unmount can cancel the fetch chain cleanly. Calling `abort()` resolves
  // each fetch's promise with an `AbortError`, which we surface as a silent
  // reset to `idle` (no toast — the user has navigated away).
  const chainAbortRef = useRef<AbortController | null>(null)
  useEffect(() => {
    return () => {
      chainAbortRef.current?.abort()
    }
  }, [])

  const refresh = () => {
    router.refresh()
  }

  const stepIndexById = (id: string) =>
    PIPELINE_STEPS.findIndex(s => s.id === id)

  /**
   * Chained generation orchestration (R18, AE6).
   *
   * Called by `<InterviewStep>` after it has persisted the latest answers.
   * Runs qa-lens-generate, then master-lens-generate, advancing the user to
   * Step 3 optimistically so they see in-progress UI rather than a frozen
   * Generate button.
   */
  async function handleGenerateHouseLens() {
    setHouseLensError(null)
    setOptimisticMasterReached(true)
    setCurrentStepIndex(stepIndexById('master'))

    // Cancel any previous in-flight chain before starting a new one. The
    // unmount cleanup (registered above) re-uses the same ref.
    chainAbortRef.current?.abort()
    const controller = new AbortController()
    chainAbortRef.current = controller
    const { signal } = controller

    // ─── Phase 1: Q&A Lens generation ───
    setHouseLensGenerationState('qa_running')
    try {
      const qaRes = await fetch(
        `/api/clients/${props.workspaceId}/interview/generate-qa-lens`,
        { method: 'POST', signal }
      )
      if (!qaRes.ok) {
        const body = (await qaRes.json().catch(() => ({}))) as {
          error?: string
        }
        throw new Error(
          body?.error ?? `Q&A Lens generation failed (${qaRes.status})`
        )
      }
    } catch (err) {
      if (signal.aborted || (err as Error).name === 'AbortError') {
        // Component unmounted (or a new chain pre-empted this one) — silently
        // reset state and bail. No toast: the user has navigated away.
        setHouseLensGenerationState('idle')
        return
      }
      const msg = (err as Error).message || 'Q&A Lens generation failed'
      setHouseLensError(msg)
      setHouseLensGenerationState('failed')
      toast.error(msg)
      return
    }

    // Refresh Server-Component data so qaLens prop populates.
    refresh()

    // ─── Phase 2: Master Lens generation ───
    setHouseLensGenerationState('master_running')
    try {
      const masterRes = await fetch(
        `/api/clients/${props.workspaceId}/master-lens/generate`,
        { method: 'POST', signal }
      )
      if (!masterRes.ok) {
        const body = (await masterRes.json().catch(() => ({}))) as {
          error?: string
        }
        throw new Error(
          body?.error ?? `Master Lens generation failed (${masterRes.status})`
        )
      }
    } catch (err) {
      if (signal.aborted || (err as Error).name === 'AbortError') {
        setHouseLensGenerationState('idle')
        return
      }
      const msg = (err as Error).message || 'Master Lens generation failed'
      setHouseLensError(msg)
      setHouseLensGenerationState('failed')
      toast.error(msg)
      return
    }

    refresh()
    setHouseLensGenerationState('idle')
    toast.success(`House Lens generated for ${props.workspaceName}`)
  }

  function handleRetryHouseLens() {
    handleGenerateHouseLens().catch(err => {
      toast.error((err as Error).message || 'Retry failed')
    })
  }

  const renderContent = (stepId: string) => {
    if (stepId === 'sample') {
      return (
        <SampleStep
          workspaceId={props.workspaceId}
          workspaceName={props.workspaceName}
          currentLens={props.sampleLens}
          initialSampleInputs={props.initialSampleInputs}
          onLensUpdated={refresh}
          onContinueToInterview={() => {
            setCurrentStepIndex(stepIndexById('interview'))
          }}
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
          onGenerateHouseLens={() => {
            handleGenerateHouseLens().catch(err => {
              toast.error((err as Error).message || 'Generation failed')
            })
          }}
          isGeneratingHouseLens={
            houseLensGenerationState === 'qa_running' ||
            houseLensGenerationState === 'master_running'
          }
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
          houseLensGenerationState={houseLensGenerationState}
          houseLensError={houseLensError}
          onRetryHouseLens={handleRetryHouseLens}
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
