import type { SupabaseClient } from '@supabase/supabase-js'

import { MORNING_RUN_CENTS } from '@/lib/usage/prices'
import {
  BACKGROUND_PAUSED_REASON,
  asA47Paid,
  backgroundWorkGate,
  chargeBackgroundWork,
  resolveWorkspaceBilling,
  type BackgroundGate,
  type WorkspaceBilling,
} from '@/lib/usage/workspace-billing'
import { callOpenRouterWithFinishReason, parseAIResponse } from '@/lib/ai/openrouter'
import type { EditorialRoutineRow } from '@/types/database'

import { assessPackThinness, type MorningPack } from './morning-pack'
import { assembleMorningPack } from './morning-pack-loader'
import { closeResolvedLeads } from './watched-story-leads'
import {
  MORNING_MAX_TOKENS,
  MORNING_MODEL,
  MORNING_REASONING,
  MORNING_TEMPERATURE,
  MORNING_MODEL_ATTEMPTS,
  MORNING_TIMEOUT_MS,
  MORNING_VENDOR_RETRIES,
  buildMorningUserPrompt,
  renderMorningUserPrompt,
  morningResponseSchema,
  morningSystemPrompt,
  repairRejectedGates,
  type MorningResponse,
} from './morning-prompt'
import { morningRegionProfile } from './morning-region'
import { validateMorningPlan, type ValidatedPlan } from './morning-validate'
import { listWorkspaceFeeds } from '@/lib/feed/workspace-feeds'
import { enforceTwoSources } from './two-source-gate'
import type { TwoSourceDeps } from './two-source-search'
import {
  aiOutletJudge,
  loadWorkspaceOutletTrust,
  supabaseOutletVerdictStore,
  type OutletJudge,
  type OutletVerdictStore,
} from './outlet-reputability'
import { notifyRoutine } from './notify'
import { dispatchCandidateVets } from '@/lib/clip-reel/reel-dispatch'
import { chooseMorningVideos, dropAlreadyReposted, type ChooseVideosDeps, type ChooseVideosResult, VIDEO_PICK_LATEST_START_MS } from './morning-videos'
import { HUNT_CONTENDERS, startVideoHunt } from './video-hunt'
import {
  MAX_PLAN_ATTEMPTS,
  claimPlanForDate,
  markPlanEmpty,
  markPlanFailed,
  writeProposedPlan,
} from './plan-store'
import { finishRoutineRun, startRoutineRun } from './run-store'
import { deadlineAtFor, isMorningWindow, localDateFor } from './time'
import type { PlanContext } from './types'
import { HEADLINE_CHECK_LATEST_START_MS, aiHeadlineSourceJudge, enforceHeadlineMatchesSource, type HeadlineSourceJudge } from './headline-source-check'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import { withCostAttribution } from '@/lib/ai/cost-attribution-context'

/**
 * ENG-532 (ENG-529 U2) — the morning run. Claim a day, read the pack, ask once, validate, write.
 *
 * ── IT IS NOT AN AGENT TURN, AND THAT IS THE DESIGN ──
 * The routine's hardest constraint is that an unattended run must never call `ask_operator`. This
 * satisfies it STRUCTURALLY rather than by instruction: there is no agent runtime here, no tool
 * loop, no `agent_tasks` row, and therefore no `ask_operator` to call or to refuse. The pipeline
 * makes exactly one model call, which returns JSON and cannot invoke anything. The human's decision
 * point is the `daily_plans` row itself — the Today card reads it, the client answers it, and the
 * deadline sweep acts on it. A paused agent waiting for a person would hold a compute slot for
 * hours and would still have nobody to answer it before 08:31.
 *
 * ── The five steps, and what each one guarantees ──
 *  1. CLAIM. `claimPlanForDate` inserts on `(routine_id, plan_date)` UNIQUE. Two crons in one
 *     minute is normal and only one of them wins; the loser reports `already_planned` and spends
 *     nothing. A crashed earlier attempt is reclaimed by that same function, which is why the scans
 *     key their charge on the plan's ATTEMPT.
 *  2. PACK. Every read the day can rest on. A pack with nothing in it short-circuits to
 *     `markPlanEmpty` BEFORE the model call — asking a model about an empty list costs a completion
 *     to be told what we already know.
 *  3. ASK, once, with one retry on a malformed answer.
 *  4. VALIDATE against the pack. Hallucinated ids dropped, unlicensed reels downgraded, caps
 *     applied. This never fails the run.
 *  5. WRITE via `writeProposedPlan` (items first, status flip last), then notify.
 *
 * ── Nothing may be left in `planning` ──
 * A plan stuck in `planning` is two bugs at once: no card appears, and `(routine_id, plan_date)`
 * UNIQUE means no retry can claim the day either. So every exit path here — success, thin day,
 * model failure, unexpected throw — moves the plan out of `planning`, and the cron's reaper exists
 * for the case where the process itself dies before it can.
 */

export type MorningRunOutcome =
  | 'proposed'
  | 'empty'
  | 'already_planned'
  | 'failed'
  | 'skipped_paused'
  /** ENG-1144 — the client account is out of usage; nothing is claimed, so it resumes by itself. */
  | 'skipped_no_usage'

export interface MorningRunResult {
  outcome: MorningRunOutcome
  planId?: string
  planDate?: string
  summary: Record<string, unknown>
}

/**
 * The seams a test replaces. Production passes none of these.
 *
 * Two, not ten: the model call and the pack. Everything else in this file is a store function that
 * already has a fake (`__tests__/fake-supabase.ts`), and a seam per collaborator would let a test
 * pass against a pipeline that never called the real ones.
 */
export interface MorningRunDeps {
  assemblePack?: typeof assembleMorningPack
  callModel?: (systemPrompt: string, userPrompt: string) => Promise<string>
  /** ENG-1025 — the two-source gate's search and outlet judge; default live. */
  twoSource?: Pick<TwoSourceDeps, 'search'> & { outletStore?: OutletVerdictStore; outletJudge?: OutletJudge }
  /** ENG-1032 — the video check's model call; default live. */
  videoModel?: ChooseVideosDeps['callModel']
  /** ENG-1032 — hands each video to its own making slot; default live. */
  /** ENG-1171 — hands each video contender to its own watching slot; default live. */
  dispatchVets?: typeof dispatchCandidateVets
  /** ENG-1580 — the headline-against-source check's model call; default live. */
  headlineJudge?: HeadlineSourceJudge
}

export interface RunMorningPlanInput {
  routine: EditorialRoutineRow
  now: Date
  deps?: MorningRunDeps
  /**
   * ENG-1144 — a staff member chose "run anyway on A47" while the client was out of usage (the
   * run-now route checked they are staff). Honoured only if the client still cannot pay; then A47
   * pays for this morning. Its pieces are still the client's: they wait for usage when made.
   */
  runOnA47ConfirmedBy?: string
}

export async function runMorningPlan(
  client: SupabaseClient,
  input: RunMorningPlanInput,
): Promise<MorningRunResult> {
  const { routine, now, deps } = input
  const startedMs = Date.now()

  // A routine paused or archived between `listActiveRoutines` and this call must not plan a day.
  // The list is read once per sweep and a client may pause at 08:30:20; re-reading the status the
  // caller already has is cheap next to a card the client explicitly turned off.
  if (routine.status !== 'active') {
    return { outcome: 'skipped_paused', summary: { status: routine.status } }
  }

  const planDate = localDateFor(routine, now)
  const deadlineAt = deadlineAtFor(routine, planDate)
  if (!deadlineAt) {
    // No deadline means the sweep would never confirm the card, so the day would sit unanswered
    // forever. Refusing to claim is the safe direction: nothing is written and the routine's
    // `deadline_time` can be fixed before tomorrow.
    console.error('[morning-run] routine has an unreadable deadline_time; not claiming a day', {
      routineId: routine.id,
      deadlineTime: routine.deadline_time,
    })
    return {
      outcome: 'failed',
      planDate,
      summary: { reason: 'unreadable_deadline_time' },
    }
  }

  // ENG-1144 — the client account pays for the morning (198 cents, its two scans included). When it
  // cannot, the day is NOT claimed: the next minute's sweep asks again, so the morning runs as soon
  // as extra usage is added inside the window, and every morning after the weekly reset.
  let gate: BackgroundGate = await backgroundWorkGate(client, {
    workspaceId: routine.client_workspace_id,
    actorUserId: routine.owner_user_id,
    cents: MORNING_RUN_CENTS,
    action: 'the morning brief',
  })
  // Staff chose "run on A47": honoured only when the client really cannot pay (else the client does).
  // ENG-2107: never for a customer's own brand. Decided from the gate's own read, so a failed second
  // read (which falls back to A47 below) cannot move it to A47.
  if (!gate.run && input.runOnA47ConfirmedBy && gate.billing?.selfServe !== true) {
    gate = { run: true, billing: await a47PaidBilling(client, routine.client_workspace_id, input.runOnA47ConfirmedBy) }
  }
  if (!gate.run) {
    await recordMorningPausedForUsage(client, routine, planDate, gate.message)
    return {
      outcome: 'skipped_no_usage',
      planDate,
      summary: { reason: gate.reason, message: gate.message, ...(gate.billing?.selfServe === true ? { customerBrand: true } : {}) },
    }
  }

  const claim = await claimPlanForDate(client, { routine, planDate, deadlineAt })
  if (!claim.claimed) {
    return {
      outcome: 'already_planned',
      planId: claim.existing.id,
      planDate,
      summary: { status: claim.existing.status, attempt: claim.existing.attempt },
    }
  }

  const plan = claim.plan
  const runId = (
    await startRoutineRun(client, {
      routineId: routine.id,
      workspaceId: routine.client_workspace_id,
      planId: plan.id,
      kind: 'morning',
      summary: { plan_date: planDate, attempt: plan.attempt, reclaimed: claim.reclaimed },
    })
  )?.id

  try {
    // ENG-1609 — every vendor call of the morning (the small judges included) is recorded against
    // its routine run, workspace and owner unless the call names its own.
    const result = await withCostAttribution(
      { workspaceId: routine.client_workspace_id, publisherId: routine.owner_user_id, runId: runId ?? null },
      () => planTheDay(client, {
        routine,
        now,
        plan: { id: plan.id, date: planDate, attempt: plan.attempt },
        runId,
        deps,
      }),
    )
    if (result.outcome === 'proposed' || result.outcome === 'empty') {
      // ENG-1144 — once per day (the plan id is the day's), after the work is done.
      await chargeBackgroundWork(client, {
        workspaceId: routine.client_workspace_id,
        actorUserId: routine.owner_user_id,
        billing: gate.billing,
        kind: 'morning_run',
        cents: MORNING_RUN_CENTS,
        dedupeKey: `morning:${plan.id}`,
        description: 'Morning editorial run',
      })
    }
    return result
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[morning-run] threw while planning', {
      routineId: routine.id,
      planId: plan.id,
      error: message,
    })

    // The plan is moved out of `planning` FIRST. If this process dies during the notification, the
    // reaper's job is already done and tomorrow's claim can reclaim the day.
    await markPlanFailed(client, plan.id, message).catch((markError) => {
      console.error('[morning-run] could not even mark the plan failed', {
        planId: plan.id,
        error: markError instanceof Error ? markError.message : String(markError),
      })
    })
    const willRetry = morningWillRetry(routine, { date: planDate, attempt: plan.attempt }, elapsedFrom(now, startedMs))
    await finishRoutineRun(client, runId, {
      status: 'failed',
      error: message,
      summary: { plan_date: planDate, attempt: plan.attempt, reclaimed: claim.reclaimed, outcome: 'failed', reason: message, will_retry: willRetry },
    })
    // ENG-1374 — only once the day is really lost. A retry minutes later may still plan it.
    if (!willRetry) {
      await notifyRoutine(client, {
        ownerUserId: routine.owner_user_id,
        // `system`, not `morning_card_ready`: there is no card, and saying there is would be a
        // small lie that teaches a client to stop reading the bell.
        type: 'system',
        title: 'Today\'s plan could not be prepared',
        message:
          'Something went wrong putting this morning\'s card together, so there is nothing to '
          + 'approve yet. We will try again tomorrow morning.',
        href: hrefFor(routine),
        planId: plan.id,
      })
    }

    return { outcome: 'failed', planId: plan.id, planDate, summary: { error: message, will_retry: willRetry } }
  }
}

/**
 * ENG-1374 — will the morning sweep claim this day again after this failed attempt?
 *
 * A failed plan that never proposed is reclaimed by the next sweep (every minute) up to
 * {@link MAX_PLAN_ATTEMPTS}, but only while the routine is still in its morning window and before
 * the deadline. On 18 Oct berita ks was told twice "today's plan could not be prepared" by attempts
 * that were each retried minutes later, and the third one planned the day. So the client hears it
 * only from the attempt after which no retry will come.
 *
 * `at` is when this attempt ended; the next sweep is a minute later. Leaning towards "no retry" is
 * the safe direction: a doubtful case tells the client, as every failure did before.
 */
export function morningWillRetry(
  routine: EditorialRoutineRow,
  plan: { date: string; attempt: number },
  at: Date,
): boolean {
  if (plan.attempt >= MAX_PLAN_ATTEMPTS) return false
  const nextSweep = new Date(at.getTime() + NEXT_SWEEP_MS)
  const deadline = deadlineAtFor(routine, plan.date)
  if (!deadline || nextSweep.getTime() >= deadline.getTime()) return false
  return localDateFor(routine, nextSweep) === plan.date && isMorningWindow(routine, nextSweep)
}

/** The morning cron runs every minute; a failed attempt's retry is at least that far away. */
const NEXT_SWEEP_MS = 60 * 1000

/** The run's own clock (`now`) moved on by the time this attempt has really taken. */
function elapsedFrom(now: Date, startedMs: number): Date {
  return new Date(now.getTime() + Math.max(0, Date.now() - startedMs))
}

/** ENG-1144 — the billing for a morning staff chose to run on A47. Never the client, even if unreadable. */
async function a47PaidBilling(client: SupabaseClient, workspaceId: string, staffUserId: string): Promise<WorkspaceBilling> {
  try {
    return asA47Paid(await resolveWorkspaceBilling(client, { workspaceId, actorUserId: staffUserId }), 'staff_confirmed')
  } catch {
    return {
      workspaceId,
      paidBy: 'a47',
      a47Reason: 'staff_confirmed',
      billingPublisherId: null,
      chargeTo: null,
      actorUserId: staffUserId,
      actorIsStaff: true,
      actorHasUnlimitedUsage: false,
    }
  }
}

/**
 * ENG-1144 — one `skipped` run row per routine per day saying why the morning did not run. The
 * sweep asks every minute of the window; only the first refusal writes.
 */
async function recordMorningPausedForUsage(
  client: SupabaseClient,
  routine: EditorialRoutineRow,
  planDate: string,
  message: string,
): Promise<void> {
  try {
    const { data: existing } = await client
      .from('editorial_routine_runs')
      .select('id')
      .eq('routine_id', routine.id)
      .eq('kind', 'morning')
      .eq('status', 'skipped')
      .eq('summary->>plan_date', planDate)
      .eq('summary->>reason', BACKGROUND_PAUSED_REASON)
      .limit(1)
    if (existing && existing.length > 0) return
    const run = await startRoutineRun(client, {
      routineId: routine.id,
      workspaceId: routine.client_workspace_id,
      planId: null,
      kind: 'morning',
      summary: { plan_date: planDate, reason: BACKGROUND_PAUSED_REASON },
    })
    await finishRoutineRun(client, run?.id, {
      status: 'skipped',
      summary: { plan_date: planDate, reason: BACKGROUND_PAUSED_REASON, message },
    })
  } catch (error) {
    console.error('[morning-run] could not record the usage pause', {
      routineId: routine.id,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

interface PlanTheDayInput {
  routine: EditorialRoutineRow
  now: Date
  plan: { id: string; date: string; attempt: number }
  runId: string | undefined
  deps?: MorningRunDeps
}

async function planTheDay(
  client: SupabaseClient,
  input: PlanTheDayInput,
): Promise<MorningRunResult> {
  const { routine, now, plan, runId, deps } = input
  const startedAt = Date.now()

  // ENG-1141 — the morning's vendor calls are charged to its run and totalled here as each is
  // recorded: the plan's and the run's `vendor_cost_usd`. Covered: the watched-account reads, the
  // scans, the two-source searches, the card's model call and the video check. The small judges
  // (outlet, same-story, watch-list screen) carry the run on their cost rows since ENG-1609 (the
  // caller's scope) but are not added to this tally, so this total is a floor.
  let vendorUsd = 0
  const attribution: CostAttribution = {
    workspaceId: routine.client_workspace_id,
    publisherId: routine.owner_user_id,
    runId: runId ?? null,
    onCost: (usd) => { vendorUsd += usd },
  }
  const vendorCostUsd = () => Number(vendorUsd.toFixed(6))

  const pack = await (deps?.assemblePack ?? assembleMorningPack)(client, {
    routine,
    planDate: plan.date,
    now,
    planId: plan.id,
    attempt: plan.attempt,
    attribution,
  })

  const thinness = assessPackThinness(pack)
  if (thinness.thin) {
    // Short-circuit BEFORE the model call. `thin_day_reason` distinguishes "we could not read your
    // feeds" from "nothing met the bar" because the card shows a different screen for each, and
    // collapsing them reports our outage to a client as an editorial judgement.
    await markPlanEmpty(client, plan.id, thinness.sentence ?? 'Nothing to plan today.')
    // ENG-606 step 4 — a thin day still writes a plan, so the leads the press caught up with still
    // close. Skipping this leaves a story in "nobody has reported this" the morning after a paper
    // reported it, which is the one claim the section must never make.
    await closeResolvedLeads(client, { resolved: pack.resolvedLeads ?? [], now })
    // The SENTENCE is what the client reads, but it is prose. `thin_reason` is the machine-readable
    // half, so the card can pick its screen (add a feed / we could not read them / a quiet day)
    // without matching on English.
    // ENG-556 — `buildPlanContext`, not a second hand-written literal. The inline object this
    // replaced recorded `candidate_count` (so the receipt rendered) but none of `feeds_read`,
    // `unsearched_platforms` or `candidates_capped` — so on a broken-feeds morning the card said
    // "every feed failed its last fetch" above a receipt that could not name one of them. The
    // thin-day screens are exactly the mornings this block was built for.
    await recordThinDayContext(
      client,
      plan.id,
      {
        ...buildPackContext(pack),
        // No model was called on this branch, so no model is claimed on the row.
        model: undefined,
        // 0 by definition on this branch: `assessPackThinness` is thin only with no candidates.
        candidate_count: 0,
        thin_reason: thinness.reason,
        vendor_cost_usd: vendorCostUsd(),
      },
      [],
    )
    await finishRoutineRun(client, runId, {
      status: 'succeeded',
      summary: {
        outcome: 'empty',
        thin_reason: thinness.reason,
        feed_health: pack.feedHealth,
        scan_summaries: pack.scanSummaries,
      },
      cost: { credits: pack.creditsCharged, vendor_calls: pack.vendorCalls, vendor_cost_usd: vendorCostUsd() },
    })
    await notifyRoutine(client, {
      ownerUserId: routine.owner_user_id,
      type: 'morning_card_ready',
      title: 'Nothing to post today',
      message: thinness.sentence ?? 'Nothing met the bar today.',
      href: hrefFor(routine),
      planId: plan.id,
    })
    return {
      outcome: 'empty',
      planId: plan.id,
      planDate: plan.date,
      summary: { thin_reason: thinness.reason, credits: pack.creditsCharged },
    }
  }

  // ENG-1375 — what the prompt's size budget cut today, on every summary the model's answer reaches.
  const promptTrim = renderMorningUserPrompt(pack).trim
  const trimSummary = promptTrim ? { prompt_trim: promptTrim } : {}
  const asked = await askTheModel(pack, deps, attribution)
  if (!asked.ok) {
    await markPlanFailed(client, plan.id, asked.reason)
    const willRetry = morningWillRetry(routine, plan, elapsedFrom(now, startedAt))
    await finishRoutineRun(client, runId, {
      status: 'failed',
      error: asked.reason,
      summary: {
        outcome: 'failed',
        // ENG-1374 — why, on the summary too: the `error` column alone was missed on 18 Oct.
        reason: asked.reason,
        attempt: plan.attempt,
        will_retry: willRetry,
        attempts: asked.attempts,
        model_refusals: asked.refusals,
        scan_summaries: pack.scanSummaries,
        ...trimSummary,
      },
      cost: { credits: pack.creditsCharged, vendor_calls: pack.vendorCalls + asked.attempts, vendor_cost_usd: vendorCostUsd() },
    })
    // ENG-1374 — only once the day is really lost. A retry minutes later may still plan it.
    if (!willRetry) {
      await notifyRoutine(client, {
        ownerUserId: routine.owner_user_id,
        // `system`, not `morning_card_ready`: there is no card, and saying there is would be a
        // small lie that teaches a client to stop reading the bell.
        type: 'system',
        title: 'Today\'s plan could not be prepared',
        message:
          'We read your sources this morning but could not turn them into a plan you could approve. '
          + 'Nothing was posted, and we will try again tomorrow.',
        href: hrefFor(routine),
        planId: plan.id,
      })
    }
    return {
      outcome: 'failed',
      planId: plan.id,
      planDate: plan.date,
      summary: { reason: asked.reason, attempts: asked.attempts, will_retry: willRetry },
    }
  }

  const { validated, gateSearched } = await validateAndSource(client, { pack, routine, response: asked.response, now, deps, attribution, startedAt })
  const context = { ...buildPlanContext(pack, validated, asked), two_source_gate_searches: gateSearched }

  if (validated.thinDay || validated.picks.length === 0) {
    /**
     * The model looked and said no, or everything it proposed was dropped by the validator.
     *
     * The plan goes STRAIGHT from `planning` to `empty` and writes no item rows at all. Routing a
     * quiet day through `writeProposedPlan` to get its rejections onto the card would flip the plan
     * to `proposed` first, and `plan-store.ts` orders its writes items-first precisely so a client
     * never opens a proposal with no picks in it and is asked to approve it — even for the
     * milliseconds before a second write corrected it. So what was looked at rides in `context`
     * instead, which the quiet-day screen reads.
     */
    await markPlanEmpty(
      client,
      plan.id,
      validated.thinDayReason ?? 'Nothing met the bar today.',
    )
    await recordThinDayContext(
      client,
      plan.id,
      { ...context, thin_reason: 'model_declined', vendor_cost_usd: vendorCostUsd() },
      validated.rejected.map((item) => ({
        headline: item.headline,
        gate: item.rejection_gate,
        reason: item.rejection_reason,
      })),
    )
    // ENG-606 step 4 — see the thin-day note above. The plan row exists; the leads must close.
    await closeResolvedLeads(client, { resolved: pack.resolvedLeads ?? [], now })
    await finishRoutineRun(client, runId, {
      status: 'succeeded',
      summary: {
        outcome: 'empty',
        thin_reason: 'model_declined',
        validator_notes: validated.notes,
        scan_summaries: pack.scanSummaries,
        ...trimSummary,
      },
      cost: { credits: pack.creditsCharged, vendor_calls: pack.vendorCalls + asked.attempts, vendor_cost_usd: vendorCostUsd() },
    })
    await notifyRoutine(client, {
      ownerUserId: routine.owner_user_id,
      type: 'morning_card_ready',
      title: 'Nothing to post today',
      message: validated.thinDayReason ?? 'Nothing met the bar today.',
      href: hrefFor(routine),
      planId: plan.id,
    })
    return {
      outcome: 'empty',
      planId: plan.id,
      planDate: plan.date,
      summary: { thin_reason: 'model_declined', credits: pack.creditsCharged },
    }
  }

  // ENG-1032 — the day's reposted videos, considered AFTER the carousels so the carousel morning is
  // unchanged and a video never repeats one of today's stories. Only on a day that has a plan.
  // ENG-1171 — this step now shortlists CONTENDERS (up to six, the same gates); each is watched and
  // judged against the brand in its own slot after the plan is written, and the day's videos are
  // chosen from those that fit (`video-hunt.ts`). Past the time this check may start, the strongest
  // by reach go to be watched instead: the watching and the final choice apply every gate.
  const late = Date.now() - startedAt > VIDEO_PICK_LATEST_START_MS
  const offered = await dropAlreadyReposted(client, routine.client_workspace_id, pack.videoCandidates ?? [], now)
  const videoPick = offered.length === 0
    ? null
    : late
      ? { chosen: offered.slice(0, HUNT_CONTENDERS).map((video) => ({ video, headline: '', bucket: 'local_flavor' as const, reason: '' })), passed: [], checked: false }
      : await chooseMorningVideos({ ...pack, videoCandidates: offered }, validated.picks.map((pick) => pick.headline), {
        service: client,
        workspaceId: routine.client_workspace_id,
        actorUserId: routine.owner_user_id,
        callModel: deps?.videoModel,
        attribution,
      }, HUNT_CONTENDERS)
  const contenders = videoPick?.chosen ?? []
  if (videoPick) context.video_pick = videoPickContext(videoPick)
  context.vendor_cost_usd = vendorCostUsd()

  const written = await writeProposedPlan(client, plan.id, {
    picks: validated.picks,
    backups: validated.backups,
    rejected: validated.rejected,
    parked: validated.parked,
    thinDay: false,
    thinDayReason: null,
    context,
  })

  if (!written.written) {
    // The plan left `planning` while we were writing — the reaper failed it, or a second run got
    // there. `writeProposedPlan` has already deleted the items it inserted, so there is nothing to
    // clean up and nothing to say to the client that the other writer will not say.
    await finishRoutineRun(client, runId, {
      status: 'skipped',
      summary: { outcome: 'lost_the_propose', reason: written.reason },
    })
    return {
      outcome: 'already_planned',
      planId: plan.id,
      planDate: plan.date,
      summary: { reason: written.reason },
    }
  }

  /**
   * ENG-606 step 4 — close the leads the press caught up with, AFTER the plan row exists.
   *
   * ⚠ Ordering, not tidiness. Closing during pack assembly would mean a run that then failed had
   * dropped the story from the section as "reported" while no card ever showed it as a credited
   * pick — losing it in both directions, which is the one outcome worth ordering the writes for.
   *
   * Past `written.written`, so a run that lost the propose to a second writer leaves the leads open
   * for whoever did write the plan.
   */
  await closeResolvedLeads(client, { resolved: pack.resolvedLeads ?? [], now })

  await finishRoutineRun(client, runId, {
    status: 'succeeded',
    summary: {
      outcome: 'proposed',
      picks: validated.picks.length,
      backups: validated.backups.length,
      rejected: validated.rejected.length,
      parked: validated.parked.length,
      validator_notes: validated.notes,
      scan_summaries: pack.scanSummaries,
      ...(contenders.length > 0 ? { video_contenders: contenders.length } : {}),
      ...trimSummary,
    },
    // The video check is one more model call when it ran (its cost is in the ledger as `reel_pick`).
    cost: {
      credits: pack.creditsCharged,
      vendor_calls: pack.vendorCalls + asked.attempts + (videoPick && !late ? 1 : 0),
      vendor_cost_usd: vendorCostUsd(),
    },
  })

  // ENG-1171 — the contenders are watched during morning prep, before the card goes out; the hunt
  // announces the card once the videos are chosen and made (`notifyWhenVideosSettle`). A day with no
  // hunt (no contender, out of usage, the cap, an error) is announced now — and marked, so the hunt
  // or the reels sweep cannot announce it a second time. A run already late announces FIRST: starting
  // the hunt takes several reads and writes, and a slot killed part-way must not leave the card silent.
  const announceNow = async () => {
    // Claimed like `notifyWhenVideosSettle` claims it: only the claimer sends, and a send that fails
    // releases the claim so the reels sweep's safety net can send it.
    const { data: claimed } = await client
      .from('daily_plans')
      .update({ card_notified_at: new Date().toISOString() })
      .eq('id', plan.id)
      .is('card_notified_at', null)
      .select('id')
      .maybeSingle()
    if (!claimed) return
    const sent = await notifyRoutine(client, {
      ownerUserId: routine.owner_user_id,
      type: 'morning_card_ready',
      title: `Today's plan is ready — ${validated.picks.length} to approve`,
      message: plainSummary(validated),
      href: hrefFor(routine),
      planId: plan.id,
    })
    if (!sent) await client.from('daily_plans').update({ card_notified_at: null }).eq('id', plan.id)
  }
  // ENG-1172 — a client who wants videos gets a hunt even when the watch list offered none: the hunt
  // then tops up from X and TikTok by the client's topics.
  const wantsVideos = Boolean(pack.videoRead) || contenders.length > 0
  if (late || !wantsVideos) await announceNow()
  const hunt = wantsVideos
    ? await startVideoHunt(client, {
      plan,
      routine,
      pack,
      contenders: contenders.map((choice) => ({ video: choice.video, headline: choice.headline || null, bucket: choice.bucket, reason: choice.reason || null })),
      now,
      dispatch: deps?.dispatchVets,
      runId: runId ?? null,
    }).catch((error: unknown) => {
      console.error('[morning-run] could not start the morning videos; the card goes out now', { planId: plan.id, error: (error as Error).message })
      return null
    })
    : null
  if (wantsVideos && !late && !hunt?.started) await announceNow()

  return {
    outcome: 'proposed',
    planId: plan.id,
    planDate: plan.date,
    summary: {
      picks: validated.picks.length,
      backups: validated.backups.length,
      credits: pack.creditsCharged,
    },
  }
}

function videoPickContext(result: ChooseVideosResult): NonNullable<PlanContext['video_pick']> {
  return {
    checked: result.checked,
    chosen: result.chosen.length,
    passed: result.passed.slice(0, 20).map((p) => ({ account: p.video.account, post_url: p.video.postUrl, reason: p.reason.slice(0, 300) })),
  }
}

/**
 * ENG-1025 — the model's answer, validated, and no pick or backup without a major outlet or two
 * reputable ones: a model that chose a feed article gets one search for its second outlet; without
 * one, it is passed over. ENG-1072 — shared with the refresh, so the two cannot drift.
 */
export async function validateAndSource(
  client: SupabaseClient,
  input: { pack: MorningPack; routine: EditorialRoutineRow; response: MorningResponse; now: Date; deps?: MorningRunDeps; attribution?: CostAttribution; startedAt?: number },
): Promise<{ validated: ValidatedPlan; gateSearched: number }> {
  const { pack, routine, response, now, deps } = input
  const { plan: validated, searched } = await enforceTwoSources(
    validateMorningPlan(pack, response, routine),
    pack,
    {
      now,
      search: deps?.twoSource?.search,
      outlets: {
        feeds: await listWorkspaceFeeds(client, routine.client_workspace_id).catch(() => []),
        store: deps?.twoSource?.outletStore ?? supabaseOutletVerdictStore(client),
        // One attempt: the gate's reserved time (`TWO_SOURCE_GATE_WORST_MS`) has no room for a retry.
        judge: deps?.twoSource?.outletJudge ?? aiOutletJudge({ attempts: 1 }),
        // ENG-1070 — the owner's own site decisions count here exactly as they did before the model.
        workspaceTrust: await loadWorkspaceOutletTrust(client, routine.client_workspace_id),
      },
      ...(input.attribution ? { attribution: input.attribution } : {}),
    },
  )
  // ENG-1580 — after the gate, so each headline is read against the sources it will carry. A morning
  // past the check's latest start skips it (fail open) so its plan is still written.
  if (input.startedAt !== undefined && Date.now() - input.startedAt > HEADLINE_CHECK_LATEST_START_MS) {
    console.warn('[morning-run] headline check skipped: the morning is late', { routineId: routine.id, elapsedMs: Date.now() - input.startedAt })
    return { validated, gateSearched: searched }
  }
  const { plan: matched } = await enforceHeadlineMatchesSource(validated, pack, {
    judge: deps?.headlineJudge ?? aiHeadlineSourceJudge(),
    ...(input.attribution ? { attribution: input.attribution } : {}),
  })
  return { validated: matched, gateSearched: searched }
}

export type AskResult =
  | { ok: true; response: MorningResponse; attempts: number; refusals: string[] }
  | { ok: false; reason: string; attempts: number; refusals: string[] }

/**
 * ENG-642 — how many of a refused answer's problems the plan row keeps.
 *
 * Every production run on 2026-09-14 (A47 News, Fintech Futures, THR, Saqib, andre-trungphan)
 * needed TWO model attempts, and nothing recorded what was wrong with the first: the zod issues
 * went into the retry prompt and nowhere else. A prompt change cannot be measured against a
 * failure nobody can see, so the first attempt's issues now ride on `daily_plans.context` as
 * `model_refusals` — one line per attempt, the first few issues each.
 */
const REFUSAL_ISSUES_KEPT = 6

/**
 * The one model call, with ONE retry.
 *
 * The retry appends OUR OWN validator's messages verbatim rather than a paraphrase: a model cannot
 * fix what it is told imprecisely. One retry and no more — a second identical rejection is not a
 * transient fault, and a third completion costs the morning without changing the answer.
 */
export async function askTheModel(pack: MorningPack, deps?: MorningRunDeps, attribution?: CostAttribution): Promise<AskResult> {
  /**
   * `callOpenRouterWithFinishReason`, not `callOpenRouter` — ENG-555 review.
   *
   * Raising `MORNING_MAX_TOKENS` to 16,000 was meant to keep a reasoning model from running out
   * mid-answer. It does not make running out VISIBLE: `callOpenRouter` discards `finish_reason`, so
   * an exhausted budget returns empty or truncated content, fails the schema, and is reported as
   * "the model's answer did not match the required shape" — then RETRIED with zod path errors
   * telling the model to fix fields it never reached, a second full-price call that cannot succeed
   * for the same reason.
   *
   * That is the exact trap `grounded-judge.ts` documents twice and the reason it uses this variant.
   * A budget exhaustion is now named as one, in the run row and in the retry.
   */
  const call =
    deps?.callModel
    ?? (async (systemPrompt: string, userPrompt: string) => {
      const completion = await callOpenRouterWithFinishReason(systemPrompt, userPrompt, {
        model: MORNING_MODEL,
        temperature: MORNING_TEMPERATURE,
        maxTokens: MORNING_MAX_TOKENS,
        timeout: MORNING_TIMEOUT_MS,
        responseFormat: { type: 'json_object' },
        // ENG-552 follow-up — the 2026-09-08 outage. Unbounded, this model's thinking ate 15,331 of
        // the 16,000-token budget and every routine failed all three attempts on a truncated
        // answer. Bounding it is the whole fix; see MORNING_REASONING.
        reasoning: MORNING_REASONING,
        // ENG-555 review — `callOpenRouter` defaults to THREE retries and retries any error whose
        // message does not name OpenRouter, which an `AbortSignal.timeout` TimeoutError does not.
        // Left at the default, one morning could spend 3 x the per-fetch budget x the two attempts
        // below, inside a 300 s route. A blind retry of a timeout is not the useful retry anyway —
        // the loop below is, because it knows what was wrong with the answer.
        maxRetries: MORNING_VENDOR_RETRIES,
        // ENG-571 — the usage meter's job tag, so this call's cost and duration are attributable.
        tag: 'editorial.morning-card',
        ...(attribution ? { attribution } : {}),
      })

      if (completion.finishReason === 'length') {
        // Thrown rather than returned as content: the loop below treats a throw as a vendor
        // failure and stops, which is right. Retrying an exhausted budget with "your answer was
        // rejected" spends a second call on the same wall.
        throw new Error(
          `the model ran out of its ${MORNING_MAX_TOKENS}-token budget before finishing its answer`,
        )
      }
      return completion.content
    })

  // ENG-642 — the rulebook rendered for THIS brand's region. The UAE renders the prompt every
  // brand ran until then, byte for byte; see `morning-region.ts`.
  const systemPrompt = morningSystemPrompt(morningRegionProfile(pack.audience))
  let retryErrors: string[] | undefined
  let lastReason = 'the model produced no usable answer'
  const refusals: string[] = []

  for (let attempt = 1; attempt <= MORNING_MODEL_ATTEMPTS; attempt += 1) {
    let raw: string
    try {
      raw = await call(systemPrompt, buildMorningUserPrompt(pack, { retryErrors }))
    } catch (error) {
      // A vendor failure is not a schema failure, and retrying it with "your last answer was
      // rejected" would be a lie. Report it as it is.
      const message = error instanceof Error ? error.message : String(error)
      return { ok: false, reason: `the model call failed: ${message}`, attempts: attempt, refusals }
    }

    /**
     * ⚠ `parseAIResponse` does NOT return null for prose. Its third layer runs `jsonrepair`, which
     * turns `I am afraid I cannot do that.` into the JSON STRING `"I am afraid I cannot do that."` —
     * a successful parse of a value that is not an object. Testing only for null therefore made
     * this branch unreachable and reported a refusal as a schema mismatch, which is a less useful
     * sentence in the run row and a less useful instruction in the retry. So the check is "did we
     * get a JSON OBJECT", not "did we get anything".
     */
    const parsed = parseAIResponse<unknown>(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      lastReason = 'the model did not return a JSON object'
      refusals.push(`attempt ${attempt}: not a JSON object (${raw.length} chars)`)
      retryErrors = [
        'Your last answer was not a JSON object. Return one JSON object and nothing else — no '
        + 'prose, no apology, no array.',
      ]
      continue
    }

    // ENG-1827 — one bad label on a REJECTED story no longer throws the whole answer away.
    const { answer, repairs } = repairRejectedGates(parsed as Record<string, unknown>)
    if (repairs.length > 0) {
      refusals.push(`attempt ${attempt}: repaired ${repairs.length} rejected gate(s) — ${repairs.slice(0, REFUSAL_ISSUES_KEPT).join('; ')}`)
    }
    const checked = morningResponseSchema.safeParse(answer)
    if (checked.success) return { ok: true, response: checked.data, attempts: attempt, refusals }

    lastReason = 'the model\'s answer did not match the required shape'
    retryErrors = checked.error.issues
      .slice(0, 20)
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
    refusals.push(
      `attempt ${attempt}: ${checked.error.issues.length} shape issue(s) — ${retryErrors.slice(0, REFUSAL_ISSUES_KEPT).join('; ')}`,
    )
  }

  return { ok: false, reason: lastReason, attempts: 2, refusals }
}

/**
 * Everything `daily_plans.context` records about the PACK — what the run looked at.
 *
 * ⚠ ONE producer, deliberately. The thin-day short-circuit used to build its own inline literal,
 * and it drifted: it set `candidate_count` (so the receipt rendered) but none of `feeds_read`,
 * `unsearched_platforms` or `candidates_capped` — so on a broken-feeds morning the card said "every
 * feed failed its last fetch" above a "what we looked at" block that could not name one of them.
 * Those are the exact mornings the receipt was built for. A second copy is how that happens again.
 */
function buildPackContext(pack: MorningPack): PlanContext {
  return {
    // ENG-1025 — whether the watch list led, and if not why; the card's fallback note reads these.
    ...(pack.sourceMode ? { source_mode: pack.sourceMode } : {}),
    ...(pack.fallbackReason ? { fallback_reason: pack.fallbackReason } : {}),
    ...(pack.videoRead ? { video_read: pack.videoRead } : {}),
    weekday: pack.calendar.weekday,
    is_weekend: pack.calendar.isWeekend,
    holiday_note: pack.calendar.holidayNote ?? undefined,
    scan_summaries: pack.scanSummaries,
    candidate_count: pack.candidates.length,
    // ENG-643 — the corroborated stories at the front are articles, not feed rows; the receipt's
    // "N stories from your publications" must not count them.
    feed_article_count: pack.candidates.length - (pack.corroboratedCount ?? 0),
    // ENG-556 — the research receipt. Recorded on the PLAN rather than re-derived by the card,
    // because it is a statement about one morning: the feeds may be edited an hour later and the
    // card would then explain today's picks with tomorrow's settings. `planContextSchema` is
    // `.loose()`, so these ride along without a schema change.
    feeds_read: pack.feedsRead,
    unsearched_platforms: pack.unsearchedPlatforms,
    candidates_capped: pack.candidatesCapped,
    model: MORNING_MODEL,
    credits_charged: pack.creditsCharged,
    // ENG-642 — the audience the rulebook was rendered for. On the PLAN, not re-read from the
    // routine at render time, for the ENG-556 reason above: the card must label a day the way the
    // run judged it, and a client who moves the region on step 1 must not relabel last week.
    audience_region: pack.audience.region,
    audience_label: pack.audience.label,
    audience_source: pack.audience.source,
    // `.loose()` on `planContextSchema` keeps these: they are the run's own working, not columns.
    lead_count: pack.leads.length,
    footage_count: pack.footage.length,
    // ENG-643 — the two steps' counts, so each is measurable morning by morning.
    matched_by_meaning: pack.storiesMatchedByMeaning ?? 0,
    corroborated_count: pack.corroboratedCount ?? 0,
    // ENG-999 — stories left out because their articles cannot be opened (paywall / reader block).
    unreadable_left_out: pack.unreadableLeftOut ?? 0,
    feed_health: pack.feedHealth,
    video_allowed: pack.videoAllowed,
    // ENG-561 — recorded so "why was there no reel?" is answerable from the row. Without it,
    // `footage_count: 24, video_allowed: true` and nothing else cannot distinguish "we asked and
    // the model declined" from "the client has reels off" from "the column was unreadable and we
    // defaulted" — which is the diagnosis this whole change existed to make possible.
    prefer_clip_reel: pack.preferClipReel,
    max_pieces: pack.maxPieces,
    /**
     * ENG-606 (U10) — how many watch-list stories no news source has reported.
     *
     * `unverifiedSocialCount` has been computed since U7 and assigned in exactly one place, with
     * ZERO readers: it never reached the plan, so it never reached a card. This is its first
     * reader, and it is the number that decides whether a quiet day is really quiet.
     *
     * A morning with no makeable pieces and eight unreported stories on the watch list is not the
     * same day as a morning with no makeable pieces and nothing happening — and until now both
     * said "Nothing worth posting today". THR's client got that sentence over three Deadline
     * exclusives.
     */
    unverified_social_count: pack.unreportedSocial?.length ?? 0,
    /**
     * ENG-606 (U10) — the stories themselves, so the card can list them.
     *
     * ⚠ ONE source, deliberately: the count above is this array's length, never a second tally.
     * Two writers of one number is how a header ends up disagreeing with the list beneath it.
     */
    unreported_social: pack.unreportedSocial ?? [],
  }
}

/** What the run saw, for `daily_plans.context`. Argued with later, so it records inputs not opinions. */
function buildPlanContext(
  pack: MorningPack,
  validated: ValidatedPlan,
  asked: { attempts: number; refusals: string[] },
): PlanContext {
  return {
    ...buildPackContext(pack),
    model_attempts: asked.attempts,
    // Only when an answer was refused or repaired (ENG-1827): an empty list would say nothing and cost a key.
    ...(asked.refusals.length > 0 ? { model_refusals: asked.refusals } : {}),
    validator_notes: validated.notes,
  }
}

/**
 * A quiet day still records what it looked at — in `context`, not in item rows.
 *
 * `markPlanEmpty` has already moved the plan out of `planning`, so this is a plain patch of one
 * jsonb column on a row nothing else is racing for. It MERGES onto whatever the claim and this run
 * already put there; replacing the object would drop `timezone_requested`, which is the only record
 * of a routine whose zone fell back to UTC.
 *
 * Best-effort: the day is already correctly marked empty and the client already has the sentence
 * that matters. Losing the list of passed-over stories costs the quiet-day screen its detail, not
 * its meaning.
 */
async function recordThinDayContext(
  client: SupabaseClient,
  planId: string,
  context: PlanContext,
  passedOver: { headline: string; gate: string | null | undefined; reason: string | null | undefined }[],
): Promise<void> {
  const { data, error: readError } = await client
    .from('daily_plans')
    .select('context')
    .eq('id', planId)
    .maybeSingle()

  if (readError) {
    console.error('[morning-run] could not read the plan context to record a thin day', {
      planId,
      error: readError.message,
    })
    return
  }

  const stored = ((data as { context?: unknown } | null)?.context ?? {}) as Record<string, unknown>

  const { error } = await client
    .from('daily_plans')
    .update({ context: { ...stored, ...context, passed_over: passedOver } })
    .eq('id', planId)

  if (error) {
    console.error('[morning-run] could not record the thin day\'s context', {
      planId,
      error: error.message,
    })
  }
}

/** The Today card's deep link. One shape, so the bell and the notification cannot disagree. */
function hrefFor(routine: EditorialRoutineRow): string {
  return `/w/${routine.client_workspace_id}/today`
}

/** The bell's line. Plain English, no counts a client has to decode. */
function plainSummary(validated: ValidatedPlan): string {
  const held = validated.picks.filter((pick) => pick.risk_flag).length
  const base =
    validated.picks.length === 1
      ? 'One piece is proposed for today.'
      : `${validated.picks.length} pieces are proposed for today.`
  const risky =
    held > 0
      ? ` ${held === 1 ? 'One needs' : `${held} need`} a look before it goes out.`
      : ''
  return `${base}${risky} Open the card to keep, swap or drop them.`
}

export { hrefFor as morningCardHref }
