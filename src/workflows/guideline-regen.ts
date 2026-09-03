import { z } from 'zod'

import { createServiceClient } from '@/lib/supabase/service'
import { getCurrentLensVersion, getMasterLensMarkdown } from '@/lib/clients/lens-persistence'
import { resolveApprovedLensVersion } from '@/lib/lens/approved-lens'
import { regenerateEditorialGuideline } from '@/lib/clients/guideline-regeneration'
import { closeRegenRunAndClaimRerun, startRegenRun } from '@/lib/clients/guideline-regen-runs'
import {
  markMasterDefinitive,
  WORKSPACE_UNLOCK_FAILURE_KIND,
} from '@/lib/clients/master-lens-definitive'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'

/**
 * ENG-421 U3 (R12, R13, R14, R24; KTD2, KTD4, KTD5) — everything a Master Lens save owes.
 *
 * ─── The order is the contract ───
 *
 *   1. promote the saved version, IF the workspace was already live
 *   2. regenerate the editorial guideline from that exact version
 *   3. enqueue the advisory lens review
 *
 * Promotion first, because the writer reads the promoted lens. A rulebook regenerated from a
 * version the writer is not using describes a voice nobody is writing in — so if promotion fails,
 * this stops loudly and regenerates nothing.
 *
 * ─── Why it seeds from `versionId` and not from the resolver ───
 *
 * `resolveApprovedLensVersion` serves the promoted row independent of currency, which is right for
 * the generate ROUTE and wrong here: between a save and this workflow, the promoted row may still
 * be the previous version, and seeding from it would rebuild the rulebook from the lens the
 * operator just edited AWAY from. The enqueue payload names the version, and that is what this
 * regenerates from.
 *
 * ─── Liveness travels in the payload, deliberately ───
 *
 * `savedFromLiveWorkspace` is read by the SAVE ROUTE, from its session snapshot, before anything
 * writes. It is not re-read here. Step 1 writes `onboarding_status`, so deciding whether to
 * promote by reading a column its own promotion sets would be asking a question whose answer the
 * asking had already changed — the shape of the unsatisfiable gate ENG-238 paid for. It also pins
 * the decision to the moment the operator saved: a workspace that goes live in between is promoted
 * by the receipt, which resolves the current version itself.
 *
 * ─── A burst of saves ───
 *
 * Editing six sections of a lens is six saves in a minute, and six workflows. Promotion is cheap
 * and per-save, so the writer always ends up on the newest voice. Regeneration is the 60-90 second
 * model call, so it coalesces on `guideline_regen_runs`' one-running index: the blocked runs set
 * `rerun_requested`, and the run in flight does exactly ONE more pass when it finishes — against
 * the CURRENT lens, not its own stale input, because the whole point of the trailing pass is to
 * catch the edits that arrived while it was busy.
 *
 * Nothing here throws onward. A regeneration that fails is a `failed` run row with a plain reason,
 * and the lens the operator saved is untouched either way.
 */

const guidelineRegenInputSchema = z.strictObject({
  workspaceId: z.string().uuid(),
  lensId: z.string().uuid(),
  /** The version that was just saved. What this regenerates from. */
  versionId: z.string().uuid(),
  /** The saving staff member — the promotion RPC's acting user, so the audit row has an author. */
  savedByUserId: z.string().uuid(),
  /** The workspace's liveness as the save route saw it, BEFORE any write. See the docblock. */
  savedFromLiveWorkspace: z.boolean(),
})

export type GuidelineRegenInput = z.infer<typeof guidelineRegenInputSchema>

type ServiceClient = Awaited<ReturnType<typeof createServiceClient>>

/**
 * How many trailing passes one workflow will make before handing the job to the next save's.
 *
 * A steady stream of saves would otherwise keep one workflow regenerating indefinitely. Three is
 * enough to settle an ordinary editing burst; past that the operator is still working, and the
 * save they are about to make brings its own workflow.
 */
const MAX_TRAILING_PASSES = 3

type PromotionOutcome = 'promoted' | 'not_applicable' | 'superseded' | 'failed'

/**
 * Promote the saved version, when the workspace was already live (R24 / KTD2).
 *
 * `stale` is NOT an incident. The RPC returns it when the target version is no longer current,
 * which is exactly what a second save a few seconds later produces: this workflow is holding a
 * superseded version and the newer save's own workflow owns the promotion, the regeneration and
 * the review. Alerting on it would page an operator every time they edit two sections in a row.
 */
async function promoteIfLive(
  client: ServiceClient,
  input: GuidelineRegenInput,
): Promise<PromotionOutcome> {
  if (!input.savedFromLiveWorkspace) return 'not_applicable'

  try {
    const promotion = await markMasterDefinitive(client, {
      workspaceId: input.workspaceId,
      lensId: input.lensId,
      targetVersionId: input.versionId,
      changedByUserId: input.savedByUserId,
    })
    if (promotion.status === 'ok' || promotion.status === 'already_definitive') return 'promoted'
    if (promotion.status === 'stale') {
      // ENG-481 round 2 — `stale` means only "this version is not the CURRENT row". Under the old
      // model that always meant a newer save had superseded this one, and that save owned the
      // follow-on work. On a live workspace it no longer does: a held draft sits above the
      // promoted version by design, and the two callers that promote before enqueuing
      // (`lens-draft-promotion.ts`, and the maintenance cron seeding from the definitive row)
      // hand us a version that is definitive AND not current. Aborting there left the rules stale
      // with nothing scheduled to rebuild them — the live save enqueues nothing now, so there is
      // no second owner to fall back on.
      //
      // So ask the question the status cannot answer: is this version the one the writer reads?
      // If it is, promotion is a no-op and the rebuild must still run. If it is not, a newer save
      // genuinely superseded us and its own workflow owns the work.
      const { data: row } = await client
        .from('lens_versions')
        .select('is_definitive')
        .eq('id', input.versionId)
        .maybeSingle()
      return (row as { is_definitive?: boolean | null } | null)?.is_definitive === true
        ? 'promoted'
        : 'superseded'
    }

    await reportOpsAlert(client, {
      kind: WORKSPACE_UNLOCK_FAILURE_KIND,
      dedupeKey: input.workspaceId,
      message:
        `A Master Lens save on a live workspace could not be promoted (${promotion.status}) — ` +
        `the rulebook was NOT regenerated, so the writer is still on the previous voice and rules.`,
      context: { workspaceId: input.workspaceId, lensId: input.lensId, versionId: input.versionId },
    }).catch(() => {})
    return 'failed'
  } catch (err) {
    await reportOpsAlert(client, {
      kind: WORKSPACE_UNLOCK_FAILURE_KIND,
      dedupeKey: input.workspaceId,
      message:
        `A Master Lens save on a live workspace threw during promotion — the rulebook was NOT ` +
        `regenerated: ${(err as Error).message}`,
      context: { workspaceId: input.workspaceId, lensId: input.lensId, versionId: input.versionId },
    }).catch(() => {})
    return 'failed'
  }
}

async function readLensMarkdown(client: ServiceClient, versionId: string): Promise<string | null> {
  // Re-read by id rather than carrying the markdown through the workflow input: a lens document is
  // large, workflow inputs are serialised and stored per run, and the id is the fact worth keeping.
  const { data, error } = await client
    .from('lens_versions')
    .select('lens_type, json_payload')
    .eq('id', versionId)
    .maybeSingle()

  if (error || !data) return null
  return getMasterLensMarkdown(data as { lens_type?: string | null; json_payload?: unknown })
}

interface WorkspaceMetadata {
  name: string
  am_user_id: string | null
  editorial_owner_name: string | null
  interview_date: string | null
  primary_beats: string[] | null
}

async function loadWorkspace(
  client: ServiceClient,
  workspaceId: string,
): Promise<WorkspaceMetadata | null> {
  const { data, error } = await client
    .from('client_workspaces')
    .select('name, am_user_id, editorial_owner_name, interview_date, primary_beats')
    .eq('id', workspaceId)
    .is('archived_at', null)
    .maybeSingle()

  if (error || !data) return null
  return data as WorkspaceMetadata
}

/**
 * One regeneration attempt under one run row.
 *
 * `fromCurrentVersion` is the trailing pass: it re-resolves the workspace's current Master Lens
 * instead of using this workflow's own input, because the edits that arrived during the first pass
 * are the entire reason a trailing pass exists.
 *
 * Returns whether a re-run was requested while this one was in flight.
 */
async function regenerateOnce(
  input: GuidelineRegenInput,
  options: { fromCurrentVersion: boolean },
): Promise<boolean> {
  'use step'
  const client = await createServiceClient()

  let versionId = input.versionId
  if (options.fromCurrentVersion) {
    if (input.savedFromLiveWorkspace) {
      // ENG-481 round 2 — on a live workspace the current version may be a draft held for review.
      // The trailing pass exists to pick up edits that landed mid-run, but a held draft is not
      // in force: rebuilding the rules from it would hand the writer rules for a voice it does
      // not read. Rebuild from the promoted version instead.
      const approved = await resolveApprovedLensVersion(client, input.lensId).catch(() => null)
      if (approved && approved.outcome === 'definitive') versionId = approved.version.id
    } else {
      const current = await getCurrentLensVersion(client, {
        workspaceId: input.workspaceId,
        lensType: 'master',
      })
      if (current) versionId = current.versionId
    }
  }

  const started = await startRegenRun(client, {
    workspaceId: input.workspaceId,
    lensVersionId: versionId,
    startedByUserId: input.savedByUserId,
  })
  if (started.state === 'coalesced') {
    // Another regeneration is in flight and has been told to go again. That run owns the trailing
    // pass; a second one here would be the duplicate the coalescing exists to prevent.
    return false
  }
  if (started.state === 'error') {
    console.error('[guideline-regen] could not open a run row', {
      workspaceId: input.workspaceId,
      error: started.message,
    })
    return false
  }

  let outcome: { status: 'completed' } | { status: 'failed'; failureReason: string }
  try {
    const markdown = await readLensMarkdown(client, versionId)
    const workspace = await loadWorkspace(client, input.workspaceId)
    if (!markdown || !workspace) {
      outcome = { status: 'failed', failureReason: 'The saved voice could not be read back.' }
    } else {
      const result = await regenerateEditorialGuideline(client, {
        workspaceId: input.workspaceId,
        masterLensMarkdown: markdown,
        createdByUserId: input.savedByUserId,
        clientMetadata: {
          name: workspace.name,
          am_user_id: workspace.am_user_id,
          editorial_owner_name: workspace.editorial_owner_name,
          interview_date: workspace.interview_date,
          primary_beats: workspace.primary_beats ?? [],
        },
        // KD4 / KTD5: voice prose is rewritten from the lens; a human's confirmed research —
        // which `brand_research_runs` does not store — survives.
        carryConfirmedResearch: true,
        trigger: 'lens_save',
      })

      outcome =
        result.status === 'ok'
          ? { status: 'completed' }
          : { status: 'failed', failureReason: regenFailureMessage(result) }
    }
  } catch (err) {
    outcome = { status: 'failed', failureReason: err instanceof Error ? err.message : String(err) }
  }

  const { rerunClaimed } = await closeRegenRunAndClaimRerun(client, started.runId, outcome)
  return rerunClaimed
}

function regenFailureMessage(
  result: Exclude<Awaited<ReturnType<typeof regenerateEditorialGuideline>>, { status: 'ok' }>,
): string {
  if (result.status === 'document_too_long') {
    return `The voice document is ${result.actualChars} characters, over its ${result.maxChars}-character budget.`
  }
  if (result.status === 'validation_error') {
    return validationFailureMessage(result)
  }
  return result.message
}

/**
 * Say which fields failed, and how — this string is the whole of what the operator gets.
 *
 * It used to report `missing.length` alone, and the validator fails on TWO independent counts:
 * fields that are absent, and fields present in the wrong SHAPE. A shape failure therefore
 * rendered as "missing 0 required field(s)" — a sentence that is true, useless, and reads like a
 * bug in the message rather than a real rejection. Observed live on a client blocked for an hour
 * across eight retries, each one reproducing the identical refusal with nothing on screen to say
 * what was wrong.
 *
 * So both counts are named, and each names its fields. The board renders this verbatim and
 * `guideline_regen_runs.failure_reason` is capped at 500 characters, hence the sample-and-count
 * rather than a full list: the first few keys are what an engineer greps for, and a message
 * truncated mid-key identifies nothing.
 */
function validationFailureMessage(result: {
  missing: string[]
  typeMismatches: { key: string; expected: string; got: string }[]
}): string {
  const parts: string[] = []

  if (result.missing.length > 0) {
    parts.push(`missing ${result.missing.length} required field(s): ${sample(result.missing)}`)
  }
  if (result.typeMismatches.length > 0) {
    parts.push(
      `${result.typeMismatches.length} field(s) in the wrong shape: ` +
        sample(result.typeMismatches.map((m) => `${m.key} (expected ${m.expected}, got ${m.got})`)),
    )
  }
  // The validator only reports invalid when at least one of the two is non-empty, so this is
  // unreachable today. It stays because a message that names nothing is the exact defect above,
  // and "no field named" at least says so out loud instead of asserting a count of zero.
  if (parts.length === 0) return 'The rebuilt rules failed their shape check, with no field named.'

  return `The rebuilt rules had ${parts.join('; and ')}.`
}

/** The first few entries, plus a count of the rest. Keeps the whole message inside its 500 cap. */
function sample(entries: string[], limit = 3): string {
  const shown = entries.slice(0, limit).join(', ')
  const rest = entries.length - limit
  return rest > 0 ? `${shown}, and ${rest} more` : shown
}

/*
 * ─── ENG-477: the advisory review (R13) is no longer queued from here ───
 *
 * This step used to enqueue a review of the current Master Lens after every rules rebuild. Because
 * the onboarding chain rebuilds the rules from the FIRST generated lens (R14), that made a review
 * appear during onboarding for a client nobody had edited — the reported bug, and the trigger that
 * survived removing the two obvious ones in `onboarding-lens-chain.ts` and `master-lens/generate`.
 *
 * Andre, 2026-09-01: *"There should be a 'review' button on the master house lens here. If the user
 * doesn't click review, then the lens review will not basically start."*
 *
 * So a review is now started by exactly one thing: the operator asking for one, through
 * `POST /api/clients/[workspaceId]/lens-review`. That leaves `enqueueLensReview` with a single
 * caller, which is the point — three implicit triggers is how a review ended up in front of someone
 * who had not touched the document.
 *
 * The coalescing reasoning that lived here is preserved in the route: `lens_review_runs`'
 * one-running-per-lens index still collapses a burst of clicks into one review.
 */

async function promotionStep(input: GuidelineRegenInput): Promise<PromotionOutcome> {
  'use step'
  const client = await createServiceClient()
  return promoteIfLive(client, input)
}

export async function guidelineRegenWorkflow(input: GuidelineRegenInput): Promise<void> {
  'use workflow'
  const parsed = guidelineRegenInputSchema.parse(input)

  const promotion = await promotionStep(parsed)
  // A failed promotion stops everything: rules rebuilt from a voice the writer is not using are
  // worse than stale rules, because they read as current.
  if (promotion === 'failed') return
  // A superseded save is not this workflow's problem — the newer save's workflow owns all three
  // steps for the version that is actually current.
  if (promotion === 'superseded') return

  let rerunRequested = await regenerateOnce(parsed, { fromCurrentVersion: false })
  let trailingPasses = 0
  while (rerunRequested && trailingPasses < MAX_TRAILING_PASSES) {
    trailingPasses += 1
    rerunRequested = await regenerateOnce(parsed, { fromCurrentVersion: true })
  }
  if (rerunRequested) {
    // The cap was reached with edits still arriving. Say so rather than stopping quietly: a
    // rulebook one save behind its lens is exactly the drift this workflow exists to prevent, and
    // the next save's own workflow will pick it up.
    console.warn('[guideline-regen] trailing-pass cap reached with a re-run still pending', {
      workspaceId: parsed.workspaceId,
      passes: trailingPasses,
    })
  }
}
