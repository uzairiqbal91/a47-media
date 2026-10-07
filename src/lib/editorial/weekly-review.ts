import type { SupabaseClient } from '@supabase/supabase-js'

import { todayReviewHref } from '@/components/workspace/today/today-date-param'
import type {
  DailyPlanItemRow,
  DailyPlanRow,
  EditorialRoutineRow,
  EditorialRoutineRunRow,
  EditorialWeeklyReviewRow,
} from '@/types/database'

import { notifyRoutine } from './notify'
import { effectivePicksFromItems, listPlansForRoutine } from './plan-store'
import { getRoutineForWorkspace, listActiveRoutines } from './routine-store'
import { finishRoutineRun, listRoutineRuns, startRoutineRun } from './run-store'
import { readUsageSwitchedAt } from '@/lib/usage/usage-switch'
import {
  addDaysToPlanDate,
  localDateFor,
  planDateWeekday,
  slotAtFor,
  weekEndFor,
  weekStartFor,
} from './time'
import {
  BEST_AND_WORST_UNAVAILABLE_REASON,
  HELD_REASONS,
  REACH_UNAVAILABLE_REASON,
  failureDetail,
  weeklyReviewReportSchema,
  weeklyReviewWindowSchema,
  type WeeklyReviewPiece,
  type WeeklyReviewReport,
  type WeeklyReviewWindow,
} from './types'

/**
 * ENG-539 (ENG-529 U8) — the weekly review: what the routine actually did, cumulatively.
 *
 * ─── The one number this exists to produce ───
 *
 * D5 says silence at 11:00 CONFIRMS the day. §7 accepted that risk on one condition: that we would
 * be able to see, afterwards, how often nobody looked. `days_confirmed_by_silence` is that number
 * and it is the first thing the card prints. Every other count in here is context for it.
 *
 * ─── Cumulative is not a nicety ───
 *
 * The playbook's own rule is "never change strategy on one week of data, three weeks minimum", and
 * a report that shows one week in isolation is precisely how a team talks itself into a change on
 * one bad Tuesday. So {@link buildWeeklyReview} counts the SAME window type twice — the week, and
 * everything since the routine started — from the same code, and the renderer prints both. The
 * cumulative half is not an optional extra field a caller may skip.
 *
 * ─── Reach is absent, and says so ───
 *
 * Post for Me exposes no analytics: no reach, no plays, no impressions. Leaving reach out of the
 * report would read as reach of ZERO and teach the team that the account is dead. So the report
 * carries `reach: { available: false, reason }` and "best and worst" is omitted with its own
 * one-line reason — because without a number, ranking two pieces is a guess with a chart on it.
 *
 * ─── Reads only, except its own row ───
 *
 * Nothing here touches a plan, an item or an event. It reads them, writes ONE
 * `editorial_weekly_reviews` row, stamps `last_weekly_review_week`, records one
 * `editorial_routine_runs` row through the shared writer, and sends one notification. The routine's
 * tables are `REVOKE ALL … FROM anon, authenticated`, so every call here is on the SERVICE client.
 */

// ─── Constants ───────────────────────────────────────────────────────────────────────────────────

/**
 * When, locally, a Sunday review is due. 08:00 — before the 08:30 morning card, so the client opens
 * the app to last week's report sitting above today's plan rather than below it.
 */
export const WEEKLY_REVIEW_LOCAL_TIME = '08:00'

/** Sunday. `planDateWeekday` returns 0 for it. */
export const WEEKLY_REVIEW_WEEKDAY = 0

/** Plans read per page. `listPlansForRoutine` caps at 200 and dates are the cursor. */
const PLAN_PAGE_SIZE = 200

/**
 * The cumulative window's ceiling: two years of daily plans.
 *
 * A cap rather than an unbounded walk because this runs inside a cron with a budget, and a routine
 * that has run for five years would otherwise make the weekly review slower every week until it
 * timed out. When the cap is hit the window is marked `truncated` and the card SAYS SO — a
 * cumulative total quietly missing its oldest months is worse than one that admits how far back it
 * can see.
 */
export const MAX_PLANS_READ = 750

/** `.in()` list size for the item and ledger reads. PostgREST puts these in the URL. */
const CHUNK = 50

/**
 * Run rows read per review.
 *
 * A routine records roughly ten runs a day (one morning, one deadline sweep, one execution and one
 * publish per piece), so 500 covers about seven weeks. The WEEK's cost is always exact — the week is
 * the newest slice of a newest-first read — and only the cumulative cost can be a floor, which is
 * what `cost.partial` reports.
 */
export const MAX_RUNS_READ = 500

/** Published pieces listed by name in one report. Enough for four a day, every day, twice over. */
const MAX_PIECES_LISTED = 60

/** Format-mismatch lines listed by name. Beyond this the by-format counts carry the story. */
const MAX_MISMATCHES_LISTED = 25

/** A provider failure message can be an entire HTML page. Grouped on a readable prefix. */
const MAX_REASON_KEY = 160

// ─── Tallying ────────────────────────────────────────────────────────────────────────────────────

interface Tally {
  days_planned: number
  days_proposed: number
  days_empty: number
  days_failed: number
  days_confirmed_by_human: number
  days_confirmed_by_silence: number
  days_held_unapproved: number
  days_unconfirmed: number
  confirmMinutes: number[]
  pieces_planned: number
  pieces_published: number
  pieces_held: number
  pieces_failed: number
  pieces_dropped: number
  pieces_swapped_in: number
  pieces_cancelled: number
  pieces_in_flight: number
  risk: { total: number; published: number; held: number; dropped: number; other: number }
  bucket: Map<string, { planned: number; published: number }>
  format: Map<string, { planned: number; delivered: number }>
  held: Map<string, number>
  failures: Map<string, number>
  gates: Map<string, number>
  mismatches: { plan_date: string; headline: string; planned: string | null; delivered: string | null }[]
  runs: Map<string, { succeeded: number; failed: number; skipped: number; running: number }>
  /** ENG-642 — the region off the newest plan's context seen so far, for the bucket labels. */
  audienceRegion: string | null
  credits: number
  vendorUsd: number
  vendorCalls: number
  runsCounted: number
  ledgerUsd: number
  ledgerRows: number
  costPartial: boolean
  truncated: boolean
}

function emptyTally(): Tally {
  return {
    days_planned: 0,
    days_proposed: 0,
    days_empty: 0,
    days_failed: 0,
    days_confirmed_by_human: 0,
    days_confirmed_by_silence: 0,
    days_held_unapproved: 0,
    days_unconfirmed: 0,
    confirmMinutes: [],
    pieces_planned: 0,
    pieces_published: 0,
    pieces_held: 0,
    pieces_failed: 0,
    pieces_dropped: 0,
    pieces_swapped_in: 0,
    pieces_cancelled: 0,
    pieces_in_flight: 0,
    risk: { total: 0, published: 0, held: 0, dropped: 0, other: 0 },
    bucket: new Map(),
    format: new Map(),
    held: new Map(),
    failures: new Map(),
    gates: new Map(),
    mismatches: [],
    runs: new Map(),
    audienceRegion: null,
    credits: 0,
    vendorUsd: 0,
    vendorCalls: 0,
    runsCounted: 0,
    ledgerUsd: 0,
    ledgerRows: 0,
    costPartial: false,
    truncated: false,
  }
}

function bump(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1)
}

/** Grouping key for a free-text reason: trimmed, collapsed and cut to something a person can read. */
function reasonKey(raw: string | null | undefined, fallback: string): string {
  const text = (raw ?? '').replace(/\s+/g, ' ').trim()
  if (!text) return fallback
  return text.length > MAX_REASON_KEY ? `${text.slice(0, MAX_REASON_KEY)}…` : text
}

/** `[{key, count}]`, biggest first, then alphabetically so two equal counts have a stable order. */
function rankCounts(map: Map<string, number>): { key: string; count: number }[] {
  return [...map.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
}

/**
 * The middle value, or the mean of the two middles.
 *
 * A MEDIAN and not a mean, deliberately: one client who left a card open over a weekend and
 * confirmed it 50 hours later would drag a mean past every real morning, and the number the team
 * would then act on ("they take two days to answer") would be false for six days out of seven.
 */
export function medianOf(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  const median =
    sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
  return Math.round(median * 10) / 10
}

/** One plan's days-side counters. */
function tallyPlan(tally: Tally, plan: DailyPlanRow, items: readonly DailyPlanItemRow[]): void {
  tally.days_planned += 1
  // Plans arrive newest first, so the first region seen is the newest plan's.
  if (tally.audienceRegion === null) {
    const region = (plan.context as { audience_region?: unknown } | null)?.audience_region
    if (typeof region === 'string' && region) tally.audienceRegion = region
  }
  if (plan.proposed_at) tally.days_proposed += 1
  if (plan.status === 'empty' || plan.thin_day) tally.days_empty += 1
  if (plan.status === 'failed') tally.days_failed += 1

  if (plan.confirmation_kind === 'human') {
    tally.days_confirmed_by_human += 1
    // Only a HUMAN confirmation has a time-to-answer. A silence confirmation's "duration" is the
    // deadline itself, which would be the same number every day and would say nothing.
    const proposed = plan.proposed_at ? Date.parse(plan.proposed_at) : Number.NaN
    const confirmed = plan.confirmed_at ? Date.parse(plan.confirmed_at) : Number.NaN
    if (Number.isFinite(proposed) && Number.isFinite(confirmed) && confirmed >= proposed) {
      tally.confirmMinutes.push((confirmed - proposed) / 60_000)
    }
  } else if (plan.confirmation_kind === 'silence') {
    // ENG-1007 — a "don't post it" routine's deadline approved NOTHING: the day did not go out
    // unread, it did not go out at all. Counting it as silence would put it in "went out".
    if (heldForNoApproval(items)) tally.days_held_unapproved += 1
    else tally.days_confirmed_by_silence += 1
  } else if (plan.proposed_at && plan.status !== 'cancelled' && plan.status !== 'failed') {
    // Proposed, still answerable, nobody has locked it in. Counted separately from silence because
    // a card the sweep has not reached yet has not "gone out unread" — it has not gone out at all.
    tally.days_unconfirmed += 1
  }
}

/** ENG-1007 — the deadline held every piece of the day because nobody approved it. */
function heldForNoApproval(items: readonly DailyPlanItemRow[]): boolean {
  const pieces = effectivePicksFromItems(items)
  // ENG-1030 — an unwatched video is held on every card, so it does not make a held day "approved".
  return pieces.some((piece) => piece.held_reason === HELD_REASONS.noApproval)
    && pieces.every((piece) => piece.held_reason === HELD_REASONS.noApproval || piece.held_reason === HELD_REASONS.videoNotWatched)
}

/** One plan's items. `items` must be exactly that plan's rows. */
function tallyItems(tally: Tally, plan: DailyPlanRow, items: readonly DailyPlanItemRow[]): void {
  for (const item of items) {
    if (item.kind === 'rejected') {
      bump(tally.gates, item.rejection_gate ?? 'unknown')
      continue
    }
    // ENG-1072 — a story a refresh replaced was not dropped by anyone; nobody had decided on it.
    if ((item.material as { replaced_by_refresh_at?: unknown } | null)?.replaced_by_refresh_at) continue
    if (item.kind === 'pick' && item.decision === 'drop') tally.pieces_dropped += 1
    if (item.kind === 'backup' && item.swapped_from_item_id) tally.pieces_swapped_in += 1
    if (item.kind === 'pick' && item.risk_flag) {
      tally.risk.total += 1
      if (item.execution_status === 'published') tally.risk.published += 1
      else if (item.execution_status === 'held') tally.risk.held += 1
      else if (item.decision === 'drop') tally.risk.dropped += 1
      else tally.risk.other += 1
    }
  }

  // "What the routine set out to make" is the SAME predicate the card previews, the confirmation
  // queues and the execution sweep works from. Counting it a second way here is how a report starts
  // disagreeing with the screen it is reporting on.
  for (const piece of effectivePicksFromItems(items)) {
    tally.pieces_planned += 1

    switch (piece.execution_status) {
      case 'published':
        tally.pieces_published += 1
        break
      case 'held':
        tally.pieces_held += 1
        bump(tally.held, reasonKey(piece.held_reason, 'no reason recorded'))
        break
      case 'failed':
        tally.pieces_failed += 1
        // `failureDetail` strips the machine prefix ENG-534's sweeps write
        // (`publish_refused: …`). The code stays on the ROW for grouping in a query and for an
        // operator grepping production; a client's weekly report is not where a database column
        // belongs, and the card strips it for the same reason.
        bump(tally.failures, reasonKey(failureDetail(piece.failure_reason), 'no reason recorded'))
        break
      case 'cancelled':
        tally.pieces_cancelled += 1
        break
      default:
        // pending / queued / making / made / scheduled / publishing — decided, not yet finished.
        tally.pieces_in_flight += 1
    }

    const bucket = piece.bucket ?? 'unsorted'
    const bucketRow = tally.bucket.get(bucket) ?? { planned: 0, published: 0 }
    bucketRow.planned += 1
    if (piece.execution_status === 'published') bucketRow.published += 1
    tally.bucket.set(bucket, bucketRow)

    const planned = piece.format ?? 'unset'
    const plannedRow = tally.format.get(planned) ?? { planned: 0, delivered: 0 }
    plannedRow.planned += 1
    tally.format.set(planned, plannedRow)

    if (piece.format_delivered) {
      const deliveredRow = tally.format.get(piece.format_delivered) ?? { planned: 0, delivered: 0 }
      deliveredRow.delivered += 1
      tally.format.set(piece.format_delivered, deliveredRow)

      if (piece.format_delivered !== piece.format && tally.mismatches.length < MAX_MISMATCHES_LISTED) {
        tally.mismatches.push({
          plan_date: plan.plan_date,
          headline: piece.headline,
          planned: piece.format,
          delivered: piece.format_delivered,
        })
      }
    }
  }
}

/**
 * One run row's status and cost. ENG-1142: `cost.credits` of a run that started before the switch
 * to usage cents is old credits, so only runs at or after `switchedAtMs` are added to the usage
 * total (never mix units in one sum). `null` = not switched: nothing is added.
 */
function tallyRun(tally: Tally, run: EditorialRoutineRunRow, switchedAtMs: number | null): void {
  tally.runsCounted += 1
  const row = tally.runs.get(run.kind) ?? { succeeded: 0, failed: 0, skipped: 0, running: 0 }
  if (run.status === 'succeeded') row.succeeded += 1
  else if (run.status === 'failed') row.failed += 1
  else if (run.status === 'skipped') row.skipped += 1
  else row.running += 1
  tally.runs.set(run.kind, row)

  const cost = (run.cost ?? {}) as { credits?: unknown; vendor_cost_usd?: unknown; vendor_calls?: unknown }
  const startedAt = Date.parse(run.started_at)
  const inCents = switchedAtMs !== null && Number.isFinite(startedAt) && startedAt >= switchedAtMs
  if (inCents && typeof cost.credits === 'number' && Number.isFinite(cost.credits)) tally.credits += cost.credits
  if (typeof cost.vendor_cost_usd === 'number' && Number.isFinite(cost.vendor_cost_usd)) {
    tally.vendorUsd += cost.vendor_cost_usd
  }
  if (typeof cost.vendor_calls === 'number' && Number.isFinite(cost.vendor_calls)) {
    tally.vendorCalls += cost.vendor_calls
  }
}

/** Money is summed as floats and rounded ONCE, at the end, to the cent the ledger stores. */
function round(value: number, places: number): number {
  const factor = 10 ** places
  return Math.round(value * factor) / factor
}

function finaliseWindow(tally: Tally, from: string, to: string): WeeklyReviewWindow {
  return weeklyReviewWindowSchema.parse({
    from,
    to,
    days_planned: tally.days_planned,
    days_proposed: tally.days_proposed,
    days_empty: tally.days_empty,
    days_failed: tally.days_failed,
    days_confirmed_by_human: tally.days_confirmed_by_human,
    days_confirmed_by_silence: tally.days_confirmed_by_silence,
    days_held_unapproved: tally.days_held_unapproved,
    days_unconfirmed: tally.days_unconfirmed,
    median_minutes_to_confirm: medianOf(tally.confirmMinutes),
    pieces_planned: tally.pieces_planned,
    pieces_published: tally.pieces_published,
    pieces_held: tally.pieces_held,
    pieces_failed: tally.pieces_failed,
    pieces_dropped: tally.pieces_dropped,
    pieces_swapped_in: tally.pieces_swapped_in,
    pieces_cancelled: tally.pieces_cancelled,
    pieces_in_flight: tally.pieces_in_flight,
    audience_region: tally.audienceRegion,
    by_bucket: [...tally.bucket.entries()]
      .map(([key, counts]) => ({ key, ...counts }))
      .sort((a, b) => b.planned - a.planned || a.key.localeCompare(b.key)),
    by_format: [...tally.format.entries()]
      .map(([key, counts]) => ({ key, ...counts }))
      .sort((a, b) => b.planned - a.planned || a.key.localeCompare(b.key)),
    made_as_something_else: tally.mismatches,
    held_reasons: rankCounts(tally.held),
    failure_reasons: rankCounts(tally.failures),
    rejection_gates: rankCounts(tally.gates),
    risk_flagged: tally.risk,
    runs: [...tally.runs.entries()]
      .map(([kind, counts]) => ({ kind, ...counts }))
      .sort((a, b) => a.kind.localeCompare(b.kind)),
    cost: {
      credits: round(tally.credits, 2),
      vendor_usd: round(tally.vendorUsd, 4),
      vendor_calls: tally.vendorCalls,
      ledger_usd: round(tally.ledgerUsd, 4),
      ledger_rows: tally.ledgerRows,
      runs_counted: tally.runsCounted,
      partial: tally.costPartial,
    },
    truncated: tally.truncated,
  })
}

// ─── Reads ───────────────────────────────────────────────────────────────────────────────────────

/**
 * Every plan this routine has, newest first, paged on the `plan_date` cursor.
 *
 * `(routine_id, plan_date)` is UNIQUE, so an exclusive date cursor cannot skip a row the way an
 * offset can when a plan is written mid-walk. Capped at {@link MAX_PLANS_READ}, and the cap is
 * REPORTED rather than hidden.
 */
async function readAllPlans(
  client: SupabaseClient,
  routineId: string,
): Promise<{ plans: DailyPlanRow[]; truncated: boolean }> {
  const plans: DailyPlanRow[] = []
  let before: string | null = null

  while (plans.length < MAX_PLANS_READ) {
    // The last page before the cap asks for FEWER than a full page, so "was this page short?" has to
    // be measured against what was ASKED FOR. Comparing it against `PLAN_PAGE_SIZE` would call a
    // full final page short and report `truncated: false` on a routine whose oldest months were
    // never read — the exact silence this flag exists to prevent.
    const wanted = Math.min(PLAN_PAGE_SIZE, MAX_PLANS_READ - plans.length)
    const page: DailyPlanRow[] = await listPlansForRoutine(client, routineId, {
      limit: wanted,
      before,
    })
    if (page.length === 0) return { plans, truncated: false }
    plans.push(...page)
    if (page.length < wanted) return { plans, truncated: false }
    before = page[page.length - 1].plan_date
  }

  return { plans, truncated: true }
}

/** Every item on these plans, in chunks small enough for a PostgREST `in()` in a URL. */
async function readItemsForPlans(
  client: SupabaseClient,
  planIds: readonly string[],
): Promise<Map<string, DailyPlanItemRow[]>> {
  const byPlan = new Map<string, DailyPlanItemRow[]>()
  for (const id of planIds) byPlan.set(id, [])

  for (let index = 0; index < planIds.length; index += CHUNK) {
    const chunk = planIds.slice(index, index + CHUNK)
    const { data, error } = await client
      .from('daily_plan_items')
      .select(
        'id, plan_id, client_workspace_id, kind, position, headline, bucket, format, format_delivered, risk_flag, decision, swapped_from_item_id, execution_status, held_reason, failure_reason, rejection_gate, agent_task_id, published_at, published_url',
      )
      .in('plan_id', chunk)

    if (error) throw new Error(`daily_plan_items read failed: ${error.message}`)

    for (const row of (data ?? []) as unknown as DailyPlanItemRow[]) {
      const bucket = byPlan.get(row.plan_id)
      if (bucket) bucket.push(row)
    }
  }

  for (const rows of byPlan.values()) rows.sort((a, b) => a.position - b.position)
  return byPlan
}

const COST_PAGE = 1000

/** Every row of a ranged read, one PostgREST page at a time. */
async function readAllPages<Row>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
): Promise<{ data: Row[]; error: { message: string } | null }> {
  const rows: Row[] = []
  for (let from = 0; ; from += COST_PAGE) {
    const { data, error } = await page(from, from + COST_PAGE - 1)
    if (error) return { data: rows, error }
    const batch = (data ?? []) as Row[]
    rows.push(...batch)
    if (batch.length < COST_PAGE) return { data: rows, error: null }
  }
}

/**
 * What the cost ledger recorded against these pieces.
 *
 * ENG-1141 — and what their model calls cost. OpenRouter spend lives in `ai_call_usage` (the ledger
 * holds the other vendors), recorded under the same `task_id`. A call the ledger ALSO holds (ENG-1041
 * writes a few OpenRouter calls there, keyed on OpenRouter's request id) is counted once.
 *
 * `workspace_cost_ledger` carries no plan-item column; what it carries is `task_id`, and a plan item
 * carries `agent_task_id`. That pairing is the ONLY honest attribution available, so a piece made
 * without an agent task (a clip reel, say) contributes nothing here and the report's ledger total is
 * a subset by construction. The workspace filter stays on the query as well: a task id is a uuid and
 * matching one alone would attribute another workspace's spend on a collision.
 */
async function readLedgerForTasks(
  client: SupabaseClient,
  workspaceId: string,
  taskIds: readonly string[],
): Promise<{ usd: number; rows: number }> {
  if (taskIds.length === 0) return { usd: 0, rows: 0 }

  let usd = 0
  let rows = 0
  for (let index = 0; index < taskIds.length; index += CHUNK) {
    const chunk = taskIds.slice(index, index + CHUNK)
    // Paged: PostgREST cuts a read at 1,000 rows without saying so, and fifty tasks' calls pass that.
    const { data, error } = await readAllPages<{ cost_usd: number | string | null; provider?: string | null; external_id?: string | null }>(
      (from, to) => client
        .from('workspace_cost_ledger')
        .select('cost_usd, provider, external_id')
        .eq('client_workspace_id', workspaceId)
        .in('task_id', chunk)
        .order('id')
        .range(from, to),
    )

    if (error) {
      // Cost is context, never the report. A ledger read that fails must not cost a client their
      // weekly review — the zero it leaves behind is reported as a zero-row count beside it.
      console.error('[weekly-review] cost ledger read failed', {
        workspaceId,
        error: error.message,
      })
      return { usd: round(usd, 4), rows }
    }

    const inLedger = new Set<string>()
    for (const row of (data ?? []) as { cost_usd: number | string | null; provider?: string | null; external_id?: string | null }[]) {
      const value = typeof row.cost_usd === 'string' ? Number.parseFloat(row.cost_usd) : row.cost_usd
      if (typeof value === 'number' && Number.isFinite(value)) usd += value
      rows += 1
      if (row.provider === 'openrouter' && row.external_id) inLedger.add(row.external_id)
    }

    const { data: calls, error: callsError } = await readAllPages<{ cost_usd: number | string | null; request_id: string | null }>(
      (from, to) => client
        .from('ai_call_usage')
        .select('cost_usd, request_id')
        .eq('workspace_id', workspaceId)
        .in('task_id', chunk)
        .order('id')
        .range(from, to),
    )
    if (callsError) {
      console.error('[weekly-review] model usage read failed', { workspaceId, error: callsError.message })
      return { usd: round(usd, 4), rows }
    }
    for (const call of (calls ?? []) as { cost_usd: number | string | null; request_id: string | null }[]) {
      if (call.request_id && inLedger.has(call.request_id)) continue
      const value = typeof call.cost_usd === 'string' ? Number.parseFloat(call.cost_usd) : call.cost_usd
      if (typeof value !== 'number' || !Number.isFinite(value)) continue
      usd += value
      rows += 1
    }
  }
  return { usd: round(usd, 4), rows }
}

// ─── The report ──────────────────────────────────────────────────────────────────────────────────

export interface BuildWeeklyReviewInput {
  routine: EditorialRoutineRow
  /** The MONDAY the week starts on. `weekStartFor` is the one place that derives it. */
  weekStart: string
  /** Stamped as `generated_at`. Defaults to now. */
  now?: Date
}

/**
 * The whole report, for one routine and one week — plus everything since the routine started.
 *
 * Pure assembly over the stores: it reads, it counts, it returns. It does NOT write, so a caller
 * can build a report to look at it (the staff "generate now" button does exactly that) without
 * claiming a week.
 */
export async function buildWeeklyReview(
  client: SupabaseClient,
  input: BuildWeeklyReviewInput,
): Promise<WeeklyReviewReport> {
  const { routine, weekStart } = input
  const now = input.now ?? new Date()
  const weekEnd = weekEndFor(weekStart) ?? weekStart

  const { plans, truncated } = await readAllPlans(client, routine.id)
  const itemsByPlan = await readItemsForPlans(client, plans.map((plan) => plan.id))

  const weekTally = emptyTally()
  const allTally = emptyTally()
  allTally.truncated = truncated

  // SETS, not arrays. Two plan items can carry the same `agent_task_id` — one agent turn that made
  // two pieces — and a duplicated id would send the same ledger rows through the sum twice, which
  // reads as a cost overrun that never happened.
  const weekTaskIds = new Set<string>()
  const allTaskIds = new Set<string>()
  const published: WeeklyReviewPiece[] = []

  for (const plan of plans) {
    const items = itemsByPlan.get(plan.id) ?? []
    const inWeek = plan.plan_date >= weekStart && plan.plan_date <= weekEnd

    tallyPlan(allTally, plan, items)
    tallyItems(allTally, plan, items)
    if (inWeek) {
      tallyPlan(weekTally, plan, items)
      tallyItems(weekTally, plan, items)
    }

    for (const item of items) {
      if (item.agent_task_id) {
        allTaskIds.add(item.agent_task_id)
        if (inWeek) weekTaskIds.add(item.agent_task_id)
      }
      if (inWeek && item.execution_status === 'published' && published.length < MAX_PIECES_LISTED) {
        published.push({
          plan_date: plan.plan_date,
          headline: item.headline,
          format: item.format_delivered ?? item.format,
          published_url: item.published_url,
          published_at: item.published_at,
        })
      }
    }
  }

  // The runs are read once, newest first, and split by started_at. The week is the newest slice, so
  // its cost is exact even when the cumulative read hit its cap — which is what `partial` says.
  const runs = await listRoutineRuns(client, { routineId: routine.id, limit: MAX_RUNS_READ })
  allTally.costPartial = runs.length >= MAX_RUNS_READ
  const weekFrom = boundaryFor(routine, weekStart)
  const weekTo = boundaryFor(routine, addDaysToPlanDate(weekEnd, 1) ?? weekEnd)

  // ENG-1142: only runs since the switch to usage cents count toward the usage total.
  const switchedAt = await readUsageSwitchedAt(client)
  const switchedAtMs = switchedAt ? Date.parse(switchedAt) : null
  for (const run of runs) {
    tallyRun(allTally, run, switchedAtMs)
    const startedAt = Date.parse(run.started_at)
    if (
      weekFrom !== null &&
      weekTo !== null &&
      Number.isFinite(startedAt) &&
      startedAt >= weekFrom &&
      startedAt < weekTo
    ) {
      tallyRun(weekTally, run, switchedAtMs)
    }
  }

  const weekLedger = await readLedgerForTasks(client, routine.client_workspace_id, [...weekTaskIds])
  weekTally.ledgerUsd = weekLedger.usd
  weekTally.ledgerRows = weekLedger.rows
  const allLedger = await readLedgerForTasks(client, routine.client_workspace_id, [...allTaskIds])
  allTally.ledgerUsd = allLedger.usd
  allTally.ledgerRows = allLedger.rows

  const week = finaliseWindow(weekTally, weekStart, weekEnd)
  const startedOn = routine.created_at ? routine.created_at.slice(0, 10) : weekStart
  const cumulativeFrom = plans.length > 0 ? plans[plans.length - 1].plan_date : startedOn
  const cumulative = finaliseWindow(
    allTally,
    truncated ? cumulativeFrom : startedOn,
    plans.length > 0 ? plans[0].plan_date : weekEnd,
  )

  published.sort((a, b) => (a.published_at ?? '').localeCompare(b.published_at ?? ''))

  return weeklyReviewReportSchema.parse({
    version: 1,
    week_start: weekStart,
    week_end: weekEnd,
    generated_at: now.toISOString(),
    routine_started_on: startedOn,
    // A routine created on Wednesday did not have a Monday or a Tuesday. Said out loud, because
    // "2 of 7 days went out" reads as five missed days when three of them did not exist.
    partial_week: startedOn > weekStart,

    days_planned: week.days_planned,
    days_confirmed_by_human: week.days_confirmed_by_human,
    days_confirmed_by_silence: week.days_confirmed_by_silence,
    pieces_published: week.pieces_published,
    pieces_held: week.pieces_held,
    pieces_failed: week.pieces_failed,

    week,
    cumulative,
    published_pieces: published,

    reach: { available: false, reason: REACH_UNAVAILABLE_REASON },
    best_and_worst: { available: false, reason: BEST_AND_WORST_UNAVAILABLE_REASON },
    reach_available: false,
    reach_note: REACH_UNAVAILABLE_REASON,
  })
}

/** Local midnight on a calendar date, as an epoch ms — or null when the date will not resolve. */
function boundaryFor(routine: EditorialRoutineRow, planDate: string): number | null {
  const instant = slotAtFor(routine, planDate, '00:00')
  return instant ? instant.getTime() : null
}

// ─── Generation ──────────────────────────────────────────────────────────────────────────────────

export type WeeklyReviewStatus = 'created' | 'replaced' | 'already_done' | 'not_due' | 'failed'

export interface WeeklyReviewOutcome {
  routineId: string
  workspaceId: string
  weekStart: string | null
  status: WeeklyReviewStatus
  /** Present on `failed` and on `not_due`, so a summary explains itself. */
  reason?: string
}

export interface WeeklyReviewDue {
  due: boolean
  /** The Monday of the week that would be reported, when there is one. */
  weekStart: string | null
  localDate: string
  reason: string
}

/**
 * Is this routine due a weekly review right now?
 *
 * Sunday, at or after 08:00 LOCAL, and not already reported for this week. All three parts are
 * computed in the routine's own zone from an injected instant, because Vercel crons are UTC and a
 * Gulf routine's Sunday starts four hours before the server's.
 *
 * `last_weekly_review_week` is the SKIP HINT and not the guard — the guard is the
 * `(routine_id, week_start)` UNIQUE index, so a crash between the insert and the stamp costs one
 * wasted read next hour rather than a duplicated report.
 */
export function weeklyReviewDue(routine: EditorialRoutineRow, now: Date): WeeklyReviewDue {
  const localDate = localDateFor(routine, now)
  const weekStart = weekStartFor(localDate)

  if (routine.status !== 'active') {
    return { due: false, weekStart, localDate, reason: 'routine is not active' }
  }
  if (planDateWeekday(localDate) !== WEEKLY_REVIEW_WEEKDAY) {
    return { due: false, weekStart, localDate, reason: 'not Sunday where this routine lives' }
  }

  const dueAt = slotAtFor(routine, localDate, WEEKLY_REVIEW_LOCAL_TIME)
  if (!dueAt) {
    return { due: false, weekStart, localDate, reason: 'the routine has no usable local clock' }
  }
  if (now.getTime() < dueAt.getTime()) {
    return { due: false, weekStart, localDate, reason: `before ${WEEKLY_REVIEW_LOCAL_TIME} local` }
  }
  if (!weekStart) {
    return { due: false, weekStart, localDate, reason: 'the local date is not a real date' }
  }
  if (routine.last_weekly_review_week && routine.last_weekly_review_week >= weekStart) {
    return { due: false, weekStart, localDate, reason: 'this week is already reported' }
  }
  return { due: true, weekStart, localDate, reason: 'due' }
}

export interface GenerateOneInput {
  routine: EditorialRoutineRow
  weekStart: string
  now?: Date
  /**
   * Overwrite a report that already exists for this week.
   *
   * Staff only, and only from the "generate this week's review now" button — the Sunday cron never
   * passes it. The UNIQUE index is the cron's claim; a `force` that ignored it would let two
   * invocations write two different reports for one week and the second would win silently.
   */
  force?: boolean
  /**
   * Send the `weekly_review_ready` notification. The cron does; the staff button does NOT, because
   * a test run must not ring a client's bell for a report they did not ask for.
   */
  notify?: boolean
}

/**
 * Build, store and announce ONE routine's review for ONE week.
 *
 * The order is deliberate: open the run row, build, claim, stamp, notify, close the run row. The
 * insert is the claim, so a second caller racing this one gets `23505` and reports `already_done`
 * having spent one report's worth of reads and written nothing.
 */
export async function generateWeeklyReviewForRoutine(
  client: SupabaseClient,
  input: GenerateOneInput,
): Promise<WeeklyReviewOutcome> {
  const { routine, weekStart } = input
  const now = input.now ?? new Date()
  const base = { routineId: routine.id, workspaceId: routine.client_workspace_id, weekStart }

  const run = await startRoutineRun(client, {
    routineId: routine.id,
    workspaceId: routine.client_workspace_id,
    kind: 'weekly_review',
    summary: { week_start: weekStart },
  })

  try {
    const report = await buildWeeklyReview(client, { routine, weekStart, now })

    const stored = await storeWeeklyReview(client, {
      routine,
      weekStart,
      report,
      now,
      force: input.force === true,
    })

    if (stored === 'already_done') {
      await stampLastWeeklyReviewWeek(client, routine, weekStart)
      await finishRoutineRun(client, run?.id, {
        status: 'skipped',
        summary: { week_start: weekStart, outcome: 'already_done' },
      })
      return { ...base, status: 'already_done' }
    }

    await stampLastWeeklyReviewWeek(client, routine, weekStart)

    if (input.notify !== false) {
      await notifyRoutine(client, {
        ownerUserId: routine.owner_user_id,
        type: 'weekly_review_ready',
        title: 'Last week’s review is ready',
        message: weeklyNotificationMessage(report),
        href: todayReviewHref(routine.client_workspace_id, weekStart),
      })
    }

    await finishRoutineRun(client, run?.id, {
      status: 'succeeded',
      summary: {
        week_start: weekStart,
        outcome: stored,
        days_confirmed_by_silence: report.week.days_confirmed_by_silence,
        pieces_published: report.week.pieces_published,
      },
    })

    return { ...base, status: stored }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[weekly-review] a routine’s review failed', { routineId: routine.id, message })
    await finishRoutineRun(client, run?.id, { status: 'failed', error: message })
    return { ...base, status: 'failed', reason: message }
  }
}

/**
 * The bell's one sentence. The unread-day count leads here too, for the same reason it leads the
 * card: it is the number that tells a client whether this product is working the way they think.
 */
export function weeklyNotificationMessage(report: WeeklyReviewReport): string {
  const week = report.week
  const wentOut = week.days_confirmed_by_human + week.days_confirmed_by_silence
  if (wentOut === 0) {
    return `Nothing went out last week. ${week.days_planned} ${week.days_planned === 1 ? 'day was' : 'days were'} planned.`
  }
  if (week.days_confirmed_by_silence === 0) {
    return `${wentOut} ${wentOut === 1 ? 'day' : 'days'} went out and someone looked at every one of them.`
  }
  return `${week.days_confirmed_by_silence} of the ${wentOut} ${wentOut === 1 ? 'day' : 'days'} that went out went out without anyone looking.`
}

/** Insert the report, or replace it when staff asked for a rebuild. `23505` is the week's claim. */
async function storeWeeklyReview(
  client: SupabaseClient,
  params: {
    routine: EditorialRoutineRow
    weekStart: string
    report: WeeklyReviewReport
    now: Date
    force: boolean
  },
): Promise<'created' | 'replaced' | 'already_done'> {
  const { routine, weekStart, report, now, force } = params

  const { error } = await client.from('editorial_weekly_reviews').insert({
    routine_id: routine.id,
    client_workspace_id: routine.client_workspace_id,
    week_start: weekStart,
    generated_at: now.toISOString(),
    report: report as unknown as Record<string, unknown>,
  })

  if (!error) return 'created'
  if ((error as { code?: string }).code !== '23505') {
    throw new Error(`editorial_weekly_reviews insert failed: ${error.message}`)
  }
  if (!force) return 'already_done'

  const { error: updateError } = await client
    .from('editorial_weekly_reviews')
    .update({
      generated_at: now.toISOString(),
      report: report as unknown as Record<string, unknown>,
    })
    .eq('routine_id', routine.id)
    .eq('week_start', weekStart)

  if (updateError) {
    throw new Error(`editorial_weekly_reviews replace failed: ${updateError.message}`)
  }
  return 'replaced'
}

/**
 * Move the skip hint FORWARD only.
 *
 * A staff rebuild of an older week must not drag this backwards — the hourly cron reads it to decide
 * whether it has anything to do, and a hint pointing at March would make it rebuild every week
 * between then and now, one an hour.
 */
async function stampLastWeeklyReviewWeek(
  client: SupabaseClient,
  routine: EditorialRoutineRow,
  weekStart: string,
): Promise<void> {
  if (routine.last_weekly_review_week && routine.last_weekly_review_week >= weekStart) return

  const { error } = await client
    .from('editorial_routines')
    .update({ last_weekly_review_week: weekStart })
    .eq('id', routine.id)

  if (error) {
    console.error('[weekly-review] could not stamp last_weekly_review_week', {
      routineId: routine.id,
      error: error.message,
    })
  }
}

export interface WeeklyReviewSweepSummary {
  considered: number
  created: number
  replaced: number
  already_done: number
  not_due: number
  failed: number
  results: WeeklyReviewOutcome[]
}

/**
 * The Sunday sweep: every active routine that is due, reviewed once.
 *
 * Runs hourly rather than at a fixed UTC hour because every routine carries its own zone, and
 * "08:00 Sunday" is a different instant for each of them. The idempotency is the UNIQUE index, so
 * an hour that runs twice writes one report.
 *
 * One routine's failure is caught and counted; it never ends the sweep for the rest.
 */
export async function generateWeeklyReviews(
  client: SupabaseClient,
  input: { now?: Date } = {},
): Promise<WeeklyReviewSweepSummary> {
  const now = input.now ?? new Date()
  const summary: WeeklyReviewSweepSummary = {
    considered: 0,
    created: 0,
    replaced: 0,
    already_done: 0,
    not_due: 0,
    failed: 0,
    results: [],
  }

  const routines = await listActiveRoutines(client)

  for (const routine of routines) {
    const due = weeklyReviewDue(routine, now)
    if (!due.due || !due.weekStart) {
      summary.not_due += 1
      continue
    }

    summary.considered += 1
    const outcome = await generateWeeklyReviewForRoutine(client, {
      routine,
      weekStart: due.weekStart,
      now,
      notify: true,
    })
    summary.results.push(outcome)

    if (outcome.status === 'created') summary.created += 1
    else if (outcome.status === 'replaced') summary.replaced += 1
    else if (outcome.status === 'already_done') summary.already_done += 1
    else summary.failed += 1
  }

  return summary
}

// ─── What the card reads ─────────────────────────────────────────────────────────────────────────

const REVIEW_COLUMNS = 'id, routine_id, client_workspace_id, week_start, generated_at, report, created_at'

/** One stored review — the named week, or the newest one when no week is asked for. */
export async function getWeeklyReview(
  client: SupabaseClient,
  params: { routineId: string; weekStart?: string | null },
): Promise<EditorialWeeklyReviewRow | null> {
  let query = client
    .from('editorial_weekly_reviews')
    .select(REVIEW_COLUMNS)
    .eq('routine_id', params.routineId)

  if (params.weekStart) query = query.eq('week_start', params.weekStart)

  const { data, error } = await query.order('week_start', { ascending: false }).limit(1)
  if (error) throw new Error(`editorial_weekly_reviews read failed: ${error.message}`)
  return ((data ?? []) as unknown as EditorialWeeklyReviewRow[])[0] ?? null
}

/** The weeks that have a report, newest first — the card's week picker. */
export async function listWeeklyReviewWeeks(
  client: SupabaseClient,
  routineId: string,
  limit = 12,
): Promise<string[]> {
  const { data, error } = await client
    .from('editorial_weekly_reviews')
    .select('week_start')
    .eq('routine_id', routineId)
    .order('week_start', { ascending: false })
    .limit(Math.min(Math.max(1, limit), 52))

  if (error) throw new Error(`editorial_weekly_reviews list failed: ${error.message}`)
  return ((data ?? []) as { week_start: string }[]).map((row) => row.week_start)
}

export interface WeeklyReviewView {
  /** `null` means this workspace has no routine — the card renders nothing at all. */
  hasRoutine: boolean
  /** `null` means the routine exists and no review has been generated yet. */
  weekStart: string | null
  generatedAt: string | null
  report: WeeklyReviewReport | null
  availableWeeks: string[]
  /** The routine's zone, so the card can print an instant in the client's own clock. */
  timezone: string | null
}

/**
 * Everything the Today page's weekly-review section shows, assembled once on the server.
 *
 * `today-view.ts`'s posture, for its reason: a browser making three calls gets three snapshots, and
 * the week the report is FOR would be chosen by different code from the code that fetched it.
 *
 * A stored report that will not parse is returned as `null` with the week still named, rather than
 * throwing: a report is a record of a past week and a renderer that 500s on one bad row takes every
 * other week down with it.
 */
/**
 * ENG-1141: the review a non-staff viewer gets. Outside-service dollars are what A47 pays its
 * vendors — a client reading them reads our margin — so only staff see them. Credits stay.
 */
export function withoutVendorDollars(view: WeeklyReviewView): WeeklyReviewView {
  if (!view.report) return view
  // A window without a cost block (an older stored report) has nothing to hide.
  const strip = <W extends { cost: { vendor_usd: number; ledger_usd: number } }>(window: W): W =>
    window?.cost ? { ...window, cost: { ...window.cost, vendor_usd: 0, ledger_usd: 0 } } : window
  return { ...view, report: { ...view.report, week: strip(view.report.week), cumulative: strip(view.report.cumulative) } }
}

export async function loadWeeklyReviewView(
  client: SupabaseClient,
  params: { workspaceId: string; weekStart?: string | null },
): Promise<WeeklyReviewView> {
  const routine = await getRoutineForWorkspace(client, params.workspaceId)
  if (!routine) {
    return {
      hasRoutine: false,
      weekStart: null,
      generatedAt: null,
      report: null,
      availableWeeks: [],
      timezone: null,
    }
  }

  const [row, availableWeeks] = await Promise.all([
    getWeeklyReview(client, { routineId: routine.id, weekStart: params.weekStart ?? null }),
    listWeeklyReviewWeeks(client, routine.id),
  ])

  if (!row) {
    return {
      hasRoutine: true,
      weekStart: params.weekStart ?? null,
      generatedAt: null,
      report: null,
      availableWeeks,
      timezone: routine.timezone,
    }
  }

  const parsed = weeklyReviewReportSchema.safeParse(row.report)
  if (!parsed.success) {
    console.error('[weekly-review] a stored report would not parse', {
      routineId: routine.id,
      weekStart: row.week_start,
      issues: parsed.error.issues.slice(0, 3),
    })
  }

  return {
    hasRoutine: true,
    weekStart: row.week_start,
    generatedAt: row.generated_at,
    report: parsed.success ? parsed.data : null,
    availableWeeks,
    timezone: routine.timezone,
  }
}
