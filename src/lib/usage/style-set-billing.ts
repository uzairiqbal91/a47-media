/**
 * ENG-1541 — price a Make-it-mine round and charge it to the client.
 *
 * The prices live in `prices.ts`. The money goes through `chargeWorkspaceUsage` (usage kind
 * `media`), `settleExactCost`, and `refundWorkspaceCharge`. There is no second ledger.
 *
 * A set is held before it is painted, then settled down to the exact vendor cost × 2.25.
 * A definite failure is refunded once. An unknown result is indeterminate: ops is told, and
 * nothing is refunded. A redo does not count toward the three rounds a brand gets each week.
 * When the client is out of usage, staff can choose to run the set on A47, as brand research does.
 *
 * "Once" is held by the variation row, not by memory: `brand_style_variations.charge_status`
 * (ENG-1540) moves held → settled | refunded | indeterminate in a conditional update, and only the
 * caller that wins that update touches the money. `refund_credits` has no dedupe of its own on
 * this path, so a retried failure must not reach it twice (critical-invariants: media refunds use
 * a table-specific guard).
 *
 * The caller re-checks the human (workspace owner or staff) before it calls these.
 */
import { randomUUID } from 'node:crypto'

import type { SupabaseClient } from '@supabase/supabase-js'

import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'
import { formatResetForEmail } from '@/lib/usage/limit-email'
import type { StyleChargeStatus } from '@/lib/brand/style-generations'
import {
  STYLE_ROUNDS_PER_BRAND_PER_WEEK,
  styleRoundsPerWeek,
  type StyleRoundKind,
  STYLE_ROUND_COST_TOTAL_USD,
  STYLE_REDO_COST_USD,
  STYLE_SET_ROUND_SIZE,
  styleRedoHoldCents,
  formatUsageDollars,
  styleRoundHoldCents,
  styleSetHoldCents,
} from '@/lib/usage/prices'
import { settleExactCost } from '@/lib/usage/settle-exact-cost'
import {
  asA47Paid,
  chargeWorkspaceUsage,
  currentWindowStart,
  noteWorkspaceOutOfUsageSafely,
  refundWorkspaceCharge,
  resolveWorkspaceBilling,
  staffMayRunOnA47,
  workspaceCanPay,
  type WorkspaceBilling,
  type WorkspaceChargeResult,
} from '@/lib/usage/workspace-billing'

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

export const STYLE_SET_CHARGE_INDETERMINATE_KIND = 'style_set_charge_indeterminate'

export function styleSetDedupeKey(variationId: string): string {
  return `style-set:${variationId}`
}

/**
 * The week this brand's round count belongs to, and the moment it goes back to zero. The client's
 * usage week (`anchor_at` + `period_start`, as the usage bar reads it); UTC Monday before the client
 * has one.
 */
export function styleRoundWindow(
  periodStart: string | null,
  now: number = Date.now(),
  anchorAt: string | null = periodStart,
): { windowStart: string; resetsAt: string } {
  const start = periodStart ? Date.parse(periodStart) : NaN
  const windowStartMs = Number.isFinite(start)
    ? Date.parse(currentWindowStart(anchorAt ?? periodStart!, periodStart!, now))
    : utcMonday(now)
  return {
    windowStart: new Date(windowStartMs).toISOString(),
    resetsAt: new Date(windowStartMs + WEEK_MS).toISOString(),
  }
}

function utcMonday(now: number): number {
  const day = new Date(now)
  const daysSinceMonday = (day.getUTCDay() + 6) % 7
  return Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() - daysSinceMonday)
}

/**
 * Three carousel rounds a week; reel rounds have their own ceiling of ten (ENG-1759).
 * `roundsThisWeek` is the rounds of the same kind AHEAD of this one in the week (never this round
 * itself, never a redo, never a failed round).
 */
export function styleRoundCap(input: {
  roundsThisWeek: number
  resetsAt: string
  redo: boolean
  kind?: StyleRoundKind
}): { ok: true } | { ok: false; message: string; resetsAt: string } {
  if (input.redo) return { ok: true }
  const kind = input.kind ?? 'image_carousel'
  const limit = styleRoundsPerWeek(kind)
  if (input.roundsThisWeek < limit) return { ok: true }
  const when = formatResetForEmail(input.resetsAt)
  return {
    ok: false,
    resetsAt: input.resetsAt,
    message: kind === 'reel'
      ? `This brand has already made ${limit} reel rounds this week. The next one is available on ${when}.`
      : `This brand has already made ${STYLE_ROUNDS_PER_BRAND_PER_WEEK} style rounds this week. The next round is available on ${when}. Redoing one set does not count toward this.`,
  }
}

/** Rounds that count this week: started or ready. A failed round was refunded and gives its place back. */
const COUNTED_ROUND_STATUSES = ['running', 'ready'] as const

/** ENG-1759 — reel rounds count among reel rounds; every other round counts among carousel rounds. */
const sameKind = (kind: StyleRoundKind) => (row: { kind?: string | null }) => (row.kind === 'reel') === (kind === 'reel')

async function roundsThisWeek(
  service: SupabaseClient,
  workspaceId: string,
  windowStart: string,
  resetsAt: string,
  kind: StyleRoundKind,
): Promise<Array<{ id: string; created_at: string }>> {
  const { data, error } = await service
    .from('brand_style_generations')
    .select('id, created_at, kind')
    .eq('client_workspace_id', workspaceId)
    .in('status', [...COUNTED_ROUND_STATUSES])
    .gte('created_at', windowStart)
    .lt('created_at', resetsAt)
  if (error) throw new Error(`style rounds: could not count this week's rounds: ${error.message}`)
  // Oldest first, id breaking a tie, so two rounds started at once agree on their order.
  return ((data ?? []) as Array<{ id: string; created_at: string; kind?: string | null }>)
    .filter(sameKind(kind))
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
}

/** What the screen shows beside "Make it mine". A prototype round was about 3 minutes. */
export const STYLE_ROUND_MINUTES = 3

/**
 * The quote for a round that has not been inserted yet. `roundsLeftThisWeek` counts rounds already
 * running or ready. A redo is not quoted here.
 */
export async function quoteStyleRound(
  service: SupabaseClient,
  input: { workspaceId: string; actorUserId: string; now?: number; kind?: StyleRoundKind },
): Promise<{
  usageCents: number
  minutes: number
  roundsLeftThisWeek: number
  resetsAt: string
  blocked: { message: string; resetsAt: string } | null
  billing: WorkspaceBilling
}> {
  const now = input.now ?? Date.now()
  const billing = await resolveWorkspaceBilling(service, {
    workspaceId: input.workspaceId,
    actorUserId: input.actorUserId,
  })
  const window = await roundWindowFor(service, billing, now)
  const kind = input.kind ?? 'image_carousel'
  const count = await countStyleRoundsThisWeek(service, input.workspaceId, window.windowStart, window.resetsAt, kind)
  const cap = styleRoundCap({ roundsThisWeek: count, resetsAt: window.resetsAt, redo: false, kind })
  const usageCents = styleRoundHoldCents()
  // ENG-1553 — a client owner (or staff on a brand A47 never covers) who cannot pay for the whole round is
  // told before Start, not after the reading. Staff who may still choose Run on A47 are not stopped here.
  const short = cap.ok && billing.paidBy === 'client' && !staffMayRunOnA47(billing) && !(await workspaceCanPay(service, billing, usageCents))
  return {
    usageCents,
    minutes: STYLE_ROUND_MINUTES,
    roundsLeftThisWeek: Math.max(0, styleRoundsPerWeek(kind) - count),
    resetsAt: window.resetsAt,
    blocked: !cap.ok
      ? { message: cap.message, resetsAt: cap.resetsAt }
      : short
        ? { message: roundOutOfUsageMessage(billing, usageCents), resetsAt: window.resetsAt }
        : null,
    billing,
  }
}

/** ENG-1553 — why a round cannot start when the payer's usage left is under the round's price. */
export function roundOutOfUsageMessage(billing: Pick<WorkspaceBilling, 'actorIsStaff'>, usageCents: number): string {
  const price = formatUsageDollars(usageCents)
  return billing.actorIsStaff
    ? `This customer's usage left does not cover a round of five style sets (${price}). A47 does not cover a customer's own brand.`
    : `Your usage left does not cover a round of five style sets (${price}). It comes back when your week resets, or add extra usage.`
}

/** Rounds of this kind this week that count toward its cap. For the screen's "rounds left". */
export async function countStyleRoundsThisWeek(
  service: SupabaseClient,
  workspaceId: string,
  windowStart: string,
  resetsAt: string,
  kind: StyleRoundKind = 'image_carousel',
): Promise<number> {
  return (await roundsThisWeek(service, workspaceId, windowStart, resetsAt, kind)).length
}

/**
 * How many counted rounds come before this one. The round's own row is never counted against it,
 * so every set in the third round sees 2. Ranking by start time (not a bare count) holds the cap
 * when two rounds start at once: both rows exist, both rank, only the first three pass.
 */
export async function styleRoundsAhead(
  service: SupabaseClient,
  workspaceId: string,
  generationId: string,
  windowStart: string,
  resetsAt: string,
  kind: StyleRoundKind = 'image_carousel',
): Promise<number> {
  const rounds = await roundsThisWeek(service, workspaceId, windowStart, resetsAt, kind)
  const index = rounds.findIndex((round) => round.id === generationId)
  return index === -1 ? rounds.length : index
}

async function roundWindowFor(
  service: SupabaseClient,
  billing: WorkspaceBilling,
  now: number,
): Promise<{ windowStart: string; resetsAt: string }> {
  const publisherId = billing.billingPublisherId
  if (!publisherId) return styleRoundWindow(null, now)
  const { data, error } = await service
    .from('usage_allowances')
    .select('period_start, anchor_at')
    .eq('publisher_id', publisherId)
    .maybeSingle()
  if (error) throw new Error(`style rounds: could not read the usage week: ${error.message}`)
  const periodStart = typeof data?.period_start === 'string' ? data.period_start : null
  const anchorAt = typeof data?.anchor_at === 'string' ? data.anchor_at : periodStart
  return styleRoundWindow(periodStart, now, anchorAt)
}

/**
 * What `brand_style_variations.charge` holds: the payer decided BEFORE the deduct, then the result
 * after it. A retry replays this payer and never decides again (a different payer would not hit
 * the first deduct's dedupe, and the client's hold would be orphaned).
 */
interface StoredStyleCharge {
  payer: Pick<WorkspaceBilling, 'paidBy' | 'a47Reason' | 'chargeTo' | 'billingPublisherId'>
  holdCents: number
  /**
   * One id per payer decision. Every later write (the result, a change of payer, a release) is
   * conditional on it, so a concurrent retry holding an older decision cannot undo a newer one.
   */
  attempt: string
  result?: Extract<WorkspaceChargeResult, { status: 'ok' }>
}

interface StyleOption {
  status: StyleChargeStatus | null
  charge: StoredStyleCharge | null
  letter: string
  version: number
  /** When the round started. A reading left overnight can finish after the weekly reset. */
  createdAt: string | null
  /** ENG-1759 — which weekly cap the round counts toward. */
  kind: StyleRoundKind
}

/**
 * The option and its charge pointer (ENG-1540 columns). Nothing here is a ledger of its own. An option
 * outside this round, or a round outside this workspace, is not found: never a cross-tenant charge.
 */
async function readStyleOption(
  service: SupabaseClient,
  input: { workspaceId: string; generationId: string; variationId: string },
): Promise<StyleOption | null> {
  const { data: round, error: roundError } = await service
    .from('brand_style_generations')
    .select('id, created_at, kind')
    .eq('id', input.generationId)
    .eq('client_workspace_id', input.workspaceId)
    .maybeSingle()
  if (roundError) throw new Error(`style sets: could not read the round: ${roundError.message}`)
  if (!round) return null
  const { data, error } = await service
    .from('brand_style_variations')
    .select('id, letter, version, charge_status, charge')
    .eq('id', input.variationId)
    .eq('generation_id', input.generationId)
    .maybeSingle()
  if (error) throw new Error(`style sets: could not read the option's charge: ${error.message}`)
  if (!data) return null
  const row = data as { letter: string; version: number; charge_status?: StyleChargeStatus | null; charge?: StoredStyleCharge | null }
  const createdAt = typeof (round as { created_at?: unknown }).created_at === 'string' ? (round as { created_at: string }).created_at : null
  const kind: StyleRoundKind = (round as { kind?: unknown }).kind === 'reel' ? 'reel' : 'image_carousel'
  return { status: row.charge_status ?? null, charge: row.charge ?? null, letter: row.letter, version: row.version, createdAt, kind }
}

/**
 * Move the pointer between states in one conditional update. True only for the caller whose update
 * won; the money moves only after a win.
 */
async function moveCharge(
  service: SupabaseClient,
  variationId: string,
  from: ReadonlyArray<StyleChargeStatus>,
  to: StyleChargeStatus | null,
  extra: Record<string, unknown> = {},
  /** Only when the stored payer decision is still this one. */
  attempt?: string,
): Promise<boolean> {
  let query = service
    .from('brand_style_variations')
    .update({ charge_status: to, ...extra, updated_at: new Date().toISOString() })
    .eq('id', variationId)
    .in('charge_status', [...from])
  if (attempt) query = query.eq('charge->>attempt', attempt)
  const { data, error } = await query
    .select('id')
    .maybeSingle()
  if (error) throw new Error(`style sets: could not record the charge: ${error.message}`)
  return Boolean(data)
}

/** The first write: nobody has held this option yet. */
async function claimFreshHold(
  service: SupabaseClient,
  variationId: string,
  stored: StoredStyleCharge,
): Promise<boolean> {
  const { data, error } = await service
    .from('brand_style_variations')
    .update({
      charge_status: 'held',
      charge_cents: stored.holdCents,
      charge_dedupe_key: styleSetDedupeKey(variationId),
      charge: stored,
      updated_at: new Date().toISOString(),
    })
    .eq('id', variationId)
    .is('charge_status', null)
    .select('id')
    .maybeSingle()
  if (error) throw new Error(`style sets: could not record the hold: ${error.message}`)
  return Boolean(data)
}

function payerOf(billing: WorkspaceBilling): StoredStyleCharge['payer'] {
  return { paidBy: billing.paidBy, a47Reason: billing.a47Reason, chargeTo: billing.chargeTo, billingPublisherId: billing.billingPublisherId }
}

function outOfUsage(billing: WorkspaceBilling, firstAsk: boolean): Extract<StyleSetBegun, { outcome: 'out_of_usage' }> {
  return {
    ok: false,
    outcome: 'out_of_usage',
    canRunOnA47: staffMayRunOnA47(billing),
    message: staffMayRunOnA47(billing)
      ? "The client's weekly usage is used up, so this style set was not started. To run it on A47, choose Run on A47."
      : billing.actorIsStaff
        ? "This customer's weekly usage is used up, so this style set was not started. A47 does not cover a customer's own brand."
        : firstAsk
          ? 'Your weekly usage is used up, so this style set was not started. It comes back when your week resets, or add extra usage.'
          : 'Your weekly usage is used up, so this style set was not started.',
  }
}

export type StyleSetBegun =
  | { ok: true; charge: Extract<WorkspaceChargeResult, { status: 'ok' }>; holdCents: number; billing: WorkspaceBilling }
  | { ok: false; outcome: 'cap'; message: string; resetsAt: string }
  | { ok: false; outcome: 'out_of_usage'; message: string; canRunOnA47: boolean }
  | { ok: false; outcome: 'error'; message: string }

/**
 * Hold one set before it is painted. A fresh set counts toward the weekly cap; a redo (any version
 * after the first, read from the stored option, never the caller's word) does not.
 * Out of usage stops the set, unless staff chose to run it on A47.
 *
 * Safe to call again for the same option: a set already held returns its stored hold, or replays
 * the stored payer if the first attempt stopped mid-deduct. It never re-checks the cap or the
 * balance, so a retry can neither refuse a set that is already charged nor charge another payer.
 */
export async function beginStyleSetCharge(
  service: SupabaseClient,
  input: {
    workspaceId: string
    actorUserId: string
    /** The round this set belongs to. Its own row never counts against it. */
    generationId: string
    variationId: string
    runOnA47?: boolean
    now?: number
  },
): Promise<StyleSetBegun> {
  let option: StyleOption | null
  let billing: WorkspaceBilling
  try {
    option = await readStyleOption(service, input)
    if (!option) return { ok: false, outcome: 'error', message: 'The style option was not found.' }
    // A set whose charge already finished is not charged again: a retry after a refund would hit
    // the hold's dedupe and paint for free. A redo is a new version with its own row.
    if (option.status && option.status !== 'held') {
      if (option.status === 'settling' || option.status === 'refunding') {
        // A claim nobody finished: tell ops (deduped), since a person has to look at it.
        await reportOpsAlert(service, {
          kind: STYLE_SET_CHARGE_INDETERMINATE_KIND,
          dedupeKey: styleSetDedupeKey(input.variationId),
          message: `Style set ${option.letter} version ${option.version} is stuck at ${option.status}. Check the client's usage.`,
          context: { variationId: input.variationId, chargeStatus: option.status },
        }).catch(() => undefined)
      }
      return { ok: false, outcome: 'error', message: `This style set's charge is already ${option.status}. Redo the set to paint it again.` }
    }
    billing = await resolveWorkspaceBilling(service, {
      workspaceId: input.workspaceId,
      actorUserId: input.actorUserId,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, outcome: 'error', message }
  }

  const redo = option.version > 1
  const label = `Style set ${option.letter} version ${option.version}`
  const hold = (payer: WorkspaceBilling, cents: number) => chargeWorkspaceUsage(service, {
    billing: payer,
    kind: 'media',
    cents,
    dedupeKey: styleSetDedupeKey(input.variationId),
    description: redo ? `${label} (redo)` : label,
    // No relatedId: it is `credit_transactions.related_run_id`, a foreign key to `runs`. A style
    // option is not a run, so passing its id failed every hold on the real database. The dedupe
    // key (`style-set:<variation id>`) already ties the charge to the option.
    costUsd: redo ? STYLE_REDO_COST_USD : STYLE_ROUND_COST_TOTAL_USD / STYLE_SET_ROUND_SIZE,
  })
  // The hold went through; record it against this payer decision. When that write does not land
  // (an error, or a newer decision replaced this one) the set is not painted on this call: a retry
  // replays the stored payer and the deduct's dedupe returns the same hold.
  const keepResult = async (stored: StoredStyleCharge, charge: Extract<WorkspaceChargeResult, { status: 'ok' }>): Promise<boolean> =>
    moveCharge(service, input.variationId, ['held'], 'held', { charge: { ...stored, result: charge } }, stored.attempt)
      .catch((error) => {
        console.error('[style-set-billing] could not keep the hold result:', error)
        return false
      })
  const notKept = { ok: false as const, outcome: 'error' as const, message: 'style sets: the hold went through but could not be recorded; try again.' }

  // ── A retry of an option that is already held ──
  if (option.status === 'held' && option.charge) {
    const stored = option.charge
    if (stored.result) return { ok: true, charge: stored.result, holdCents: stored.holdCents, billing: { ...billing, ...stored.payer } }
    const payer = { ...billing, ...stored.payer }
    const charge = await hold(payer, stored.holdCents)
    if (charge.status === 'ok') {
      if (!(await keepResult(stored, charge))) return notKept
      return { ok: true, charge, holdCents: stored.holdCents, billing: payer }
    }
    if (charge.status === 'out_of_usage') {
      // Nothing was held for this payer: the option is free to start again (unless a newer decision replaced it).
      await moveCharge(service, input.variationId, ['held'], null, { charge: null, charge_cents: null }, stored.attempt).catch(() => false)
      return outOfUsage(payer, false)
    }
    return { ok: false, outcome: 'error', message: charge.message }
  }

  // ── A fresh hold ──
  const now = input.now ?? Date.now()
  if (!redo) {
    let window: { windowStart: string; resetsAt: string }
    let ahead: number
    try {
      window = await roundWindowFor(service, billing, now)
      ahead = await styleRoundsAhead(service, input.workspaceId, input.generationId, window.windowStart, window.resetsAt, option.kind)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return { ok: false, outcome: 'error', message }
    }
    // A round that started last week and is approved after the reset is finishing, not a new slot.
    const started = option.createdAt
    const inThisWeek = started != null && started >= window.windowStart && started < window.resetsAt
    if (inThisWeek) {
      const cap = styleRoundCap({ roundsThisWeek: ahead, resetsAt: window.resetsAt, redo: false, kind: option.kind })
      if (!cap.ok) return { ok: false, outcome: 'cap', message: cap.message, resetsAt: cap.resetsAt }
    }
  }

  const holdCents = redo ? styleRedoHoldCents() : styleSetHoldCents()
  if (billing.paidBy === 'client' && !(await workspaceCanPay(service, billing, holdCents))) {
    await noteWorkspaceOutOfUsageSafely(service, billing, 'a style set')
    if (input.runOnA47 === true && staffMayRunOnA47(billing)) {
      billing = asA47Paid(billing, 'staff_confirmed')
    } else {
      return outOfUsage(billing, true)
    }
  }

  let stored: StoredStyleCharge = { payer: payerOf(billing), holdCents, attempt: randomUUID() }
  try {
    if (!(await claimFreshHold(service, input.variationId, stored))) {
      return { ok: false, outcome: 'error', message: 'This style set is already being charged.' }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, outcome: 'error', message }
  }

  let charge = await hold(billing, holdCents)
  // The read above can say there is room when `deduct_credits` then refuses. Staff who already
  // chose Run on A47 are not asked a second time. The new payer is recorded before it is charged.
  if (charge.status === 'out_of_usage' && input.runOnA47 === true && staffMayRunOnA47(billing) && billing.paidBy === 'client') {
    billing = asA47Paid(billing, 'staff_confirmed')
    const previous = stored.attempt
    stored = { payer: payerOf(billing), holdCents, attempt: randomUUID() }
    const recorded = await moveCharge(service, input.variationId, ['held'], 'held', { charge: stored }, previous).catch(() => false)
    if (!recorded) return { ok: false, outcome: 'error', message: 'style sets: could not record the change of payer' }
    charge = await hold(billing, holdCents)
  }
  if (charge.status === 'out_of_usage') {
    await moveCharge(service, input.variationId, ['held'], null, { charge: null, charge_cents: null }, stored.attempt).catch(() => false)
    return outOfUsage(billing, false)
  }
  // An error may or may not have deducted. The option stays held with its payer; a retry replays it
  // and the deduct's dedupe makes that safe.
  if (charge.status === 'error') return { ok: false, outcome: 'error', message: charge.message }

  if (!(await keepResult(stored, charge))) return notKept
  return { ok: true, charge, holdCents, billing }
}

export type StyleSetFinished =
  /** `settlePending`: the settle RPC failed; the whole hold stands and the option stays `settling` to be finished again. */
  | { outcome: 'settled'; chargedCents: number; refundedCents: number; settlePending?: true }
  | { outcome: 'refunded'; refunded: boolean }
  | { outcome: 'indeterminate' }
  /** Another call already finished this set's charge. Nothing was moved. */
  | { outcome: 'already_finished' }

/**
 * After the set is painted: settle to the exact cost. A definite failure is refunded once.
 * `unknown` means we cannot tell whether the paint happened: ops is alerted and the hold stays.
 *
 * Each path claims the option first (`settling` / `refunding`), then moves money, then records the
 * end state. A crash after the claim leaves the claim visible for ops. A settle may be replayed
 * (its RPC is deduplicated in the database); a refund never is (`refund_credits` has no dedupe here).
 */
export async function finishStyleSetCharge(
  service: SupabaseClient,
  input: {
    charge: Extract<WorkspaceChargeResult, { status: 'ok' }>
    variationId: string
    letter: string
    version: number
    result: 'painted' | 'failed' | 'unknown'
    /**
     * This set's vendor cost, in USD. Ignored unless the result is painted. A round's shared steps
     * (planning, reading the reference) are split evenly across its five sets, as the hold is;
     * a set is never settled above its own hold.
     */
    costUsd?: number
    /** False when a painted set's cost was not fully reported: the hold is kept. */
    costComplete?: boolean
  },
): Promise<StyleSetFinished> {
  const label = `Style set ${input.letter} version ${input.version}`
  if (input.result === 'unknown') {
    // Recorded on the option for the person who reconciles it. The hold stays either way. A set
    // another call already finished is not reported as an unrefunded hold.
    const moved = await moveCharge(service, input.variationId, ['held'], 'indeterminate').catch(() => null)
    if (moved === false) return { outcome: 'already_finished' }
    await reportOpsAlert(service, {
      kind: STYLE_SET_CHARGE_INDETERMINATE_KIND,
      dedupeKey: styleSetDedupeKey(input.variationId),
      message: `${label} finished with an unknown result. The hold was not refunded.`,
      context: {
        variationId: input.variationId,
        holdCents: input.charge.cents,
        chargedTo: input.charge.chargedTo,
      },
    })
    return { outcome: 'indeterminate' }
  }

  const noMoney = !input.charge.chargedTo || input.charge.cents <= 0

  if (input.result === 'failed') {
    if (!(await moveCharge(service, input.variationId, ['held'], 'refunding'))) return { outcome: 'already_finished' }
    const refunded = noMoney || await refundWorkspaceCharge(service, input.charge, `${label} failed`).catch(() => false)
    if (refunded) {
      await moveCharge(service, input.variationId, ['refunding'], 'refunded').catch(() => false)
      return { outcome: 'refunded', refunded: true }
    }
    // An error can come back from a refund that went through: never retried by itself.
    await moveCharge(service, input.variationId, ['refunding'], 'indeterminate').catch(() => false)
    await reportRefundFailure(service, {
      dedupeKey: styleSetDedupeKey(input.variationId),
      message: `${label} failed and the refund did not go through.`,
      context: { variationId: input.variationId, holdCents: input.charge.cents, chargedTo: input.charge.chargedTo },
    })
    return { outcome: 'refunded', refunded: false }
  }

  // Painted. `settling` may be claimed again by a retry: the settle RPC is deduplicated.
  if (!(await moveCharge(service, input.variationId, ['held', 'settling'], 'settling'))) return { outcome: 'already_finished' }
  const settled = noMoney
    ? { chargedCents: 0, refundedCents: 0 }
    : await settleExactCost(service, {
      publisherId: input.charge.chargedTo!,
      dedupeKey: styleSetDedupeKey(input.variationId),
      holdCents: input.charge.cents,
      costUsd: input.costUsd ?? 0,
      complete: input.costComplete !== false && input.costUsd != null,
      description: `${label} settled to exact cost`,
      usageRef: input.charge.usageRef,
    })
  if ('failed' in settled && settled.failed) {
    // settleExactCost already alerted. Left at `settling`, so finishing again re-runs the settle.
    return { outcome: 'settled', chargedCents: settled.chargedCents, refundedCents: settled.refundedCents, settlePending: true }
  }
  await moveCharge(service, input.variationId, ['settling'], 'settled').catch(() => false)
  return { outcome: 'settled', chargedCents: settled.chargedCents, refundedCents: settled.refundedCents }
}
