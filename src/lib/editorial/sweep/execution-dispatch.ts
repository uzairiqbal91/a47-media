import { runWorkspaceAgentTurn } from '@/lib/automation/agent-runner'
import { notifyRoutine } from '@/lib/editorial/notify'
import { recordEvent, transitionItemExecution } from '@/lib/editorial/plan-store'
import { FAILURE_REASONS, HELD_REASONS, failureReason } from '@/lib/editorial/types'

import { stampApprovalFromPlan } from './approve-from-plan'
import {
  clipReelUnavailable,
  resolveClipReelRunner,
  type ClipReelOutcome,
  type ClipReelRunner,
} from './clip-reel-port'
import {
  agentFormatFor,
  buildExecutionInstruction,
  directiveSourceUrls,
  executionClientRequestId,
  formatSentence,
  slideCountFor,
  type ExecutableFormat,
} from './execution-directive'
import {
  loadSweepItems,
  recordRoutineRun,
  sliceSpent,
  type SweepContext,
  type SweepItem,
} from './sweep-context'
import { formatFallbackMessage, madeFailedMessage, videoBriefMessage } from './sweep-copy'

/**
 * ENG-534 (ENG-529 U4) — the execution run: turn a confirmed pick into a made piece.
 *
 * ── One piece at a time, per workspace ──
 * A workspace has THREE durable compute slots (`acquire_agent_compute_slot`,
 * `20260722090000_agent_workflow_production.sql`) and they are shared with live chat. A routine that
 * dispatched its whole day at 11:00 would take all three and a client typing into the chat box would
 * wait behind their own carousels. So: a workspace with a piece already `making` gets nothing new
 * this tick, and no workspace starts more than one piece per tick. The day's slots are hours apart —
 * the pieces have all the time they need, and a person asking a question does not.
 *
 * ── The claim is the CAS, and it comes FIRST ──
 * `queued → making` is what stops two ticks dispatching the same piece. It is written before any
 * outward call, so a tick that dies mid-dispatch leaves an item in `making` that the 45-minute
 * reaper closes — rather than an item still `queued` that the next tick dispatches AGAIN, which is
 * two agent turns, two generations and two charges for one pick. The idempotent
 * `client_request_id` (uuidv5 of the item id) is the second belt: a re-dispatch is handed the task
 * that already exists.
 *
 * ── A clip that cannot be used becomes a carousel, and the swap is RECORDED ──
 * Andre's rule. The pick does not get dropped and the client is not left with a gap; `format` stays
 * `clip_reel` on the row, `format_delivered` records what was actually made, and a `format_fallback`
 * event carries the stage and the reason in plain words. That is the difference between a recorded
 * substitution and the silent one `format_delivered` exists to expose.
 */

/** How many queued pieces one tick looks at. Bounded; the per-workspace rule does the real limiting. */
const MAX_QUEUED_SCANNED = 100

export interface ExecutionDispatchDeps {
  runAgentTurn?: typeof runWorkspaceAgentTurn
  clipReel?: ClipReelRunner
}

export interface ExecutionDispatchSummary {
  queued: number
  /** Agent turns started (a carousel or a single card). */
  dispatched: number
  /** Clip reels the compositor actually made. */
  clipReels: number
  /** Clip reels — or format-less picks — that became a recorded carousel instead. */
  fallbacks: number
  held: number
  failed: number
  /** Sent back to `queued` for the next tick: an infrastructure refusal, not the piece's fault. */
  requeued: number
  /** Skipped because that workspace is already making something. */
  busy: number
}

const EMPTY: ExecutionDispatchSummary = {
  queued: 0,
  dispatched: 0,
  clipReels: 0,
  fallbacks: 0,
  held: 0,
  failed: 0,
  requeued: 0,
  busy: 0,
}

/**
 * `runWorkspaceAgentTurn` refusals that are about the PIECE or the workspace and will not fix
 * themselves. Everything else — `infra_error`, `concurrency_limit` — goes back on the queue.
 */
const TERMINAL_TURN_REFUSALS = new Set(['no_instruction', 'not_onboarded', 'not_authorized', 'workspace_not_found'])

export async function runExecutionDispatch(
  ctx: SweepContext,
  deps: ExecutionDispatchDeps = {},
): Promise<ExecutionDispatchSummary> {
  const summary = { ...EMPTY }
  const runAgentTurn = deps.runAgentTurn ?? runWorkspaceAgentTurn
  const clipReel = deps.clipReel ?? resolveClipReelRunner()

  const busy = await workspacesAlreadyMaking(ctx)
  const startedAt = new Date(ctx.clock())
  const perRoutine = new Map<string, { routine: SweepItem['routine']; workspaceId: string; planId: string; counts: Record<string, number> }>()

  const queuedItems = await loadSweepItems(ctx, {
    statuses: ['queued'],
    orderBy: { column: 'slot_at', ascending: true },
    limit: MAX_QUEUED_SCANNED,
  })
  summary.queued = queuedItems.length

  for (const entry of queuedItems) {
    if (sliceSpent(ctx, 'execution')) break
    const workspaceId = entry.plan.client_workspace_id
    if (busy.has(workspaceId)) {
      summary.busy += 1
      continue
    }

    const bucket = perRoutine.get(entry.routine.id) ?? {
      routine: entry.routine,
      workspaceId,
      planId: entry.plan.id,
      counts: {} as Record<string, number>,
    }
    perRoutine.set(entry.routine.id, bucket)

    const outcome = await dispatchOne(ctx, entry, { runAgentTurn, clipReel })
    bucket.counts[outcome] = (bucket.counts[outcome] ?? 0) + 1

    switch (outcome) {
      case 'dispatched':
        summary.dispatched += 1
        break
      case 'clip_reel':
        summary.clipReels += 1
        break
      case 'fallback_dispatched':
        summary.fallbacks += 1
        summary.dispatched += 1
        break
      case 'held':
        summary.held += 1
        break
      case 'failed':
        summary.failed += 1
        break
      case 'requeued':
        summary.requeued += 1
        break
      case 'lost_claim':
        break
    }

    // A held or lost-claim item consumed no compute, so the workspace may still start a piece this
    // tick. Anything that reached the agent or the compositor takes the workspace out of play.
    if (outcome !== 'held' && outcome !== 'lost_claim') busy.add(workspaceId)
  }

  for (const bucket of perRoutine.values()) {
    await recordRoutineRun(ctx.service, {
      routineId: bucket.routine.id,
      workspaceId: bucket.workspaceId,
      planId: bucket.planId,
      kind: 'execution',
      status: bucket.counts.failed ? 'failed' : 'succeeded',
      startedAt,
      summary: bucket.counts,
    })
  }

  return summary
}

type DispatchOutcome =
  | 'dispatched'
  | 'clip_reel'
  | 'fallback_dispatched'
  | 'held'
  | 'failed'
  | 'requeued'
  /** Another tick claimed it between the read and the CAS. Not an error. */
  | 'lost_claim'

/** Workspaces with a piece already in flight. One read, before the loop. */
async function workspacesAlreadyMaking(ctx: SweepContext): Promise<Set<string>> {
  const { data, error } = await ctx.service
    .from('daily_plan_items')
    .select('id, client_workspace_id')
    .eq('execution_status', 'making')

  if (error) throw new Error(`daily_plan_items in-flight read failed: ${error.message}`)
  return new Set(
    ((data ?? []) as { client_workspace_id: string }[]).map((row) => row.client_workspace_id),
  )
}

async function dispatchOne(
  ctx: SweepContext,
  entry: SweepItem,
  deps: { runAgentTurn: typeof runWorkspaceAgentTurn; clipReel: ClipReelRunner },
): Promise<DispatchOutcome> {
  const { item } = entry

  // A produced video is a human's job and always has been. Nothing generates one, so the piece is
  // held with its brief on the row rather than dispatched to a model that would make something else.
  if (item.format === 'video_brief') return holdForVideoBrief(ctx, entry)

  const claimed = await transitionItemExecution(ctx.service, {
    itemId: item.id,
    from: ['queued'],
    to: 'making',
  })
  if (!claimed) return 'lost_claim'

  if (item.format === 'clip_reel') {
    const outcome = await deps.clipReel({
      service: ctx.service,
      workspaceId: entry.plan.client_workspace_id,
      ownerUserId: entry.routine.owner_user_id,
      headline: claimed.headline,
      // The reel's own caption. The angle is the closest thing the plan holds to post copy; the
      // sources are appended by the publisher at publish time, never here.
      caption: (claimed.angle ?? '').trim() || claimed.headline,
      sources: claimed.sources,
      footage: (claimed.material as { footage?: unknown } | null)?.footage,
      clearedAccounts: entry.routine.cleared_footage_accounts,
      planItemId: claimed.id,
    })

    if (outcome.ok) return await settleClipReel(ctx, { ...entry, item: claimed }, outcome)

    // Andre's rule: fall back to a carousel, record the swap, tell the client.
    await recordFallback(ctx, { ...entry, item: claimed }, {
      from: 'clip_reel',
      stage: outcome.stage,
      reason: outcome.reason,
      retryable: outcome.retryable === true,
    })
    const dispatched = await dispatchAgentTurn(ctx, { ...entry, item: claimed }, 'carousel', deps, {
      fallbackNote:
        'the planned short clip could not be used, so this is being made as a carousel instead',
    })
    return dispatched === 'dispatched' ? 'fallback_dispatched' : dispatched
  }

  const format = agentFormatFor(claimed.format)
  if (!format) {
    // Unreachable: `video_brief` returned above and every other value maps to a format. Kept as a
    // refusal rather than a default so a fifth format added to the enum stops here loudly instead of
    // being silently made as a carousel.
    return await failItem(ctx, { ...entry, item: claimed }, FAILURE_REASONS.formatMismatch,
      `no execution path for the format "${claimed.format}"`)
  }

  if (claimed.format === null) {
    // The plan named no format. Recorded, not silent — see `agentFormatFor`.
    await recordFallback(ctx, { ...entry, item: claimed }, {
      from: 'none',
      stage: 'plan',
      reason: 'the plan did not name a format, so it is being made as a carousel',
      retryable: false,
    })
  }

  return dispatchAgentTurn(ctx, { ...entry, item: claimed }, format, deps, {})
}

/** A produced-video brief: held, with the brief written onto the item for whoever picks it up. */
async function holdForVideoBrief(ctx: SweepContext, entry: SweepItem): Promise<DispatchOutcome> {
  const held = await transitionItemExecution(ctx.service, {
    itemId: entry.item.id,
    from: ['queued'],
    to: 'held',
    patch: { held_reason: HELD_REASONS.videoBriefForHuman },
  })
  if (!held) return 'lost_claim'

  // The material write is a SECOND statement, on the row the CAS just returned, so the object it
  // merges into is the freshest one this process has seen — `material` also carries `footage`, which
  // the card's footage editor writes, and a merge from a stale read would drop it.
  const material = (held.material ?? {}) as Record<string, unknown>
  const { error } = await ctx.service
    .from('daily_plan_items')
    .update({
      material: {
        ...material,
        brief: {
          headline: held.headline,
          angle: held.angle,
          bucket: held.bucket,
          sources: held.sources,
          slot_time: held.slot_time,
          note: 'A produced video. Shoot or assemble it by hand — nothing here generates one.',
          written_at: ctx.now.toISOString(),
        },
      },
    })
    .eq('id', held.id)
    .eq('execution_status', 'held')
  if (error) {
    console.error('[editorial-sweep] failed to write a video brief onto its item', {
      itemId: held.id,
      error: error.message,
    })
  }

  await recordEvent(ctx.service, {
    planId: entry.plan.id,
    itemId: held.id,
    workspaceId: entry.plan.client_workspace_id,
    eventType: 'held',
    actorKind: 'system',
    payload: { held_reason: HELD_REASONS.videoBriefForHuman, headline: held.headline },
  })

  await notifyRoutine(ctx.service, {
    ownerUserId: entry.routine.owner_user_id,
    type: 'morning_card_held',
    title: 'One piece needs a person',
    message: videoBriefMessage(held.headline),
    href: `/w/${entry.plan.client_workspace_id}/today`,
    planId: entry.plan.id,
  })
  return 'held'
}

/** The compositor made the reel. Mark it made and carry the plan's decision onto the output. */
async function settleClipReel(
  ctx: SweepContext,
  entry: SweepItem,
  outcome: Extract<ClipReelOutcome, { ok: true }>,
): Promise<DispatchOutcome> {
  const made = await transitionItemExecution(ctx.service, {
    itemId: entry.item.id,
    from: ['making'],
    to: 'made',
    patch: {
      content_output_id: outcome.contentOutputId,
      format_delivered: 'clip_reel',
      made_at: ctx.now.toISOString(),
      failure_reason: null,
    },
  })
  if (!made) return 'lost_claim'

  await recordEvent(ctx.service, {
    planId: entry.plan.id,
    itemId: made.id,
    workspaceId: entry.plan.client_workspace_id,
    eventType: 'made',
    actorKind: 'system',
    payload: {
      format_delivered: 'clip_reel',
      content_output_id: outcome.contentOutputId,
      duration_seconds: outcome.durationSeconds,
      headline: made.headline,
    },
  })

  // The reel never went through an agent turn, so the settlement watch will never see it — the
  // approval has to be stamped HERE or the piece would be refused by the approval gate at its slot.
  await stampApprovalFromPlan(ctx.service, {
    plan: entry.plan,
    item: made,
    routine: entry.routine,
    contentOutputId: outcome.contentOutputId,
  })

  return 'clip_reel'
}

/** Start the agent turn that makes a carousel or a single card. */
async function dispatchAgentTurn(
  ctx: SweepContext,
  entry: SweepItem,
  format: ExecutableFormat,
  deps: { runAgentTurn: typeof runWorkspaceAgentTurn },
  options: { fallbackNote?: string },
): Promise<DispatchOutcome> {
  const { item, plan, routine } = entry

  // An execution run researches EXACTLY the sources the client's card showed. With none, there is
  // nothing to research — and a run that went looking would write the piece from material nobody
  // saw. The refusal is the point; a search fallback is what ENG-176 settled against.
  if (directiveSourceUrls(item.sources).length === 0) {
    return failItem(ctx, entry, FAILURE_REASONS.noSources,
      'the plan carried no source link for this story, so there was nothing to research')
  }

  const instruction = buildExecutionInstruction({
    item,
    format,
    fallbackNote: options.fallbackNote ?? null,
  })

  const outcome = await deps.runAgentTurn({
    workspaceId: plan.client_workspace_id,
    ownerUserId: routine.owner_user_id,
    instruction,
    serviceClient: ctx.service,
    clientRequestId: executionClientRequestId(item.id),
  })

  if (!outcome.ok) {
    if (TERMINAL_TURN_REFUSALS.has(outcome.reason)) {
      return failItem(ctx, entry, FAILURE_REASONS.agentFailed, outcome.message)
    }
    // Infrastructure, or every compute slot busy. Back on the queue: the same `client_request_id`
    // means a retry is handed whatever task this attempt may already have created, never a second.
    const requeued = await transitionItemExecution(ctx.service, {
      itemId: item.id,
      from: ['making'],
      to: 'queued',
      patch: { failure_reason: null },
    })
    if (requeued) {
      console.warn('[editorial-sweep] execution dispatch deferred', {
        itemId: item.id,
        reason: outcome.reason,
      })
    }
    return requeued ? 'requeued' : 'lost_claim'
  }

  const stamped = await transitionItemExecution(ctx.service, {
    itemId: item.id,
    from: ['making'],
    to: 'making',
    patch: { agent_task_id: outcome.taskId, failure_reason: null },
  })

  await recordEvent(ctx.service, {
    planId: plan.id,
    itemId: item.id,
    workspaceId: plan.client_workspace_id,
    eventType: 'making',
    actorKind: 'system',
    payload: {
      agent_task_id: outcome.taskId,
      conversation_id: outcome.conversationId,
      requested_format: formatSentence(format, slideCountFor(item)),
      fallback_from: options.fallbackNote ? item.format : null,
      headline: item.headline,
    },
  })

  if (!stamped) {
    // The row left `making` under us — a pause cancelled the day between the dispatch and this
    // write. The turn is already running and will simply produce a draft nobody publishes; that is
    // the cheap direction. The event above records the task id regardless, so it is still traceable.
    console.warn('[editorial-sweep] dispatched a turn for an item that left `making`', {
      itemId: item.id,
      taskId: outcome.taskId,
    })
  }
  return 'dispatched'
}

/** Record a substitution the client can see. Never silent, never a drop. */
async function recordFallback(
  ctx: SweepContext,
  entry: SweepItem,
  detail: { from: string; stage: string; reason: string; retryable: boolean },
): Promise<void> {
  await recordEvent(ctx.service, {
    planId: entry.plan.id,
    itemId: entry.item.id,
    workspaceId: entry.plan.client_workspace_id,
    eventType: 'format_fallback',
    actorKind: 'system',
    payload: {
      from: detail.from,
      to: 'carousel',
      stage: detail.stage,
      reason: detail.reason,
      retryable: detail.retryable,
      headline: entry.item.headline,
    },
  })

  if (detail.from !== 'clip_reel') return
  await notifyRoutine(ctx.service, {
    ownerUserId: entry.routine.owner_user_id,
    type: 'system',
    title: 'A clip could not be used',
    message: formatFallbackMessage(entry.item.headline, detail.reason),
    href: `/w/${entry.plan.client_workspace_id}/today`,
    planId: entry.plan.id,
  })
}

/** The piece cannot be made. Say so on the row, in the audit trail, and in the bell. */
async function failItem(
  ctx: SweepContext,
  entry: SweepItem,
  code: (typeof FAILURE_REASONS)[keyof typeof FAILURE_REASONS],
  detail: string,
): Promise<DispatchOutcome> {
  const failed = await transitionItemExecution(ctx.service, {
    itemId: entry.item.id,
    from: ['queued', 'making'],
    to: 'failed',
    patch: { failure_reason: failureReason(code, detail) },
  })
  if (!failed) return 'lost_claim'

  await recordEvent(ctx.service, {
    planId: entry.plan.id,
    itemId: entry.item.id,
    workspaceId: entry.plan.client_workspace_id,
    eventType: 'execution_failed',
    actorKind: 'system',
    payload: { code, reason: detail, headline: entry.item.headline },
  })

  await notifyRoutine(ctx.service, {
    ownerUserId: entry.routine.owner_user_id,
    type: 'system',
    title: 'A piece could not be made',
    message: madeFailedMessage(entry.item.headline, detail),
    href: `/w/${entry.plan.client_workspace_id}/today`,
    planId: entry.plan.id,
  })
  return 'failed'
}

/** Re-exported so a caller can assert the default is the unavailable one while ENG-535 is unmerged. */
export { clipReelUnavailable }
