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
import type { LensVersionLite } from '@/lib/clients/lens-types'

/**
 * House Lens pipeline stepper.
 *
 * Steps surfaced to the AM — all three of them, and all onboarding requires (R36):
 *   1. Sample Lens
 *   2. Interview
 *   3. Master Lens
 *
 * The Editorial Guideline is NOT a step here. R36 moved it out of this array into an unnumbered
 * section owned by `OnboardingFlow`, because under KD13 it is optional post-launch configuration
 * a client may never approve — numbered, it made every finished client read as 3-of-4 done
 * forever. See the R36 note under `PIPELINE_STEPS`.
 *
 * The Q&A Lens (formerly step 3) stays hidden under the R29 reactivation guarantee — it is an
 * intermediate artifact the chained generation produces on its way to the Master Lens, not
 * something the AM needs a panel for.
 *
 * When the AM clicks "Generate House Lens" in Step 2, this stepper HANDS THE CHAIN TO THE SERVER
 * (ENG-421 U2) and optimistically advances the user to Step 3.
 *
 * It used to run the chain itself: two fetches, `qa-lens-generate` then `master-lens-generate`,
 * with an AbortController wired to unmount. That meant closing the tab aborted a generation the
 * client had already paid three minutes of frontier-model time for, and nothing anywhere recorded
 * that it had been attempted. The work now runs in `onboardingLensChainWorkflow`; this component
 * only starts it and watches for the result to appear.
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

/**
 * R36 removed the fourth entry, `guideline`.
 *
 * Under KD13 the Editorial Guideline is optional post-launch configuration, not a step of
 * onboarding: a workspace goes live when its Master Lens reaches Definitive (R15), and a client may
 * never approve a guideline at all. Leaving it numbered meant every finished client's onboarding
 * read as 3-of-4 done, permanently.
 *
 * It still RENDERS — `OnboardingFlow` mounts `EditorialGuidelineStep` in its own unnumbered section,
 * which also owns the optimistic-Definitive latch both surfaces need.
 *
 * `computeMaxStepReached` deliberately still returns up to 3 (see its doc): it answers "how far has
 * this client got", and 3 means all three steps are done. Anything deriving a step INDEX from it
 * must clamp — see `currentStepIndex` below.
 */

export type HouseLensGenerationState =
  | 'idle'
  /** The request that HANDS the chain to the server. Milliseconds, not minutes. */
  | 'enqueuing'
  /** The server is generating. This tab is a spectator; closing it changes nothing. */
  | 'running'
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
  // NOT read by this component. R36 moved `EditorialGuidelineStep` out to `OnboardingFlow`, which
  // reads these six off the same object and passes them to the guideline itself. They stay on this
  // interface only because `OnboardingFlowProps.pipeline` is derived from it; relocating them onto
  // their own `guideline` prop is a follow-up, not part of R36.
  currentGuidelineVersion: EditorialGuidelineVersion | null
  guidelineVersions: EditorialGuidelineVersion[]
  /** Called when the master step reports a promotion. Sets the ENG-122 latch the PARENT owns. */
  onOptimisticDefinitive: (next: {
    promotedVersionId: string
    propVersionIdAtPromotion: string | null
  }) => void
  /**
   * Definitive-ness as the parent has already RESOLVED it — the server flag OR'd with the ENG-122
   * optimistic latch. R36 deliberately gives this component ONE input and no rule of its own: the
   * latch and the predicate derived from it both live in `OnboardingFlow`, so the guideline and the
   * master card cannot hold separate beliefs about one promotion. That divergence is the drift
   * ENG-122 already paid for. Do not re-derive it here.
   */
  masterLensDefinitiveSet: boolean
  masterLensDefinitiveAt: string | null
  sampleInputsUpdatedAt: string | null
  currentUserId: string
  currentUserDisplayName: string
}

/**
 * Compute the highest step index the AM can reach.
 *   - 0 (Sample)     — always reachable
 *   - 1 (Interview)  — reachable iff a sample lens exists
 *   - 2 (Master)     — reachable iff a qa lens exists (the chained generation also bumps
 *     this to 2 optimistically, so the user lands on Master while the backend runs)
 *   - 3 (all done)   — a master lens exists, so every numbered step has been completed.
 *
 * NOTE the range is 0..3 while `PIPELINE_STEPS` now holds THREE entries (R36). That is deliberate
 * and the return values are unchanged, so the existing tests still pin them: this answers "how far
 * has this client got", and 3 is the terminal "finished" answer rather than an index. Every caller
 * deriving a step INDEX from it must clamp to `PIPELINE_STEPS.length - 1`.
 *
 * Exported for the test suite.
 */
export function computeMaxStepReached(args: {
  sampleLens: LensVersionLite | null
  qaLens: LensVersionLite | null
  masterLens?: LensVersionLite | null
  interview: ClientInterview | null
}): number {
  if (!args.sampleLens) return 0
  let reached = 1
  if (args.qaLens) reached = 2
  if (args.masterLens) reached = 3
  return reached
}

export function PipelineStepper(props: PipelineStepperProps) {
  const router = useRouter()
  const maxStepReachedFromData = computeMaxStepReached({
    sampleLens: props.sampleLens,
    qaLens: props.qaLens,
    masterLens: props.masterLens,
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

  /**
   * R36: the ENG-122 optimistic-Definitive latch, AND the predicate derived from it, both live in
   * `OnboardingFlow` now. This component reports a promotion upward through
   * `onOptimisticDefinitive` and reads the resolved answer back down as `masterLensDefinitiveSet`.
   *
   * It owns neither half on purpose. The guideline surface — the latch's other consumer — moved out
   * of this component, so a copy of the state OR of the rule kept here would give the two surfaces
   * separate beliefs about one promotion. That is precisely the drift ENG-122 already paid for.
   * The rationale for the latch's shape (a version id rather than a boolean, and why it clears only
   * on positive evidence) lives with the state, in `OnboardingFlow`.
   */
  const { onOptimisticDefinitive } = props

  // CLAMPED. `maxStepReached` returns 3 for a client who has finished all three steps, but the
  // array now holds three entries, so index 3 selects nothing: `WizardAccordion` renders a step's
  // content only while ACTIVE and its summary only while COMPLETED-and-inactive, so an out-of-range
  // current index leaves every step neither — a blank card. Same failure U9a's defect #3 found from
  // the other direction.
  const [currentStepIndex, setCurrentStepIndex] = useState(() =>
    Math.min(maxStepReached, PIPELINE_STEPS.length - 1),
  )
  const [houseLensGenerationState, setHouseLensGenerationState] =
    useState<HouseLensGenerationState>('idle')
  const [houseLensError, setHouseLensError] = useState<string | null>(null)

  /**
   * The version id the Master Lens panel was showing when the chain was handed off.
   *
   * The server does the work now, so "finished" is not a promise resolving — it is a NEW master
   * version appearing in the props. Comparing against the id at hand-off, rather than against
   * null, keeps a re-generate honest: a client who already had a lens still gets a running state
   * that ends only when the lens actually changes.
   */
  const versionAtHandoffRef = useRef<string | null>(null)

  const refresh = () => {
    router.refresh()
  }

  // While the server chain is running, pull the server components again on the same 8s cadence the
  // rest of this codebase polls long-running work on. No websocket, no optimistic "done".
  useEffect(() => {
    if (houseLensGenerationState !== 'running') return
    const timer = setInterval(() => router.refresh(), 8_000)
    return () => clearInterval(timer)
  }, [houseLensGenerationState, router])

  // The result arrived. Nothing here fabricates completion — the new version id IS the evidence.
  useEffect(() => {
    if (houseLensGenerationState !== 'running') return
    const current = props.masterLens?.versionId ?? null
    if (current && current !== versionAtHandoffRef.current) {
      setHouseLensGenerationState('idle')
      toast.success(`House Lens generated for ${props.workspaceName}`)
    }
  }, [houseLensGenerationState, props.masterLens?.versionId, props.workspaceName])

  const stepIndexById = (id: string) =>
    PIPELINE_STEPS.findIndex(s => s.id === id)

  /**
   * Hand the chain to the server (R11).
   *
   * Called by `<InterviewStep>` after it has persisted the latest answers — which is why no
   * answers are sent here. This component's copy of the interview is one render behind that save,
   * and posting it back would overwrite the values the operator just wrote.
   */
  async function handleGenerateHouseLens() {
    const interviewId = props.interview?.id
    if (!interviewId) {
      const msg = 'No interview to generate from yet.'
      setHouseLensError(msg)
      setHouseLensGenerationState('failed')
      toast.error(msg)
      return
    }

    setHouseLensError(null)
    setOptimisticMasterReached(true)
    setCurrentStepIndex(stepIndexById('master'))
    versionAtHandoffRef.current = props.masterLens?.versionId ?? null
    setHouseLensGenerationState('enqueuing')

    try {
      const res = await fetch(
        `/api/clients/${props.workspaceId}/interview/confirm-extraction`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ interview_id: interviewId }),
        }
      )
      const body = (await res.json().catch(() => ({}))) as {
        error?: string
        chain_started?: boolean
      }
      if (!res.ok) {
        throw new Error(body?.error ?? `Could not start generation (${res.status})`)
      }
      if (body.chain_started === false) {
        // An honest refusal beats a spinner: the job was never accepted, so nothing is coming.
        throw new Error(
          'The generation service did not accept the job. Nothing has been lost — try again.'
        )
      }
      setHouseLensGenerationState('running')
      refresh()
    } catch (err) {
      const msg = (err as Error).message || 'Could not start generation'
      setHouseLensError(msg)
      setHouseLensGenerationState('failed')
      toast.error(msg)
    }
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
            houseLensGenerationState === 'enqueuing' ||
            houseLensGenerationState === 'running'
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
          masterLensDefinitiveSet={props.masterLensDefinitiveSet}
          onMasterUpdated={refresh}
          onDefinitivePromoted={versionId => {
            onOptimisticDefinitive({
              promotedVersionId: versionId,
              propVersionIdAtPromotion: props.masterLens?.versionId ?? null,
            })
            // R36: NO step advance. `stepIndexById('guideline')` now returns -1, which would select
            // no step and blank the card. There is nowhere to advance to — promotion is the end of
            // the numbered sequence, and the completion banner above the stepper is what says so.
          }}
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
