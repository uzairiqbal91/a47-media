import { runWorkspaceAgentTurn } from '@/lib/automation/agent-runner'
import { notifyRoutine } from '@/lib/editorial/notify'
import { recordEvent, transitionItemExecution } from '@/lib/editorial/plan-store'
import { FAILURE_REASONS, HELD_REASONS, failureReason } from '@/lib/editorial/types'
import { approvedReelCarouselFor } from '@/lib/editorial/video-carousel-swap'
import { backgroundWorkGate } from '@/lib/usage/workspace-billing'

import {
  agentFormatFor,
  buildExecutionInstruction,
  directiveSourceUrls,
  executionClientRequestId,
  formatSentence,
  type ExecutableFormat,
} from './execution-directive'
import {
  loadSweepItems,
  sliceSpent,
  type SweepContext,
  type SweepItem,
} from './sweep-context'
import { formatFallbackMessage, madeFailedMessage, videoBriefMessage } from './sweep-copy'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'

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
 * ── A video is made in morning prep, never here ──
 * ENG-1032: a `clip_reel` is made before the card goes out (`prepare-reel.ts`) and a person approves
 * the finished video. At its slot it is only RELEASED — marked made when it was approved, held
 * otherwise. It is never re-made and never swapped for a carousel. A format-less pick is still made
 * as a carousel with a recorded `format_fallback` event.
 */

/** How many queued pieces one tick looks at. Bounded; the per-workspace rule does the real limiting. */
const MAX_QUEUED_SCANNED = 100

export interface ExecutionDispatchDeps {
  runAgentTurn?: typeof runWorkspaceAgentTurn
  /** ENG-1144 — can the workspace's client account pay? Default: the live read-only check. */
  usageGate?: typeof backgroundWorkGate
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

  // ENG-1144 — pieces held because the client was out of usage: send back the ones whose usage is
  // back, close the ones whose slot has passed. Held items stay out of the queued scan below.
  await recheckUsageHolds(ctx, deps.usageGate ?? backgroundWorkGate)

  const busy = await workspacesAlreadyMaking(ctx)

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

    const outcome = await dispatchOne(ctx, entry, { runAgentTurn })
    await ctx.ledger.note(
      {
        routineId: entry.routine.id,
        workspaceId,
        planId: entry.plan.id,
        kind: 'execution',
      },
      outcome,
      { failed: outcome === 'failed' },
    )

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
  deps: { runAgentTurn: typeof runWorkspaceAgentTurn },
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

  if (item.format === 'clip_reel') return releasePreparedVideo(ctx, { ...entry, item: claimed })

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

/**
 * ENG-1032 / ENG-1030 — a morning video was made during prep, before the card went out, and a
 * person approved the FINISHED video (which also approved its output). Nothing is made here: the
 * prepared reel is marked made, and publishing posts it at its slot.
 *
 * A video with no prepared reel or no person's approval should never be queued (`decideConfirmation`
 * holds it); if one is, it is held for a person rather than made blind at the slot — the old path
 * that made the reel AFTER confirmation produced a video nobody had watched.
 */
async function releasePreparedVideo(ctx: SweepContext, entry: SweepItem): Promise<DispatchOutcome> {
  const { item } = entry
  if (!(await videoIsReleasable(ctx, item, entry.plan.client_workspace_id))) {
    const held = await transitionItemExecution(ctx.service, {
      itemId: item.id,
      from: ['making'],
      to: 'held',
      patch: { held_reason: HELD_REASONS.videoNotWatched },
    })
    if (!held) return 'lost_claim'
    await recordEvent(ctx.service, {
      planId: entry.plan.id,
      itemId: held.id,
      workspaceId: entry.plan.client_workspace_id,
      eventType: 'held',
      actorKind: 'system',
      payload: { held_reason: HELD_REASONS.videoNotWatched, headline: held.headline },
    })
    return 'held'
  }

  const made = await transitionItemExecution(ctx.service, {
    itemId: item.id,
    from: ['making'],
    to: 'made',
    patch: {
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
      content_output_id: made.content_output_id,
      prepared: true,
      headline: made.headline,
    },
  })
  return 'clip_reel'
}

/**
 * ENG-1032 review — a video is released only when ALL of these hold: its reel finished (`ready`),
 * the story points at that reel's piece, a person approved the finished video on the item, and the
 * piece itself is approved. Anything less is held for a person — never marked made and then refused
 * at its slot as "failed".
 */
async function videoIsReleasable(ctx: SweepContext, item: SweepItem['item'], workspaceId: string): Promise<boolean> {
  if (!item.content_output_id || !item.video_approved_at) return false
  // ENG-1373 — a person approved the video carousel of this reel's own clip: that is the video that
  // posts in this slot (in place of the reel), so the reel itself need not be approved.
  if (await approvedReelCarouselFor(ctx.service, workspaceId, item)) return true
  const [{ data: reel }, { data: output }] = await Promise.all([
    ctx.service.from('editorial_reels').select('status, content_output_id, video_url').eq('plan_item_id', item.id).maybeSingle(),
    ctx.service.from('content_outputs').select('review_status, video_url').eq('id', item.content_output_id).maybeSingle(),
  ])
  const r = reel as { status?: string; content_output_id?: string | null; video_url?: string | null } | null
  const piece = output as { review_status?: string; video_url?: string | null } | null
  return r?.status === 'ready'
    && r.content_output_id === item.content_output_id
    && piece?.review_status === 'approved'
    // The piece carries the very video the reviewer watched (ENG-1039).
    && piece.video_url === r.video_url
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
    // ENG-1144 — the client account has no usage left: hold with the reason on the card, not back
    // onto the queue (where it would be re-claimed every minute and crowd the scan window).
    if (outcome.reason === 'out_of_usage') return holdForUsage(ctx, entry)
    // ENG-1292 — its task waits for a person: held (never requeued, never blocking the workspace's
    // other pieces), the task left as it is for the team.
    if (outcome.reason === 'task_needs_attention') return holdForAttention(ctx, entry, outcome.message, outcome.taskId ?? null)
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
      requested_format: formatSentence(format),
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

// ── ENG-1144: pieces waiting for usage ───────────────────────────────────────────────────────

/** How long a usage hold waits before the sweep looks at the client's usage again. */
export const USAGE_HOLD_RECHECK_MS = 60 * 60 * 1000
/** Usage holds looked at per tick. */
const MAX_USAGE_HOLDS_SCANNED = 50
/** A held piece with no slot time is closed once its plan is this old. */
export const USAGE_HOLD_MAX_MS = 48 * 60 * 60 * 1000

async function holdForUsage(ctx: SweepContext, entry: SweepItem): Promise<DispatchOutcome> {
  const held = await transitionItemExecution(ctx.service, {
    itemId: entry.item.id,
    from: ['making'],
    to: 'held',
    patch: { held_reason: HELD_REASONS.clientOutOfUsage, updated_at: ctx.now.toISOString() },
  })
  if (!held) return 'lost_claim'
  await recordEvent(ctx.service, {
    planId: entry.plan.id,
    itemId: held.id,
    workspaceId: entry.plan.client_workspace_id,
    eventType: 'held',
    actorKind: 'system',
    payload: { held_reason: HELD_REASONS.clientOutOfUsage, headline: held.headline },
  })
  return 'held'
}

async function holdForAttention(ctx: SweepContext, entry: SweepItem, message: string, taskId: string | null): Promise<DispatchOutcome> {
  const held = await transitionItemExecution(ctx.service, {
    itemId: entry.item.id,
    from: ['making'],
    to: 'held',
    // The task is named on the piece, so a person can go from either one to the other.
    patch: { held_reason: HELD_REASONS.agentTaskNeedsAttention, ...(taskId ? { agent_task_id: taskId } : {}), updated_at: ctx.now.toISOString() },
  })
  if (!held) return 'lost_claim'
  console.warn('[editorial-sweep] held: its agent task needs a person', { itemId: held.id, message })
  // The card says the team was alerted: true for every status, not only the reconciler's
  // (a stopped or finished task with no run raises nothing there).
  await reportOpsAlert(ctx.service, {
    kind: 'editorial_piece_task_stuck',
    dedupeKey: held.id,
    message: `A morning piece is held: its agent task cannot be started. ${message}`,
    context: { itemId: held.id, planId: entry.plan.id, workspaceId: entry.plan.client_workspace_id, taskId },
  }).catch(() => undefined)
  await recordEvent(ctx.service, {
    planId: entry.plan.id,
    itemId: held.id,
    workspaceId: entry.plan.client_workspace_id,
    eventType: 'held',
    actorKind: 'system',
    payload: { held_reason: HELD_REASONS.agentTaskNeedsAttention, headline: held.headline, message },
  })
  return 'held'
}

interface UsageHoldRow {
  id: string
  plan_id: string
  client_workspace_id: string
  slot_at: string | null
  headline: string | null
}

/**
 * At most once an hour per held piece: its slot has passed → closed (never made late); the client
 * can pay again → back to `queued`; otherwise it waits another hour. Nothing here spends.
 */
export async function recheckUsageHolds(
  ctx: SweepContext,
  gate: typeof backgroundWorkGate = backgroundWorkGate,
): Promise<{ released: number; expired: number; waiting: number }> {
  const counts = { released: 0, expired: 0, waiting: 0 }
  const due = new Date(ctx.now.getTime() - USAGE_HOLD_RECHECK_MS).toISOString()
  const { data, error } = await ctx.service
    .from('daily_plan_items')
    .select('id, plan_id, client_workspace_id, slot_at, headline')
    .eq('execution_status', 'held')
    .eq('held_reason', HELD_REASONS.clientOutOfUsage)
    .lte('updated_at', due)
    .order('updated_at', { ascending: true })
    .limit(MAX_USAGE_HOLDS_SCANNED)
  if (error) {
    console.error('[editorial-sweep] usage-hold read failed', { error: error.message })
    return counts
  }

  const rows = (data ?? []) as UsageHoldRow[]
  if (rows.length === 0) return counts
  // The plans behind them: whose routine (a stopped routine's pieces are never released) and how old.
  const { data: planRows } = await ctx.service
    .from('daily_plans')
    .select('id, routine_id, created_at')
    .in('id', [...new Set(rows.map((row) => row.plan_id))])
  const plans = new Map(((planRows ?? []) as Array<{ id: string; routine_id: string; created_at: string }>).map((plan) => [plan.id, plan]))

  const canPay = new Map<string, boolean>()
  for (const row of rows) {
    const plan = plans.get(row.plan_id)
    const slotPassed = row.slot_at
      ? Date.parse(row.slot_at) < ctx.now.getTime()
      // No slot time: held at most USAGE_HOLD_MAX_MS from its plan's creation.
      : Boolean(plan && Date.parse(plan.created_at) + USAGE_HOLD_MAX_MS < ctx.now.getTime())
    if (slotPassed) {
      const expired = await transitionItemExecution(ctx.service, {
        itemId: row.id,
        from: ['held'],
        to: 'failed',
        patch: {
          held_reason: null,
          failure_reason: failureReason(
            FAILURE_REASONS.clientOutOfUsage,
            'Its time passed while the weekly usage was used up, so it was not made.',
          ),
        },
      })
      if (expired) {
        counts.expired += 1
        await recordEvent(ctx.service, {
          planId: row.plan_id,
          itemId: row.id,
          workspaceId: row.client_workspace_id,
          eventType: 'execution_failed',
          actorKind: 'system',
          payload: { code: FAILURE_REASONS.clientOutOfUsage, headline: row.headline },
        })
      }
      continue
    }
    // A paused or stopped routine's piece stays held; it is closed when its time passes.
    if (!plan || !ctx.routines.has(plan.routine_id)) {
      counts.waiting += 1
      continue
    }
    if (!canPay.has(row.client_workspace_id)) {
      const decision = await gate(ctx.service, { workspaceId: row.client_workspace_id, cents: 1 })
      canPay.set(row.client_workspace_id, decision.run)
    }
    if (canPay.get(row.client_workspace_id)) {
      const released = await transitionItemExecution(ctx.service, {
        itemId: row.id,
        from: ['held'],
        to: 'queued',
        patch: { held_reason: null },
      })
      if (released) counts.released += 1
    } else {
      // Look again in an hour.
      await transitionItemExecution(ctx.service, {
        itemId: row.id,
        from: ['held'],
        to: 'held',
        patch: { held_reason: HELD_REASONS.clientOutOfUsage, updated_at: ctx.now.toISOString() },
      })
      counts.waiting += 1
    }
  }
  return counts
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
