'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { WizardAccordion, type WizardStep } from '@/components/ui/wizard-accordion'
import { SampleStep } from './SampleStep'
import { InterviewStep } from './InterviewStep'
import { MasterLensStep } from './MasterLensStep'
import { EditorialGuidelineStep } from './EditorialGuidelineStep'
import type {
  ClientInterview,
  EditorialGuidelineVersion,
} from '@/types/database'
import type { LensVersionLite } from '@/lib/clients/lens-types'

/**
 * House Lens pipeline stepper.
 *
 * Steps surfaced to the AM:
 *   1. Sample Lens
 *   2. Interview
 *   3. Master Lens
 *   4. Editorial Guideline  <- reactivated
 *
 * The Editorial Guideline was hidden behind this array while its components, API routes and
 * DB paths stayed live (the R29 reactivation guarantee). It is the comprehensive brand
 * document the whole client pipeline exists to produce — 19 section descriptors in code, a
 * 7-value status marker with a pure transition table, a two-counter version model, and a CAS
 * approve — all built, all tested, and reachable by nobody. The guarantee held exactly as
 * written: appending the entry and its `renderContent` branch was the whole change.
 *
 * The Q&A Lens (formerly step 3) remains hidden under the same guarantee — it is an
 * intermediate artifact the chained generation produces on its way to the Master Lens, not
 * something the AM needs a panel for.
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
  // These feed `EditorialGuidelineStep` (step 4). They were reserved, unused, for exactly
  // this — the reactivation cost one array entry and one render branch.
  currentGuidelineVersion: EditorialGuidelineVersion | null
  guidelineVersions: EditorialGuidelineVersion[]
  /**
   * The ENG-122 optimistic-Definitive latch, LIFTED to `OnboardingFlow` by R36.
   *
   * Owned by the parent because the guideline surface — the latch's other consumer — moved out of
   * this component. `null` means no promotion has been reported this session; the parent clears it
   * on positive evidence, never on absence.
   */
  optimisticDefinitive: {
    promotedVersionId: string
    propVersionIdAtPromotion: string | null
  } | null
  /** Called when the master step reports a promotion. Sets the latch the parent owns. */
  onOptimisticDefinitive: (next: {
    promotedVersionId: string
    propVersionIdAtPromotion: string | null
  }) => void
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
   * Same shape, one step later: the Definitive promotion persists server-side
   * before the route answers, but `masterLensDefinitiveSet` is a server prop and
   * does not update until the RSC refetch lands. Advancing to the guideline step
   * on that stale prop would drop the AM on the "Editorial guideline locked"
   * panel — strictly worse than not advancing at all — so the unlock and the
   * advance move together, and the OR below lets the real prop supersede this
   * flag without a flicker back to locked.
   *
   * We latch the promoted VERSION ID rather than a boolean so the flag expires on
   * its own. A bare boolean is never cleared, so after promote → "Re-generate
   * Master Lens" the new draft is genuinely not Definitive (the server prop goes
   * back to false) while the stale `true` keeps step 4 unlocked — and the generate
   * route then hard-fails that request, because it re-checks `is_definitive` server
   * side (`editorial-guideline/generate/route.ts`). Comparing against the current
   * `versionId` self-clears on exactly that transition, while surviving the RSC
   * refetch after a promotion (same version, new object).
   *
   * This is also the single source of truth for step 3's own badge: it lives here,
   * on a component that does NOT unmount when the stepper advances, rather than
   * inside `MasterLensStep`, which does.
   *
   * `maxStepReached` deliberately needs no companion change: `computeMaxStepReached`
   * already returns 3 once a master lens exists (reachability keys off existence,
   * not promotion — see its doc comment), so step 4 is navigable either way. Only
   * the CURRENT index and the LOCK state move here.
   */
  // R36: the latch is now OWNED BY `OnboardingFlow` and passed in, because the guideline surface —
  // its other consumer — no longer lives inside this component. The state had to move to their
  // nearest common parent; leaving a copy here would give the two surfaces separate beliefs about
  // the same promotion, which is precisely the drift ENG-122 already paid for once.
  const { optimisticDefinitive, onOptimisticDefinitive } = props

  // The latch clears only on POSITIVE evidence that a different version is now
  // current. Both escape hatches below matter, and both are lag, not staleness we
  // can ignore:
  //   - `masterLens == null`: the window after a chained generation, where the
  //     server has not told us about the version we just promoted.
  //   - `propVersionIdAtPromotion`: the master step's local `displayed` can LEAD the
  //     props (re-generate, then promote before the refetch lands). Seeing that same
  //     old id come back is not evidence of supersession — it is the lag we already
  //     knew about. Clearing on it would drop the AM on the "guideline locked" panel
  //     at the exact moment we advance them there.
  const definitiveSet =
    props.masterLensDefinitiveSet ||
    (optimisticDefinitive !== null &&
      (props.masterLens == null ||
        props.masterLens.versionId === optimisticDefinitive.promotedVersionId ||
        props.masterLens.versionId ===
          optimisticDefinitive.propVersionIdAtPromotion))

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
          masterLensDefinitiveSet={definitiveSet}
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
