import type { SupabaseClient } from '@supabase/supabase-js'

import {
  carouselQaHasHardBlocker,
  carouselRequiresQaEvidence,
  readCarouselQaFromCarouselCopy,
} from '@/lib/content/carousel-qa-snapshot'
import { notifyRoutine } from '@/lib/editorial/notify'
import { recordEvent, transitionItemExecution } from '@/lib/editorial/plan-store'
import { FAILURE_REASONS, failureReason } from '@/lib/editorial/types'

import { stampApprovalFromPlan } from './approve-from-plan'
import {
  agentFormatFor,
  formatSentence,
  slideCountFor,
  type ExecutableFormat,
} from './execution-directive'
import {
  loadSweepItems,
  sliceSpent,
  type SweepContext,
  type SweepItem,
} from './sweep-context'
import { madeFailedMessage } from './sweep-copy'

/**
 * ENG-534 (ENG-529 U4) — settle the agent turns the execution run started.
 *
 * ── The two things this file will not do ──
 * It will not mark a piece `made` on the agent's word alone, and it will not let a plan that said
 * one format deliver another. A turn reporting `completed` is a claim about the RUN, not about the
 * artefact: what the sweep enforces is what is actually on the `content_outputs` row — the slide
 * images, the carousel copy, and the ENG-197 QA gate that says every slide really rendered. A piece
 * that fails any of those is a RECORDED FAILURE with the reason on the row, never a quiet
 * substitution, because the alternative is a client's Instagram account receiving something their
 * card never described.
 *
 * ── Finding the piece a turn made ──
 * `runs.metadata->>agent_task_id`, stamped at the one `runs` insert by ENG-534 (see
 * `PrepareRunInput.agentTaskId`). Before that stamp existed the strongest link available was
 * `agent_tasks.conversation_id → runs.conversation_id`, which is CONVERSATION-grained — one
 * conversation holds many turns, and one turn can generate more than once — and is a column an
 * authenticated owner can UPDATE. `runs.metadata` is server-managed (42501 on a non-service write),
 * so this pointer cannot be moved by anyone but us.
 *
 * ── What "the format that was asked for" means without storing it ──
 * `agentFormatFor` derives it from the row: a `clip_reel` item that has an `agent_task_id` is
 * necessarily the recorded carousel fallback, because the compositor runs inline and never creates a
 * task. Deriving beats storing here — a stored copy of "what we dispatched" is one more thing that
 * can go stale against what was actually dispatched.
 */

/**
 * How long a piece may sit in `making` with NO agent task behind it before the reaper closes it.
 *
 * Forty-five minutes. It applies only when the task row is absent — a task that exists and is still
 * running belongs to `/api/cron/agent-reconcile`, which is the one thing allowed to decide a durable
 * turn is dead. Two reapers racing over the same turn is how an in-flight run gets failed twice and
 * a piece nobody looked at gets called broken.
 */
export const STALE_MAKING_MS = 45 * 60 * 1000

const MAX_MAKING_SCANNED = 100

/** The `agent_tasks` columns this sweep reads. Names verified against the live table. */
const TASK_COLUMNS = 'id, status, status_reason, last_error_message, error, finished_at, updated_at'

/** `content_outputs` columns the format gate and the approval need. */
const OUTPUT_COLUMNS =
  'id, run_id, client_workspace_id, review_status, generated_image_urls, carousel_copy, video_url, created_at, is_current'

interface AgentTaskProbe {
  id: string
  status: string
  status_reason: string | null
  last_error_message: string | null
  error: string | null
}

interface OutputProbe {
  id: string
  generated_image_urls: unknown
  carousel_copy: unknown
  video_url: string | null
  review_status: string | null
}

export interface SettlementWatchSummary {
  making: number
  made: number
  failed: number
  mismatched: number
  stale: number
  /** Still running. The durable runtime owns them; this sweep only looked. */
  waiting: number
}

const EMPTY: SettlementWatchSummary = {
  making: 0,
  made: 0,
  failed: 0,
  mismatched: 0,
  stale: 0,
  waiting: 0,
}

export async function runSettlementWatch(ctx: SweepContext): Promise<SettlementWatchSummary> {
  const summary = { ...EMPTY }

  const items = await loadSweepItems(ctx, {
    statuses: ['making'],
    orderBy: { column: 'updated_at', ascending: true },
    limit: MAX_MAKING_SCANNED,
  })
  summary.making = items.length

  for (const entry of items) {
    if (sliceSpent(ctx, 'settlement')) break
    const outcome = await settleOne(ctx, entry)

    // `waiting` is not written to the ledger: a run row per tick per routine that merely LOOKED at a
    // piece still being made would bury the ticks where something actually happened.
    if (outcome !== 'waiting') {
      await ctx.ledger.note(
        {
          routineId: entry.routine.id,
          workspaceId: entry.plan.client_workspace_id,
          planId: entry.plan.id,
          kind: 'execution',
        },
        outcome,
        { failed: outcome !== 'made' },
      )
    }

    if (outcome === 'made') summary.made += 1
    else if (outcome === 'failed') summary.failed += 1
    else if (outcome === 'format_mismatch') {
      summary.failed += 1
      summary.mismatched += 1
    } else if (outcome === 'stale') {
      summary.failed += 1
      summary.stale += 1
    } else summary.waiting += 1
  }

  return summary
}

type SettleOutcome = 'made' | 'failed' | 'format_mismatch' | 'stale' | 'waiting'

async function settleOne(ctx: SweepContext, entry: SweepItem): Promise<SettleOutcome> {
  const { item } = entry
  const ageMs = ctx.now.getTime() - new Date(item.updated_at).getTime()

  if (!item.agent_task_id) {
    // Dispatch died between the `making` CAS and stamping the task id. The `client_request_id` is
    // derivable from the item, so a task may well exist — but nothing here can find it, and the
    // dispatch sweep will not retry an item that is no longer `queued`. Give it the reaper's window
    // and then close it honestly.
    if (ageMs < STALE_MAKING_MS) return 'waiting'
    return failStale(ctx, entry, 'no agent run was ever recorded for it')
  }

  const task = await readTask(ctx.service, item.agent_task_id)

  if (!task) {
    if (ageMs < STALE_MAKING_MS) return 'waiting'
    return failStale(ctx, entry, 'the run that was making it is gone')
  }

  if (task.status === 'failed') {
    return failItem(
      ctx,
      entry,
      FAILURE_REASONS.agentFailed,
      task.last_error_message || task.error || task.status_reason || 'the run reported a failure',
    )
  }

  if (task.status === 'cancelled') {
    return failItem(
      ctx,
      entry,
      FAILURE_REASONS.agentCancelled,
      task.status_reason || task.last_error_message || 'the run was cancelled',
    )
  }

  if (task.status !== 'completed') {
    // Still running, waiting, dispatching or awaiting reconciliation. `/api/cron/agent-reconcile`
    // is the ONLY thing that decides a durable turn is dead; this sweep never races it.
    if (ageMs >= STALE_MAKING_MS) {
      console.warn('[editorial-sweep] a piece has been making for a long time, with a live run', {
        itemId: item.id,
        taskId: task.id,
        taskStatus: task.status,
        ageMinutes: Math.round(ageMs / 60_000),
      })
    }
    return 'waiting'
  }

  const output = await findOutputForTask(ctx.service, task.id, entry.plan.client_workspace_id)
  if (!output) {
    // The turn finished and made nothing. That is what the execution directive ASKS for when the
    // named format cannot be produced ("stop and say why"), so it is a real outcome and not an
    // internal error — recorded as a failure with the run's own last word.
    return failItem(
      ctx,
      entry,
      FAILURE_REASONS.outputMissing,
      task.status_reason || 'the run finished without producing a piece',
    )
  }

  const expected = agentFormatFor(item.format)
  if (!expected) {
    return failItem(ctx, entry, FAILURE_REASONS.formatMismatch,
      `there is no execution path for the format "${item.format}"`)
  }

  const verdict = checkFormat(output, expected, slideCountFor(item))
  if (!verdict.ok) {
    await recordEvent(ctx.service, {
      planId: entry.plan.id,
      itemId: item.id,
      workspaceId: entry.plan.client_workspace_id,
      eventType: 'format_mismatch',
      actorKind: 'system',
      payload: {
        expected: formatSentence(expected, slideCountFor(item)),
        got: verdict.got,
        content_output_id: output.id,
        headline: item.headline,
      },
    })
    const failed = await failItem(
      ctx,
      entry,
      verdict.code,
      `we asked for ${formatSentence(expected, slideCountFor(item))} and got ${verdict.got}`,
    )
    return failed === 'failed' ? 'format_mismatch' : failed
  }

  // ENG-552 item 5 — the right shape, a different length. Recorded and the piece goes out.
  //
  // ⚠ RECORDED, NOT YET SURFACED. Nothing reads `daily_plan_events` for this type: the weekly
  // review does not query the table and no component renders `TodayView.events`. This is the
  // measurement step — before ENG-552 the count was unenforced and unmeasured, so there was no way
  // to know whether the renderer systematically comes up short — and the reader is a follow-up
  // (ENG-552 item 5b). Until then the rows are only reachable by SQL, which is worth saying out
  // loud rather than leaving a future reader to discover.
  //
  // Written BEFORE the approval and the `made` flip, so a crash between them leaves a divergence
  // recorded for a piece that is redone rather than a piece that went out with no record of it.
  // `recordEvent` swallows its own failures, so this cannot cost the settlement either way.
  if (verdict.slideCountDivergence) {
    await recordEvent(ctx.service, {
      planId: entry.plan.id,
      itemId: item.id,
      workspaceId: entry.plan.client_workspace_id,
      eventType: 'slide_count_divergence',
      actorKind: 'system',
      payload: {
        // `requested` is what the EXECUTOR WAS TOLD — `slideCountFor(item)`, the same defaulted and
        // clamped number `buildExecutionInstruction` puts in the directive. `plan_slide_count` is
        // the plan's own raw column beside it, so a reader can tell "the plan said nothing and we
        // asked for the default 7" from "the plan said 12 and we clamped it to 10". One without
        // the other is a number nobody can interpret a year from now.
        requested: verdict.slideCountDivergence.requested,
        plan_slide_count: item.slide_count ?? null,
        delivered: verdict.slideCountDivergence.delivered,
        content_output_id: output.id,
        headline: item.headline,
      },
    })
  }

  // ENG-609 — the same shape as the divergence above: recorded, and the piece goes out. See
  // `FormatVerdict.endCardMissing` for why this does not fail yet. Reachable by SQL only, like
  // `slide_count_divergence`.
  if (verdict.endCardMissing) {
    await recordEvent(ctx.service, {
      planId: entry.plan.id,
      itemId: item.id,
      workspaceId: entry.plan.client_workspace_id,
      eventType: 'end_card_missing',
      actorKind: 'system',
      payload: {
        delivered_role: verdict.endCardMissing.delivered_role,
        content_output_id: output.id,
        headline: item.headline,
      },
    })
  }

  // Approval BEFORE the `made` flip, deliberately. A crash between the two leaves the item still
  // `making`, which the next tick redoes — and `stampApprovalFromPlan` is idempotent, so redoing it
  // is free. The other order leaves a `made` piece with no approval, which the publish gate refuses
  // at its slot and the client is told their piece was rejected when nobody rejected anything.
  await stampApprovalFromPlan(ctx.service, {
    plan: entry.plan,
    item,
    routine: entry.routine,
    contentOutputId: output.id,
  })

  const made = await transitionItemExecution(ctx.service, {
    itemId: item.id,
    from: ['making'],
    to: 'made',
    patch: {
      content_output_id: output.id,
      format_delivered: expected,
      made_at: ctx.now.toISOString(),
      failure_reason: null,
    },
  })
  if (!made) return 'waiting'

  await recordEvent(ctx.service, {
    planId: entry.plan.id,
    itemId: item.id,
    workspaceId: entry.plan.client_workspace_id,
    eventType: 'made',
    actorKind: 'system',
    payload: {
      content_output_id: output.id,
      format_delivered: expected,
      planned_format: item.format,
      agent_task_id: task.id,
      headline: item.headline,
    },
  })
  return 'made'
}

async function readTask(service: SupabaseClient, taskId: string): Promise<AgentTaskProbe | null> {
  const { data, error } = await service
    .from('agent_tasks')
    .select(TASK_COLUMNS)
    .eq('id', taskId)
    .maybeSingle()

  // A read failure is NOT "the task is gone". Reporting it as absent would let the 45-minute reaper
  // fail a piece over our own outage, which is the ENG-421 R8 rule applied to a run.
  if (error) throw new Error(`agent_tasks read failed: ${error.message}`)
  return (data as AgentTaskProbe | null) ?? null
}

/**
 * The `content_outputs` row an agent turn produced.
 *
 * Two hops: `runs` by the task pointer, then the current output on those runs, newest first. Scoped
 * to the WORKSPACE as well, so a pointer that somehow named another client's run cannot hand this
 * plan an output that is not its own.
 */
async function findOutputForTask(
  service: SupabaseClient,
  taskId: string,
  workspaceId: string,
): Promise<OutputProbe | null> {
  const { data: runRows, error: runError } = await service
    .from('runs')
    .select('id, client_workspace_id, created_at')
    .eq('metadata->>agent_task_id', taskId)
    .order('created_at', { ascending: false })
    .limit(10)

  if (runError) throw new Error(`runs task-pointer read failed: ${runError.message}`)
  const runIds = ((runRows ?? []) as { id: string; client_workspace_id: string | null }[])
    .filter((run) => run.client_workspace_id === workspaceId)
    .map((run) => run.id)
  if (runIds.length === 0) return null

  const { data, error } = await service
    .from('content_outputs')
    .select(OUTPUT_COLUMNS)
    .in('run_id', runIds)
    .eq('is_current', true)
    .order('created_at', { ascending: false })
    .limit(1)

  if (error) throw new Error(`content_outputs task read failed: ${error.message}`)
  return (((data ?? []) as unknown as OutputProbe[])[0]) ?? null
}

export interface FormatVerdict {
  ok: boolean
  /** What we actually got, in plain words, for the failure message and the event payload. */
  got: string
  code: typeof FAILURE_REASONS.formatMismatch | typeof FAILURE_REASONS.carouselQa
  /**
   * ENG-552 item 5 — set when the piece is the right SHAPE but a different length.
   *
   * NEVER makes `ok` false. The slide count was unenforced entirely (a carousel passed on "two or
   * more"), and the message already quoted the number the check ignored — but the only mechanism
   * available was `format_mismatch`, which FAILS the item, and binning a rendered carousel one
   * slide short destroys work that is basically fine.
   *
   * So it is recorded and the piece goes out. Absent when the count matched, so a caller can tell
   * "as asked" from "close enough" without re-deriving it.
   */
  slideCountDivergence?: { requested: number; delivered: number }
  /**
   * ENG-609 — a single card whose second slide is not the brand end card.
   *
   * RECORDED, NOT FAILED — for now. The gate is right to fail a shape the client did not approve,
   * and this will fail once a prod run has shown the end card arriving through the routine (ENG-609
   * step 2b). Failing it in the same change that first asks the model for the flag is the ENG-601
   * U7b shape: the directive permits, the gate prohibits, the gate wins, and the client gets a
   * blank day. Six single cards already made carry no end card; none is re-checked (`held` is
   * never re-gated), and a new one made without it goes out as it would have last week, with THIS
   * on record. Absent when the end card was delivered.
   */
  endCardMissing?: { delivered_role: string | null }
}

/**
 * Does this output match the format the plan asked for?
 *
 * ── `generated_image_urls` is compacted on one renderer and gappy on the other ──
 * `html_css` writes `urls.filter(Boolean)`; the `ai_reference` selection RPC writes a
 * POSITION-ALIGNED array with `''` for a slide that did not render. Counting `.length` would score a
 * half-rendered `ai_reference` carousel as complete, so every count here is on `.filter(Boolean)`.
 *
 * ── The QA gate is a separate verdict, not a format mismatch ──
 * "You made the wrong shape" and "the slides did not render" are different facts with different
 * remedies, and folding them into one message would tell a client their carousel was the wrong
 * format when what actually happened is that a render failed. The gate itself is
 * `carouselRequiresQaEvidence` / `carouselQaHasHardBlocker`, unchanged and shared with the two HTTP
 * publish surfaces — this unit does not get its own opinion about carousel quality.
 */
export function checkFormat(
  output: OutputProbe,
  expected: ExecutableFormat,
  /**
   * ENG-552 item 5 — the slide count the plan ASKED for.
   *
   * The verdict reports a shortfall in {@link FormatVerdict.slideCountDivergence}; it never turns
   * one into `ok: false`. See that field for why.
   */
  requestedSlides?: number,
): FormatVerdict {
  const images = Array.isArray(output.generated_image_urls)
    ? (output.generated_image_urls as unknown[]).filter(
        (url): url is string => typeof url === 'string' && url.trim().length > 0,
      )
    : []
  const copy = (output.carousel_copy ?? null) as { slides?: unknown } | null
  const slideRows = Array.isArray(copy?.slides) ? (copy.slides as unknown[]) : []
  const slides = slideRows.length

  let endCardMissing: FormatVerdict['endCardMissing']
  if (expected === 'single_card') {
    if (images.length !== 2 || slides !== 2) {
      return {
        ok: false,
        got: describeOutput(images.length, slides, output.video_url),
        code: FAILURE_REASONS.formatMismatch,
      }
    }
    // The DELIVERED contract, read from the row: the copy pass persists the end card as the
    // `close_cta` archetype role on the last slide, and the renderer selects the closer from the
    // same field. A request echo would only say what was asked for.
    const lastRole = (slideRows[1] as { copy_policy?: { archetype_role?: unknown } } | null)
      ?.copy_policy?.archetype_role
    if (lastRole !== 'close_cta') {
      endCardMissing = { delivered_role: typeof lastRole === 'string' ? lastRole : null }
    }
  } else if (images.length < 2 || slides < 2) {
    return {
      ok: false,
      got: describeOutput(images.length, slides, output.video_url),
      code: FAILURE_REASONS.formatMismatch,
    }
  }

  if (carouselRequiresQaEvidence(output.carousel_copy)) {
    const qa = readCarouselQaFromCarouselCopy(output.carousel_copy)
    if (!qa) {
      return {
        ok: false,
        got: 'slides that were never verified after rendering',
        code: FAILURE_REASONS.carouselQa,
      }
    }
    if (carouselQaHasHardBlocker(qa)) {
      return {
        ok: false,
        got: `slides with render or copy failures (${qa.reasonCodes.join(', ') || qa.status})`,
        code: FAILURE_REASONS.carouselQa,
      }
    }
  }

  // ENG-552 item 5. Carousels only: a `single_card` is exactly two by definition and is already
  // enforced above, so a "divergence" there would be the mismatch this block is not about.
  const divergence =
    expected !== 'single_card'
      && typeof requestedSlides === 'number'
      && images.length !== requestedSlides
      ? { requested: requestedSlides, delivered: images.length }
      : undefined

  return {
    ok: true,
    got: `${images.length} rendered slides`,
    code: FAILURE_REASONS.formatMismatch,
    ...(divergence ? { slideCountDivergence: divergence } : {}),
    ...(endCardMissing ? { endCardMissing } : {}),
  }
}

function describeOutput(images: number, slides: number, videoUrl: string | null): string {
  if (videoUrl) return 'a video'
  if (images === 0 && slides === 0) return 'a piece with no slides at all'
  if (images === 0) return `${slides} written slides but no rendered images`
  return images === 1 ? 'a single image' : `${images} rendered slides`
}

async function failStale(ctx: SweepContext, entry: SweepItem, detail: string): Promise<SettleOutcome> {
  const outcome = await failItem(ctx, entry, FAILURE_REASONS.staleMaking, detail)
  return outcome === 'failed' ? 'stale' : outcome
}

async function failItem(
  ctx: SweepContext,
  entry: SweepItem,
  code: (typeof FAILURE_REASONS)[keyof typeof FAILURE_REASONS],
  detail: string,
): Promise<SettleOutcome> {
  const failed = await transitionItemExecution(ctx.service, {
    itemId: entry.item.id,
    from: ['making'],
    to: 'failed',
    patch: { failure_reason: failureReason(code, detail) },
  })
  if (!failed) return 'waiting'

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
