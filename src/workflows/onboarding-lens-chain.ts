import { z } from 'zod'

import { createServiceClient } from '@/lib/supabase/service'
import { generateSampleLensForClient } from '@/lib/clients/sample-lens-generator'
import { generateInterviewQuestions } from '@/lib/clients/interview-question-generator'
import { generateQaLensForClient } from '@/lib/clients/qa-lens-generator'
import { generateMasterLensForClient } from '@/lib/clients/master-lens-generator'
import { getCurrentLensVersion } from '@/lib/clients/lens-persistence'
import { getCurrentInterview } from '@/lib/clients/interview-persistence'
import { enqueueLensReview } from '@/lib/clients/enqueue-lens-review'
import { enqueueGuidelineRegen } from '@/lib/clients/enqueue-guideline-regen'
import {
  completeChainStep,
  failChainStep,
  markChainStepNeedsInput,
  startChainStep,
  type OnboardingChainStep,
} from '@/lib/clients/onboarding-chain-runs'
import { listInterviewSections } from '@/lib/clients/interview-sections'
import { resolvePublisherDisplayName } from '@/lib/clients/publisher-display-name'

/**
 * ENG-421 U2 (R10, R11, R29; KTD1) — the onboarding generation chain, off the browser's clock.
 *
 * ─── Why this exists ───
 *
 * The chain used to live in `PipelineStepper`: the operator clicked once and a React component
 * ran `generate-qa-lens` then `master-lens/generate` with an AbortController wired to unmount.
 * Closing the tab aborted the fetch, and a Master Lens the client had already paid three minutes
 * of frontier-model time for simply never arrived — with nothing anywhere recording that it had
 * been attempted. R7 and R11 cannot be built on that.
 *
 * ─── The shape ───
 *
 * Two entry stages, because the chain has one human in the middle of it by design (R7):
 *
 *   `sample_lens`         intake submit → sample voice → interview questions
 *   ── the operator holds the interview call and pastes the transcript ──
 *   `master_lens`         extraction confirmed → Q&A lens → Master Lens → the rulebook built
 *                         from it (R14), so the board can complete and the receipt can render
 *
 * Every step re-reads its inputs by id rather than receiving them in the workflow input. A
 * workflow input is serialised and stored per run, and a lens document is large; more importantly
 * the step should act on the row as it exists when the step actually starts, not on a snapshot
 * taken when the operator clicked.
 *
 * ─── What it deliberately does NOT do ───
 *
 * It does not promote. Generating the Master Lens used to take the workspace live as a side
 * effect (the `notLiveYet` branch in `master-lens/generate`); R29 and KTD3 move that to the
 * receipt, so a workspace opens because a human reviewed it, not because a robot finished.
 *
 * Nothing here throws onward. A failed chain is a board row that says `failed` with a plain
 * message and a retry — which is the whole point of the run rows.
 */

const onboardingChainInputSchema = z.strictObject({
  workspaceId: z.string().uuid(),
  /** The staff member whose action started this. Attribution on the run row, and the lens author. */
  actorUserId: z.string().uuid(),
  stage: z.enum(['sample_lens', 'interview_questions', 'master_lens']),
})

export type OnboardingLensChainInput = z.infer<typeof onboardingChainInputSchema>

interface WorkspaceMetadata {
  name: string
  editorial_owner_name: string | null
  interview_date: string | null
  primary_beats: string[] | null
  next_refresh_due: string | null
  am_user_id: string | null
  sample_inputs: string[] | null
}

async function loadWorkspace(
  client: Awaited<ReturnType<typeof createServiceClient>>,
  workspaceId: string,
): Promise<WorkspaceMetadata | null> {
  const { data, error } = await client
    .from('client_workspaces')
    .select('name, editorial_owner_name, interview_date, primary_beats, next_refresh_due, am_user_id, sample_inputs')
    .eq('id', workspaceId)
    .is('archived_at', null)
    .maybeSingle()

  if (error || !data) return null
  return data as WorkspaceMetadata
}

/**
 * Run one step under its run row.
 *
 * `work` returns the outcome the board should show. Anything that throws becomes a retryable
 * `failed` row — the step is over, but the operator can press retry and nothing is silently lost.
 */
async function runStep(
  client: Awaited<ReturnType<typeof createServiceClient>>,
  params: {
    workspaceId: string
    step: OnboardingChainStep
    dedupeKey: string
    actorUserId: string
  },
  work: () => Promise<
    | { outcome: 'completed' }
    | { outcome: 'failed'; reason: string }
    | { outcome: 'needs_input'; detail: string }
  >,
): Promise<'completed' | 'skipped' | 'stopped'> {
  const started = await startChainStep(client, {
    workspaceId: params.workspaceId,
    step: params.step,
    dedupeKey: params.dedupeKey,
    startedByUserId: params.actorUserId,
  })

  if (started.state === 'already_completed') return 'skipped'
  if (started.state === 'already_running') return 'stopped'
  if (started.state === 'error') {
    console.error('[onboarding-chain] could not open a run row', {
      workspaceId: params.workspaceId,
      step: params.step,
      error: started.message,
    })
    return 'stopped'
  }

  try {
    const result = await work()
    if (result.outcome === 'completed') {
      await completeChainStep(client, started.runId)
      return 'completed'
    }
    if (result.outcome === 'needs_input') {
      await markChainStepNeedsInput(client, started.runId, result.detail)
      return 'stopped'
    }
    await failChainStep(client, started.runId, result.reason)
    return 'stopped'
  } catch (err) {
    await failChainStep(client, started.runId, err instanceof Error ? err.message : String(err))
    return 'stopped'
  }
}

async function sampleVoiceStep(input: OnboardingLensChainInput): Promise<boolean> {
  'use step'
  const client = await createServiceClient()
  const workspace = await loadWorkspace(client, input.workspaceId)
  if (!workspace) return false

  const state = await runStep(
    client,
    {
      workspaceId: input.workspaceId,
      step: 'sample_lens',
      // One automatic sample voice per onboarding. Regenerating on purpose goes through the
      // route, which is an operator decision rather than a chain replay.
      dedupeKey: 'intake',
      actorUserId: input.actorUserId,
    },
    async () => {
      const result = await generateSampleLensForClient({
        client,
        workspaceId: input.workspaceId,
        workspaceName: workspace.name,
        userId: input.actorUserId,
        samples: workspace.sample_inputs ?? [],
      })
      if (result.ok) return { outcome: 'completed' as const }

      // 400 = the intake's own bar was not met, and no retry of ours changes that.
      if (result.status === 400) {
        return {
          outcome: 'needs_input' as const,
          detail: result.body.error,
        }
      }
      return { outcome: 'failed' as const, reason: result.body.detail ?? result.body.error }
    },
  )

  // `skipped` counts as success: the sample voice already exists, so questions should still run.
  return state !== 'stopped'
}

async function interviewQuestionsStep(input: OnboardingLensChainInput): Promise<void> {
  'use step'
  const client = await createServiceClient()
  const workspace = await loadWorkspace(client, input.workspaceId)
  if (!workspace) return

  // R10: the question set belongs to the Sample Lens version it was written from. Keyed on that
  // version id, a regenerated sample voice legitimately re-runs the questions while a replay of
  // the same chain does not.
  const sample = await getCurrentLensVersion(client, {
    workspaceId: input.workspaceId,
    lensType: 'sample',
  })
  if (!sample) return

  await runStep(
    client,
    {
      workspaceId: input.workspaceId,
      step: 'interview_questions',
      dedupeKey: `sample_version:${sample.versionId}`,
      actorUserId: input.actorUserId,
    },
    async () => {
      const result = await generateInterviewQuestions(client, {
        workspaceId: input.workspaceId,
        workspaceName: workspace.name,
        amUserId: input.actorUserId,
        clientMetadata: {
          publication_name: workspace.name,
          editorial_owner_name: workspace.editorial_owner_name ?? null,
          primary_beats: workspace.primary_beats ?? [],
        },
      })

      if (result.status === 'ok') return { outcome: 'completed' as const }
      if (result.status === 'no_sample_lens') {
        return { outcome: 'failed' as const, reason: 'The sample voice was not ready in time.' }
      }
      if (result.status === 'document_too_long') {
        // Permanent for this document — a human shortens the lens. A retry button here would
        // spend the operator's afternoon proving the same refusal (R8).
        return {
          outcome: 'needs_input' as const,
          detail:
            `The sample voice document is ${result.actualChars} characters, over its ` +
            `${result.maxChars}-character budget. Shorten it, then run the questions again.`,
        }
      }
      return { outcome: 'failed' as const, reason: result.message }
    },
  )
}

async function qaLensStep(input: OnboardingLensChainInput): Promise<boolean> {
  'use step'
  const client = await createServiceClient()
  const workspace = await loadWorkspace(client, input.workspaceId)
  if (!workspace) return false

  const interview = await getCurrentInterview(client, input.workspaceId)
  if (!interview) return false

  const state = await runStep(
    client,
    {
      workspaceId: input.workspaceId,
      step: 'qa_lens',
      dedupeKey: `interview:${interview.id}`,
      actorUserId: input.actorUserId,
    },
    async () => {
      const result = await generateQaLensForClient(client, {
        workspaceId: input.workspaceId,
        workspaceName: workspace.name,
        createdByUserId: input.actorUserId,
        clientMetadata: {
          publication_name: workspace.name,
          editorial_owner_name: workspace.editorial_owner_name ?? null,
          primary_beats: workspace.primary_beats ?? [],
        },
      })

      if (result.status === 'ok') return { outcome: 'completed' as const }
      if (result.status === 'no_interview') {
        return { outcome: 'failed' as const, reason: 'No interview is in progress for this client.' }
      }
      if (result.status === 'incomplete_answers') {
        // AE9. The extraction filled some sections and not others; retrying the same extraction
        // produces the same gaps, so this names them and waits for a human.
        return {
          outcome: 'needs_input' as const,
          detail: `The interview is missing an answer for ${listInterviewSections(result.missing)}.`,
        }
      }
      if (result.status === 'validation_error') {
        return {
          outcome: 'needs_input' as const,
          detail: `The generated Q&A voice was missing ${listInterviewSections(result.missing)}.`,
        }
      }
      return { outcome: 'failed' as const, reason: result.message }
    },
  )

  return state !== 'stopped'
}

async function masterLensStep(input: OnboardingLensChainInput): Promise<void> {
  'use step'
  const client = await createServiceClient()
  const workspace = await loadWorkspace(client, input.workspaceId)
  if (!workspace) return

  const interview = await getCurrentInterview(client, input.workspaceId)
  if (!interview) return

  const captured = (interview.captured_answers ?? {}) as Record<string, unknown>
  const sampleCount = typeof captured.sample_count === 'number' ? captured.sample_count : 0

  // The route this step replaced resolved the account manager's display name and rendered it in the
  // lens's metadata footer. Hardcoding null here silently dropped that attribution from every
  // chain-generated lens — which, now that the chain is the primary path, is every lens.
  const amName = workspace.am_user_id
    ? await resolvePublisherDisplayName(client, workspace.am_user_id)
    : null

  await runStep(
    client,
    {
      workspaceId: input.workspaceId,
      step: 'master_lens',
      dedupeKey: `interview:${interview.id}`,
      actorUserId: input.actorUserId,
    },
    async () => {
      const result = await generateMasterLensForClient(client, {
        workspaceId: input.workspaceId,
        workspaceName: workspace.name,
        createdByUserId: input.actorUserId,
        clientMetadata: {
          publication_name: workspace.name,
          editorial_owner_name: workspace.editorial_owner_name ?? null,
          interview_date: workspace.interview_date ?? null,
          am_name: amName,
          sample_count: sampleCount,
          primary_beats: workspace.primary_beats ?? [],
          next_refresh_due: workspace.next_refresh_due ?? null,
        },
      })

      if (result.status !== 'ok') {
        if (result.status === 'no_sample_lens' || result.status === 'no_qa_lens') {
          return { outcome: 'failed' as const, reason: 'An earlier step has not finished yet.' }
        }
        if (result.status === 'validation_error') {
          return {
            outcome: 'needs_input' as const,
            detail: `The generated voice was missing ${listInterviewSections(result.missing)}.`,
          }
        }
        return { outcome: 'failed' as const, reason: result.message }
      }

      // R29 / KTD3: NO promotion here. The receipt owns go-live.
      //
      // ─── ENG-477: and NO review here either ───
      //
      // This used to fire an advisory review on every first generation, on the reasoning that a
      // contradiction is cheapest to fix early. In practice it put a review screen in front of the
      // operator before they had touched anything, asking them to adjudicate a document they had
      // just been handed — and it came back on every page refresh, because the run row persists.
      // Reported from a live run-through: "why does the lens review screen come up again? I did not
      // make any changes to the lens."
      //
      // The review's purpose is to catch contradictions. When the lens is freshly generated, that
      // belongs INSIDE generation — the first version an operator sees should already be coherent,
      // not coherent-pending-a-review-they-must-dismiss. A review is now what happens when a HUMAN
      // has edited the lens and asks for one, which is the only case where the document contains
      // something the generator has not already checked.
      //
      // See `LensReviewCard`'s explicit Review control and `master-lens/[lensId]/save`.

      // ─── R14: the rulebook is built from the FIRST Master Lens, not only from later saves ───
      //
      // Without this the happy path dead-ends. R14 says the guideline generates automatically
      // "after the first master lens save", and during onboarding there is no save — the chain
      // GENERATES the lens. So `guideline_regen_runs` stayed empty, the board's rulebook row sat at
      // `queued` forever, `complete` never became true, the receipt never rendered, and the receipt
      // is the only thing that takes a workspace live. A fresh client could not be onboarded at all.
      //
      // `savedFromLiveWorkspace: false` is a statement of fact, not a default: this branch only
      // runs during onboarding, and a workspace that is not live must not be promoted by a
      // regeneration (R29). The receipt promotes.
      await enqueueGuidelineRegen({
        workspaceId: input.workspaceId,
        lensId: result.lensId,
        versionId: result.versionId,
        savedByUserId: input.actorUserId,
        savedFromLiveWorkspace: false,
      })

      return { outcome: 'completed' as const }
    },
  )
}

export async function onboardingLensChainWorkflow(input: OnboardingLensChainInput): Promise<void> {
  'use workflow'
  const parsed = onboardingChainInputSchema.parse(input)

  if (parsed.stage === 'sample_lens') {
    const sampleReady = await sampleVoiceStep(parsed)
    // R10: questions follow the sample voice with no button in between — but only when the voice
    // actually landed. Questions written from a lens that failed to generate would be generic.
    if (sampleReady) await interviewQuestionsStep(parsed)
    return
  }

  // The sample-lens ROUTE (a deliberate operator regeneration) enters here: the voice already
  // exists, so only the questions are owed.
  if (parsed.stage === 'interview_questions') {
    await interviewQuestionsStep(parsed)
    return
  }

  const qaReady = await qaLensStep(parsed)
  if (qaReady) await masterLensStep(parsed)
}
