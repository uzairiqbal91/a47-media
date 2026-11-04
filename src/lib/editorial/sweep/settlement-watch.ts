import type { SupabaseClient } from '@supabase/supabase-js'

import { plainReasonOrNull } from '@/lib/editorial/plain-reason'
import {
  carouselQaHasHardBlocker,
  carouselRequiresQaEvidence,
  readCarouselQaFromCarouselCopy,
} from '@/lib/content/carousel-qa-snapshot'
import { notifyRoutine } from '@/lib/editorial/notify'
import { recordEvent, transitionItemExecution } from '@/lib/editorial/plan-store'
import { FAILURE_REASONS, HELD_REASONS, failureReason } from '@/lib/editorial/types'

import { stampApprovalFromPlan } from './approve-from-plan'
import { undoPlanStampForTakenBack } from '@/lib/editorial/take-back-approval'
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
import { heldLine, heldMessage, madeFailedMessage } from './sweep-copy'
import { hostOf, replaceUnreadablePick, unreadablePlannedSources } from './unreadable-swap'
import { startAcceptedMorningExtras } from '@/lib/editorial/morning-slideshow'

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
const TASK_COLUMNS = 'id, status, status_reason, last_error_message, error, output, finished_at, updated_at'

/** `content_outputs` columns the format gate and the approval need. */
const OUTPUT_COLUMNS =
  'id, run_id, client_workspace_id, review_status, generated_image_urls, carousel_copy, video_url, created_at, is_current'

interface AgentTaskProbe {
  id: string
  status: string
  status_reason: string | null
  last_error_message: string | null
  error: string | null
  /** `{ nothingNew: true }` when a strict scheduled window found nothing new (ENG-991, agent-turn.ts). */
  output?: unknown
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
  /** ENG-991 — held because the scheduled run found nothing new in its window. */
  held: number
  /** Still running. The durable runtime owns them; this sweep only looked. */
  waiting: number
}

const EMPTY: SettlementWatchSummary = {
  making: 0,
  made: 0,
  failed: 0,
  mismatched: 0,
  stale: 0,
  held: 0,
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

  // ENG-620 — one bulk read for tasks / runs / outputs for the whole tick. The previous shape did
  // two `content_outputs` (and two `runs`) round-trips PER making item; on a busy minute that was
  // up to `MAX_MAKING_SCANNED` near-full heap walks of a table the planner often seq-scans.
  const lookups = await loadSettlementLookups(ctx.service, items)

  for (const entry of items) {
    if (sliceSpent(ctx, 'settlement')) break
    const outcome = await settleOne(ctx, entry, lookups)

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
        { failed: outcome !== 'made' && outcome !== 'held' },
      )
    }

    if (outcome === 'made') summary.made += 1
    else if (outcome === 'held') summary.held += 1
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

/** "nst.com.my", "a.com and b.com" — the sites of the links a run could not read. */
function unreadableSites(urls: readonly string[]): string {
  const hosts = [...new Set(urls.map(hostOf).filter((host): host is string => Boolean(host)))]
  return hosts.length <= 1 ? hosts.join('') : `${hosts.slice(0, -1).join(', ')} and ${hosts[hosts.length - 1]}`
}

type SettleOutcome = 'made' | 'failed' | 'format_mismatch' | 'stale' | 'waiting' | 'held'

/**
 * Prefetched task + output rows for one settlement tick (ENG-620).
 *
 * Absence from either map means the same thing the per-item readers used to return as `null`:
 * the row is not there. Callers must not fall back to a second query — that would reintroduce the
 * scan storm this exists to remove.
 */
interface SettlementLookups {
  tasksById: Map<string, AgentTaskProbe>
  outputByTaskId: Map<string, OutputProbe>
}

async function settleOne(
  ctx: SweepContext,
  entry: SweepItem,
  lookups: SettlementLookups,
): Promise<SettleOutcome> {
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

  const task = lookups.tasksById.get(item.agent_task_id) ?? null

  if (!task) {
    if (ageMs < STALE_MAKING_MS) return 'waiting'
    return failStale(ctx, entry, 'the run that was making it is gone')
  }

  if (task.status === 'failed') {
    const outcome = await failItem(
      ctx,
      entry,
      FAILURE_REASONS.agentFailed,
      task.last_error_message || task.error || task.status_reason || 'the run reported a failure',
    )
    if (outcome === 'failed') await replaceUnreadablePick(ctx, entry, task.id)
    return outcome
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

  const output = lookups.outputByTaskId.get(task.id) ?? null
  if (!output && taskFoundNothingNew(task)) return holdNothingNew(ctx, entry)
  if (!output) {
    // The turn finished and made nothing. That is what the execution directive ASKS for when the
    // named format cannot be produced ("stop and say why"), so it is a real outcome and not an
    // internal error — recorded as a failure with the run's own last word.
    // ENG-1357 — when the run stopped because a planned source could not be opened, the card says
    // which site, rather than "the run finished without producing a piece".
    // Read once, for this sentence and the swap below. A failed read only costs the sentence.
    const unreadable = await unreadablePlannedSources(ctx.service, item, task.id).catch(() => null)
    const sites = unreadable ? unreadableSites(unreadable) : ''
    const outcome = await failItem(
      ctx,
      entry,
      FAILURE_REASONS.outputMissing,
      task.status_reason || (sites
        ? `the source link could not be read (${sites}), so nothing was made from it`
        // ENG-1580 — the run's own reason when it stopped on purpose (`output.stopReason`).
        : taskStopReason(task) ?? 'the run finished without producing a piece'),
    )
    // ENG-1131 — a pick that died on an unreadable source gets a backup waiting for Approve.
    if (outcome === 'failed') await replaceUnreadablePick(ctx, entry, task.id, unreadable ?? undefined)
    return outcome
  }

  const expected = agentFormatFor(item.format)
  if (!expected) {
    return failItem(ctx, entry, FAILURE_REASONS.formatMismatch,
      `there is no execution path for the format "${item.format}"`)
  }

  const verdict = checkFormat(output, expected, slideCountFor(item))
  if (!verdict.ok) {
    // ENG-615 — a carousel that failed because slides did not render gets the per-slide truth from
    // the render variant, replacing "no rendered images" with "slide 2 was refused by the image
    // model's safety filter". Lazy (only on failure) and best-effort — a read failure leaves the
    // count-based `got` in place. The verdict CODE and the settle OUTCOME are unchanged.
    const got =
      (expected === 'carousel' || expected === 'single_card')
        ? (await describeRenderShortfall(ctx.service, output.id)) ?? verdict.got
        : verdict.got
    await recordEvent(ctx.service, {
      planId: entry.plan.id,
      itemId: item.id,
      workspaceId: entry.plan.client_workspace_id,
      eventType: 'format_mismatch',
      actorKind: 'system',
      payload: {
        expected: formatSentence(expected),
        got,
        content_output_id: output.id,
        headline: item.headline,
      },
    })
    const failed = await failItem(
      ctx,
      entry,
      verdict.code,
      `we asked for ${formatSentence(expected)} and got ${got}`,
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
        // `requested` is the plan's guess, defaulted and clamped (`slideCountFor(item)`). Since
        // ENG-1277 the executor is not told it and sizes by the article, so a divergence here is the
        // re-count working, not a shortfall. `plan_slide_count` is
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

  // Approval BEFORE the `made` flip, deliberately. A crash between the two leaves the item still
  // `making`, which the next tick redoes — and `stampApprovalFromPlan` is idempotent, so redoing it
  // is free. The other order leaves a `made` piece with no approval, which the publish gate refuses
  // at its slot and the client is told their piece was rejected when nobody rejected anything.
  await stampApprovalFromPlan(ctx.service, {
    plan: entry.plan,
    item,
    routine: entry.routine,
    contentOutputId: output.id,
    // A clip reel's carousel fallback is a carousel (ENG-1030 holds only the video itself).
    deliveredFormat: expected,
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
      // ENG-1024 — the maker re-sizes a carousel against the full article, so the card's
      // "Carousel · N slides" must show what was made; the event above keeps what was planned.
      ...(verdict.slideCountDivergence ? { slide_count: verdict.slideCountDivergence.delivered } : {}),
    },
  })
  if (!made) return 'waiting'
  // ENG-1862 — a person took the approval back while it was being made: it waits for them now, and a
  // stamp that raced the take-back is undone (only the plan's own: `reviewed_by` is NULL on it).
  if (made.approval_taken_back_at) {
    await holdTakenBack(ctx, entry, output.id)
    return 'held'
  }
  // ENG-1197 — now the item points at its carousel: one approved here (or already) whose photo
  // slideshow a person accepted on the card is made now. Never throws.
  await startAcceptedMorningExtras(ctx.service, output.id)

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

async function holdTakenBack(ctx: SweepContext, entry: SweepItem, contentOutputId: string): Promise<void> {
  // A stamp that raced the take-back is undone whichever hold wins (this one, or the publish sweep's).
  await undoPlanStampForTakenBack(ctx.service, contentOutputId)
  // Only while still taken back: a person who approved it again in between has the last word.
  const held = await transitionItemExecution(ctx.service, {
    itemId: entry.item.id,
    from: ['made'],
    to: 'held',
    patch: { held_reason: HELD_REASONS.approvalTakenBack },
    whereNotNull: ['approval_taken_back_at'],
  })
  if (!held) return
  await recordEvent(ctx.service, {
    planId: entry.plan.id,
    itemId: entry.item.id,
    workspaceId: entry.plan.client_workspace_id,
    eventType: 'held',
    actorKind: 'system',
    payload: { held_reason: HELD_REASONS.approvalTakenBack, content_output_id: contentOutputId, headline: entry.item.headline },
  })
}

/**
 * ENG-620 — load every task + output this tick needs, in three queries total.
 *
 * Preserves the per-item semantics of the old readers:
 *   - a missing task row is "gone" (same as `maybeSingle` returning null)
 *   - runs are the newest 10 for that task pointer, then filtered to the item's workspace
 *   - the output is the newest `is_current` row among those runs, also workspace-scoped
 *
 * A read failure still THROWS. Reporting absence on our own outage would let the 45-minute reaper
 * fail live pieces (ENG-421 R8).
 */
async function loadSettlementLookups(
  service: SupabaseClient,
  entries: SweepItem[],
): Promise<SettlementLookups> {
  const tasksById = new Map<string, AgentTaskProbe>()
  const outputByTaskId = new Map<string, OutputProbe>()

  const workspaceByTaskId = new Map<string, string>()
  for (const entry of entries) {
    if (!entry.item.agent_task_id) continue
    workspaceByTaskId.set(entry.item.agent_task_id, entry.plan.client_workspace_id)
  }
  const taskIds = [...workspaceByTaskId.keys()]
  if (taskIds.length === 0) return { tasksById, outputByTaskId }

  const { data: taskRows, error: taskError } = await service
    .from('agent_tasks')
    .select(TASK_COLUMNS)
    .in('id', taskIds)
  if (taskError) throw new Error(`agent_tasks bulk read failed: ${taskError.message}`)
  for (const row of (taskRows ?? []) as AgentTaskProbe[]) {
    tasksById.set(row.id, row)
  }

  // Newest-first, then trim to 10 per task in memory — same bound the per-item reader used.
  //
  // No shared LIMIT: PostgREST cannot LIMIT PER GROUP. A global `limit(n * 10)` would let one
  // chatty task's runs crowd quieter tasks out of the window and change settlement outcomes.
  // A making tick has ≤ MAX_MAKING_SCANNED task ids, each with a handful of pointer rows, so the
  // unscoped IN(...) stays small.
  const { data: runRows, error: runError } = await service
    .from('runs')
    .select('id, client_workspace_id, created_at, metadata')
    .in('metadata->>agent_task_id', taskIds)
    .order('created_at', { ascending: false })
  if (runError) throw new Error(`runs task-pointer bulk read failed: ${runError.message}`)

  type RunProbe = {
    id: string
    client_workspace_id: string | null
    created_at: string
    metadata: { agent_task_id?: unknown } | null
  }

  const runIdsByTask = new Map<string, string[]>()
  const seenPerTask = new Map<string, number>()
  for (const run of (runRows ?? []) as RunProbe[]) {
    const rawTaskId = run.metadata?.agent_task_id
    const taskId = typeof rawTaskId === 'string' ? rawTaskId : null
    if (!taskId || !workspaceByTaskId.has(taskId)) continue
    const seen = seenPerTask.get(taskId) ?? 0
    if (seen >= 10) continue
    seenPerTask.set(taskId, seen + 1)
    if (run.client_workspace_id !== workspaceByTaskId.get(taskId)) continue
    const list = runIdsByTask.get(taskId) ?? []
    list.push(run.id)
    runIdsByTask.set(taskId, list)
  }

  const runIds = [...new Set([...runIdsByTask.values()].flat())]
  if (runIds.length === 0) return { tasksById, outputByTaskId }

  const workspaceIds = [...new Set(workspaceByTaskId.values())]
  const { data: outputRows, error: outputError } = await service
    .from('content_outputs')
    .select(OUTPUT_COLUMNS)
    .in('run_id', runIds)
    .in('client_workspace_id', workspaceIds)
    .eq('is_current', true)
    .order('created_at', { ascending: false })
  if (outputError) throw new Error(`content_outputs bulk read failed: ${outputError.message}`)

  const outputs = (outputRows ?? []) as unknown as Array<OutputProbe & { run_id: string }>
  for (const [taskId, taskRunIds] of runIdsByTask) {
    const allowed = new Set(taskRunIds)
    const match = outputs.find((row) => allowed.has(row.run_id))
    if (match) outputByTaskId.set(taskId, match)
  }

  return { tasksById, outputByTaskId }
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

  if (expected === 'single_card') {
    if (images.length !== 2 || slides !== 2) {
      return {
        ok: false,
        got: describeOutput(images.length, slides, output.video_url),
        code: FAILURE_REASONS.formatMismatch,
      }
    }
    /**
     * ENG-609 — a single card IS the card plus the brand end card, and two story slides are a
     * different shape from the one the client approved.
     *
     * The DELIVERED contract, read from the row: the copy pass persists the end card as the
     * `close_cta` archetype role on the last slide, and the renderer selects the closer from the
     * same field. A request echo would only say what was asked for.
     *
     * This FAILS, like every other wrong shape. It recorded for one deploy first (#894) so that the
     * flag, the words and the recipe could be seen arriving on prod before the gate could blank a
     * client's day — the ENG-601 U7b lesson. They arrived: the first routine single card after the
     * deploy (Saqib, 2026-09-11 07:06 UTC) and the chat one both carried the closer, and no
     * `end_card_missing` event was ever written. Andre, 09-11: "flip it now."
     */
    const lastRole = (slideRows[1] as { copy_policy?: { archetype_role?: unknown } } | null)
      ?.copy_policy?.archetype_role
    if (lastRole !== 'close_cta') {
      return {
        ok: false,
        got: `2 slides with no brand end card (slide 2 is ${typeof lastRole === 'string' ? lastRole.replace(/_/g, ' ') : 'unclassified'})`,
        code: FAILURE_REASONS.formatMismatch,
      }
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
  }
}

function describeOutput(images: number, slides: number, videoUrl: string | null): string {
  if (videoUrl) return 'a video'
  if (images === 0 && slides === 0) return 'a piece with no slides at all'
  if (images === 0) return `${slides} written slides but no rendered images`
  return images === 1 ? 'a single image' : `${images} rendered slides`
}

/**
 * ENG-615 — when a carousel is short, name WHICH slide and WHY, from the render variant's own record.
 *
 * `describeOutput` can only count: "2 written slides but no rendered images" is what a client read
 * over a card whose slide 2 was refused by the image model's safety filter while slide 1 rendered
 * fine. The truth is per-slide and lives in `content_render_variants.qa_snapshot.slides[i]`, which
 * `content_outputs` does not carry until a variant is SELECTED — and a short render is never
 * selected. So this reads it directly and turns the failed slides into a sentence.
 *
 * Read lazily (only on a failed verdict) and off the SELECTED variant, newest as the fallback: the
 * regenerate-slide route re-renders through the html path and overwrites `content_outputs` WITHOUT
 * creating a variant row, so a repaired carousel keeps the failed ai_reference row as its newest —
 * `is_selected` is what tracks the shipped one.
 */
async function describeRenderShortfall(
  service: SupabaseClient,
  contentOutputId: string,
): Promise<string | null> {
  // Best-effort, as the caller documents: a PostgREST `{error}` returns null, and a network-level
  // rejection is caught here rather than thrown out of the settlement tick.
  let data: unknown
  try {
    const res = await service
      .from('content_render_variants')
      .select('qa_snapshot, is_selected, created_at')
      .eq('content_output_id', contentOutputId)
      .order('created_at', { ascending: false })
    if (res.error) return null
    data = res.data
  } catch {
    return null
  }
  if (!Array.isArray(data) || data.length === 0) return null

  const rows = data as Array<{ qa_snapshot?: unknown; is_selected?: boolean }>
  const chosen = rows.find((row) => row.is_selected) ?? rows[0]
  const snapshot = (chosen.qa_snapshot ?? null) as
    | { renderedCount?: unknown; expectedCount?: unknown; slides?: unknown }
    | null
  if (!snapshot) return null

  const slides = Array.isArray(snapshot.slides) ? (snapshot.slides as Array<Record<string, unknown>>) : []
  const failed = slides.filter((slide) => slide?.status === 'failed')
  if (failed.length === 0) return null

  const rendered = Number(snapshot.renderedCount)
  const expected = Number(snapshot.expectedCount)
  const head =
    Number.isFinite(rendered) && Number.isFinite(expected)
      ? `${rendered} of ${expected} slides rendered`
      : `${slides.length - failed.length} of ${slides.length} slides rendered`

  const reasons = failed.map((slide) => {
    const position = Number(slide.position)
    const codes = Array.isArray(slide.reason_codes) ? (slide.reason_codes as unknown[]) : []
    const label = codes.includes('image_model_refused')
      ? 'was refused by the image model’s safety filter'
      : 'could not be rendered'
    return `slide ${Number.isFinite(position) ? position : '?'} ${label}`
  })
  return `${head} — ${reasons.join('; ')}`
}

/** ENG-1580 — why a run that made nothing stopped, in its own words (`output.stopReason`), plain; or null. */
export function taskStopReason(task: Pick<AgentTaskProbe, 'output'>): string | null {
  const output = task.output
  const reason = output && typeof output === 'object' ? (output as { stopReason?: unknown }).stopReason : null
  return typeof reason === 'string' ? plainReasonOrNull(reason) : null
}

/** ENG-991 — the run ended because its strict window had nothing new (`output.nothingNew`). */
export function taskFoundNothingNew(task: Pick<AgentTaskProbe, 'output'>): boolean {
  const output = task.output
  return !!output && typeof output === 'object' && (output as { nothingNew?: unknown }).nothingNew === true
}

/**
 * ENG-991 — nothing new in the window is not a broken piece, it is a quiet day: the pick is HELD with
 * a plain "nothing new today" reason instead of failed, and the client is told so. A person can still
 * take it forward (pick another story) from Today.
 */
async function holdNothingNew(ctx: SweepContext, entry: SweepItem): Promise<SettleOutcome> {
  const held = await transitionItemExecution(ctx.service, {
    itemId: entry.item.id,
    from: ['making'],
    to: 'held',
    patch: { held_reason: HELD_REASONS.nothingNew },
  })
  if (!held) return 'waiting'
  await recordEvent(ctx.service, {
    planId: entry.plan.id,
    itemId: entry.item.id,
    workspaceId: entry.plan.client_workspace_id,
    eventType: 'held',
    actorKind: 'system',
    payload: { held_reason: HELD_REASONS.nothingNew, headline: entry.item.headline },
  })
  await notifyRoutine(ctx.service, {
    ownerUserId: entry.routine.owner_user_id,
    type: 'morning_card_held',
    title: 'Nothing new today',
    message: heldMessage([heldLine(entry.item.headline, HELD_REASONS.nothingNew)]),
    href: `/w/${entry.plan.client_workspace_id}/today`,
    planId: entry.plan.id,
  })
  return 'held'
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
