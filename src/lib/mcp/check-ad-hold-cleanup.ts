/**
 * ENG-2055: give back `check_ad` holds that nobody will settle.
 *
 * A check whose charge outcome could not be read keeps the hold, raises `check_ad_unknown_charge`,
 * and hands the quote back so a retry reuses the same charge id. When nobody retries before the
 * quote expires, this job reads the ledger again and settles it:
 *
 * - a charge id with a deduction and no give-back (`<charge id>:returned`) is given back through
 *   `refundHold`, the check's own give-back, with the same key. The amount is read from the ledger:
 *   the deduction, less what a settle on that charge id already returned. A settle alone does not
 *   close the charge: the quote is not `done`, so the person never got the result, and the cents the
 *   settle kept go back too;
 * - a charge that never landed needs nothing;
 * - a ledger read that fails, or a deduction whose amount cannot be read, skips the quote until the
 *   next run. Nothing is refunded on a guess.
 *
 * Only quotes past `expires_at` by `HOLD_CLEANUP_GRACE_MS` are read. No new claim can start on an
 * expired quote (the claim is one conditional update on `expires_at > now`), and a claim made just
 * before expiry ends with the MCP function, which Vercel stops at its `maxDuration` (300 s). So no
 * check can still be running, or still settle, on a quote this job reads. `done` quotes are never
 * read here. The job writes no quote row.
 *
 * Finished checks (Andre, 17 Nov): a check that gave the person a result and then failed to give back
 * what it did not use kept the whole hold, and its settle raised a `refund_failure` alert that records
 * the real cost (`exactCents`). The job replays that settle with the check's own settle key (the charge
 * id), so the person keeps paying only the real cost (about 2 to 3 cents). The hold is read from the
 * ledger's deduction; the cost from the alert the check itself wrote. It acts only when:
 * - the alert is open or acked, is the settle's own (`(Ad check unused usage)`, `exactCents` a number)
 *   and was last raised more than `HOLD_CLEANUP_SETTLE_DELAY_MS` ago, so its quote has expired and no
 *   retry or running check can still move money on that charge;
 * - the alert carries no `refundCents`: that would mean the check also failed its full give-back, so
 *   the person never got the result. That charge is left to the quote path above, which gives back all
 *   of it;
 * - the ledger shows the deduction, and neither a settle nor a give-back on that charge id.
 * Anything else (no cost recorded, a cost at or above the hold, an unreadable ledger) is left to staff.
 *
 * Catch-up (Andre, 17 Nov): `since` widens the window for both paths, for one pass back to when
 * `check_ad` opened to customers (`CHECK_AD_CATCH_UP_SINCE`). `after` pages through the quotes: a run
 * that read a full page returns `nextAfter`, and the next call passes it back. The next page starts AT `nextAfter` (inclusive), so quotes that share
 * the boundary timestamp are never skipped (re-reading one is harmless: every give-back is keyed). When
 * the refund cap left quotes deferred, `nextAfter` stays at the earliest deferred quote, so paging
 * forward never leaves one behind.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import {
  CHECK_AD_QUOTE_TABLE,
  CHECK_AD_SETTLE_DESCRIPTION,
  CHECK_AD_UNKNOWN_CHARGE_ALERT,
  MAX_CHARGE_ATTEMPTS,
  QUOTE_TTL_MS,
  checkAdChargeId,
  ledgerRows,
  refundHold,
  returnKey,
  usageDifferenceDedupeId,
  type LedgerRow,
} from '@/lib/mcp/check-ad'
import { REFUND_FAILURE_KIND } from '@/lib/ops/report-refund-failure'
import { dedupeUsageRef } from '@/lib/usage/usage-ref'

/** Past `expires_at` by more than the MCP route's 300 s `maxDuration`, with room for clock drift. */
export const HOLD_CLEANUP_GRACE_MS = 10 * 60 * 1000
/**
 * A finished check's settle alert is acted on only once it is this old: a settle runs before its quote
 * expires, so by then the quote has expired by the grace and nothing else can move that charge.
 */
export const HOLD_CLEANUP_SETTLE_DELAY_MS = QUOTE_TTL_MS + HOLD_CLEANUP_GRACE_MS
/** Quotes that expired longer ago than this are left to staff (the alert stays open). */
export const HOLD_CLEANUP_LOOKBACK_MS = 3 * 24 * 60 * 60 * 1000
/**
 * The one-off catch-up reads back to here: `check_ad` opened to customers when ENG-2049 (#2457)
 * merged on 13 Nov. Starting at the beginning of that day is wider, never narrower.
 */
export const CHECK_AD_CATCH_UP_SINCE = '2026-11-13T00:00:00.000Z'
/** Settle alerts read per run. */
const HOLD_CLEANUP_MAX_ALERTS = 200
export const HOLD_CLEANUP_MAX_QUOTES = 200
/** At most 25 holds (about $17 of usage) are given back per run; the rest wait for the next run. */
export const HOLD_CLEANUP_MAX_REFUNDS = 25
/** Dedupe ids per ledger read, so the request stays well under URL limits. */
const IDS_PER_READ = 100

export type HoldCleanupSummary = {
  /** Expired, unfinished quotes read this run. */
  scanned: number
  /** Quotes with no charge on any of their charge ids. */
  notCharged: number
  /** Charges already given back or settled before this run. */
  alreadyClosed: number
  /** Charges this run gave back. */
  refunded: number
  /** Charges whose give-back failed (a refund-failure alert is raised; tried again next run). */
  failed: number
  /** Charges left for the next run because the refund cap was reached. */
  deferred: number
  /** Quotes skipped because the ledger could not be read. */
  unreadable: number
  alertsResolved: number
  /** Finished checks read this run: open settle-failure alerts old enough to act on. */
  finishedChecks: number
  /** True when the run read a full page of quotes or alerts, so more may be waiting. */
  truncated: boolean
  /**
   * Pass this back as `after` for the next page (read from it, inclusive). Set when the quote page was
   * full, or when the refund cap deferred quotes (then it is the earliest deferred quote).
   */
  nextAfter: string | null
}

type ExpiredQuote = { quoteId: string; publisherId: string; expiresAt: string }

type QuoteOutcome = {
  quote: ExpiredQuote
  /** Every charge id of the quote now has a known outcome: never charged, closed, or given back. */
  known: boolean
  /** Charge ids with a deduction on the ledger. */
  charged: string[]
  /** Charge ids this run gave back. */
  refunded: string[]
}

function chargeIds(quoteId: string): string[] {
  return Array.from({ length: MAX_CHARGE_ATTEMPTS }, (_, n) => checkAdChargeId(quoteId, n))
}

/** The give-back row (which closes a charge) and the settle row (which only lowers what is left). */
function giveBackId(chargeId: string): string {
  return usageDifferenceDedupeId(returnKey(chargeId))
}
function settleId(chargeId: string): string {
  return usageDifferenceDedupeId(chargeId)
}

function positiveSum(rows: LedgerRow[]): number {
  return rows.reduce((sum, row) => sum + (typeof row.amount === 'number' && row.amount > 0 ? row.amount : 0), 0)
}

async function readLedger(client: SupabaseClient, publisherId: string, ids: string[]): Promise<LedgerRow[] | 'error'> {
  const rows: LedgerRow[] = []
  for (let i = 0; i < ids.length; i += IDS_PER_READ) {
    const page = await ledgerRows(client, publisherId, ids.slice(i, i + IDS_PER_READ))
    if (page === 'error') return 'error'
    rows.push(...page)
  }
  return rows
}

async function expiredQuotes(client: SupabaseClient, now: Date, since: Date, after: string | null): Promise<ExpiredQuote[]> {
  let query = client
    .from(CHECK_AD_QUOTE_TABLE)
    .select('quote_id, publisher_id, state, expires_at')
    .in('state', ['quoted', 'claimed'])
    .lt('expires_at', new Date(now.getTime() - HOLD_CLEANUP_GRACE_MS).toISOString())
    .gte('expires_at', since.toISOString())
  // Inclusive: a quote that shares the previous page's last timestamp is read again, never skipped.
  if (after) query = query.gte('expires_at', after)
  const { data, error } = await query
    .order('expires_at', { ascending: true })
    .limit(HOLD_CLEANUP_MAX_QUOTES)
  if (error || !Array.isArray(data)) throw new Error(`check_ad quote read failed: ${error?.message ?? 'no rows'}`)
  const quotes: ExpiredQuote[] = []
  for (const row of data as Array<Record<string, unknown> | null>) {
    // The filter is repeated here, so a row the query should not have returned is never settled.
    if (row?.state !== 'quoted' && row?.state !== 'claimed') continue
    if (typeof row.quote_id !== 'string' || typeof row.publisher_id !== 'string' || typeof row.expires_at !== 'string') continue
    quotes.push({ quoteId: row.quote_id, publisherId: row.publisher_id, expiresAt: row.expires_at })
  }
  return quotes
}

type SettleAlert = { id: string; chargeId: string; publisherId: string; exactCents: number; context: unknown }

/**
 * Open settle-failure alerts of finished checks that are old enough to act on. Only an alert that the
 * check's own settle wrote qualifies; one that also records a failed full give-back (`refundCents`)
 * belongs to a check that never gave its result, and is left to the quote path.
 */
async function settleAlerts(client: SupabaseClient, now: Date, since: Date): Promise<{ alerts: SettleAlert[]; full: boolean } | 'error'> {
  const { data, error } = await client
    .from('ops_alerts')
    .select('id, dedupe_key, message, context, last_seen_at')
    .eq('kind', REFUND_FAILURE_KIND)
    .in('status', ['open', 'acked'])
    // Filtered in the query, before the limit: `refund_failure` is shared by every tool, and other
    // tools' open alerts must never fill the page and hide the check_ad ones.
    .like('message', `%(${CHECK_AD_SETTLE_DESCRIPTION})`)
    .lt('last_seen_at', new Date(now.getTime() - HOLD_CLEANUP_SETTLE_DELAY_MS).toISOString())
    .gte('last_seen_at', since.toISOString())
    .order('last_seen_at', { ascending: true })
    .limit(HOLD_CLEANUP_MAX_ALERTS)
  // Not fatal: the quote path may already have given money back this run, and its summary must still
  // be reported. Nothing is given back here until the alerts can be read.
  if (error || !Array.isArray(data)) {
    console.error('[check-ad-hold-cleanup] settle alert read failed:', error?.message ?? 'no rows')
    return 'error'
  }
  const alerts: SettleAlert[] = []
  for (const row of data as Array<Record<string, unknown> | null>) {
    if (typeof row?.id !== 'string' || typeof row.dedupe_key !== 'string' || typeof row.message !== 'string') continue
    if (!row.message.endsWith(`(${CHECK_AD_SETTLE_DESCRIPTION})`)) continue
    const context = row.context && typeof row.context === 'object' && !Array.isArray(row.context)
      ? (row.context as Record<string, unknown>)
      : null
    if (!context || context.rpc !== 'refund_usage_difference' || 'refundCents' in context) continue
    const { exactCents, publisherId } = context
    if (typeof publisherId !== 'string' || typeof exactCents !== 'number' || !Number.isInteger(exactCents) || exactCents < 0) continue
    alerts.push({ id: row.id, chargeId: row.dedupe_key, publisherId, exactCents, context: row.context })
  }
  return { alerts, full: data.length >= HOLD_CLEANUP_MAX_ALERTS }
}

/** The finished check's own settle, sent again with its key. `-1` means it had landed after all. */
async function replaySettle(
  client: SupabaseClient,
  publisherId: string,
  chargeId: string,
  amount: number,
): Promise<'returned' | 'already' | 'failed'> {
  try { // rpc-trycatch-ok: { error } checked below; try guards a network throw
    const { data, error } = await client.rpc('refund_usage_difference', {
      p_publisher_id: publisherId,
      p_dedupe_id: chargeId,
      p_amount: amount,
      p_description: CHECK_AD_SETTLE_DESCRIPTION,
      p_usage_ref: dedupeUsageRef(chargeId),
    })
    if (error) return 'failed'
    return data === -1 ? 'already' : 'returned'
  } catch {
    return 'failed'
  }
}

/**
 * Finished checks whose settle failed: give back the hold less the real cost. Runs after the quote
 * path and reads the ledger again, so a charge that path just gave back is seen as closed.
 */
async function settleFinishedChecks(
  client: SupabaseClient,
  summary: HoldCleanupSummary,
  now: Date,
  since: Date,
): Promise<number> {
  const read = await settleAlerts(client, now, since)
  if (read === 'error') {
    summary.unreadable += 1
    return 0
  }
  const { alerts, full } = read
  summary.finishedChecks = alerts.length
  if (full) summary.truncated = true
  let resolved = 0
  const byPublisher = new Map<string, SettleAlert[]>()
  for (const alert of alerts) byPublisher.set(alert.publisherId, [...(byPublisher.get(alert.publisherId) ?? []), alert])
  for (const [publisherId, own] of byPublisher) {
    const rows = await readLedger(client, publisherId, own.flatMap(({ chargeId }) => [chargeId, giveBackId(chargeId), settleId(chargeId)]))
    if (rows === 'error') {
      summary.unreadable += own.length
      continue
    }
    for (const alert of own) {
      const { chargeId } = alert
      const deductions = rows.filter((row) => row.type === 'deduction' && row.dedupe_id === chargeId)
      const refunds = rows.filter((row) => row.type === 'refund')
      const closedBy = refunds.some((row) => row.dedupe_id === giveBackId(chargeId))
        ? 'the hold had already been given back in full'
        : refunds.some((row) => row.dedupe_id === settleId(chargeId))
          ? 'the settle had landed after all'
          : null
      if (deductions.length === 1 && closedBy) {
        summary.alreadyClosed += 1
        if (await resolveAlert(client, alert, `ENG-2055 hold cleanup: ${closedBy}, so nothing was given back.`, now)) resolved += 1
        continue
      }
      // No charge on this id, a doubled row, or an amount that cannot be read: never guessed at.
      const amount = deductions.length === 1 ? deductions[0].amount : undefined
      if (typeof amount !== 'number' || amount >= 0) {
        summary.unreadable += 1
        continue
      }
      const unused = -amount - alert.exactCents
      // The check used all of its hold: it was right to keep it. Staff close the alert.
      if (unused <= 0) {
        summary.alreadyClosed += 1
        continue
      }
      if (summary.refunded + summary.failed >= HOLD_CLEANUP_MAX_REFUNDS) {
        summary.deferred += 1
        continue
      }
      const result = await replaySettle(client, publisherId, chargeId, unused)
      if (result === 'failed') {
        // The alert stays open and the next run tries the same key again.
        summary.failed += 1
        continue
      }
      if (result === 'already') summary.alreadyClosed += 1
      else summary.refunded += 1
      const note = result === 'already'
        ? 'ENG-2055 hold cleanup: the settle had landed after all, so nothing was given back.'
        : `ENG-2055 hold cleanup: gave back ${unused} unused cents of a finished check and kept its real cost (${alert.exactCents} cents).`
      if (await resolveAlert(client, alert, note, now)) resolved += 1
    }
  }
  return resolved
}

async function resolveAlert(
  client: SupabaseClient,
  row: { id: string; context: unknown },
  note: string,
  now: Date,
): Promise<boolean> {
  const context = row.context && typeof row.context === 'object' && !Array.isArray(row.context)
    ? (row.context as Record<string, unknown>)
    : {}
  const { error } = await client
    .from('ops_alerts')
    .update({
      status: 'resolved',
      resolved_by: null,
      resolved_at: now.toISOString(),
      context: { ...context, autoResolved: note, autoResolvedAt: now.toISOString() },
    })
    .eq('id', row.id)
    .in('status', ['open', 'acked'])
  if (error) console.error('[check-ad-hold-cleanup] alert resolve failed:', error.message)
  return !error
}

/**
 * Closes the staff alerts of quotes whose outcome is now known: the unknown-charge alert on any of
 * their charge ids, and the refund-failure alert on a charge id this run gave back. Best effort: an
 * alert left open is only noise, never money.
 */
async function resolveAlerts(client: SupabaseClient, outcomes: QuoteOutcome[], now: Date): Promise<number> {
  const unknownNote = new Map<string, string>()
  const refundNote = new Map<string, string>()
  for (const outcome of outcomes) {
    if (!outcome.known) continue
    const given = new Set(outcome.refunded)
    const charged = new Set(outcome.charged)
    for (const id of chargeIds(outcome.quote.quoteId)) {
      unknownNote.set(id, given.has(id)
        ? 'ENG-2055 hold cleanup: the charge had landed and was never given back; the job gave the hold back.'
        : charged.has(id)
          ? 'ENG-2055 hold cleanup: the charge had landed and was already given back or settled.'
          : 'ENG-2055 hold cleanup: the quote expired and no charge landed on this id, so nothing was taken.')
    }
    for (const id of outcome.refunded) refundNote.set(id, 'ENG-2055 hold cleanup: the hold was given back.')
  }
  let resolved = 0
  const close = async (kind: string, notes: Map<string, string>) => {
    const keys = [...notes.keys()]
    for (let i = 0; i < keys.length; i += IDS_PER_READ) {
      const { data, error } = await client
        .from('ops_alerts')
        .select('id, dedupe_key, context')
        .eq('kind', kind)
        .in('dedupe_key', keys.slice(i, i + IDS_PER_READ))
        .in('status', ['open', 'acked'])
      if (error || !Array.isArray(data)) {
        console.error('[check-ad-hold-cleanup] alert read failed:', error?.message ?? 'no rows')
        return
      }
      for (const row of data as Array<{ id: string; dedupe_key: string; context: unknown }>) {
        const note = notes.get(row.dedupe_key)
        if (note && await resolveAlert(client, row, note, now)) resolved += 1
      }
    }
  }
  await close(CHECK_AD_UNKNOWN_CHARGE_ALERT, unknownNote)
  await close(REFUND_FAILURE_KIND, refundNote)
  return resolved
}

export async function settleExpiredCheckAdHolds(
  client: SupabaseClient,
  options: {
    now?: Date
    /** Read back to here instead of the 3-day look-back (the one-off catch-up). */
    since?: Date
    /** The previous run's `nextAfter`: read only quotes that expired at or after it. */
    after?: string | null
  } = {},
): Promise<HoldCleanupSummary> {
  const now = options.now ?? new Date()
  const since = options.since ?? new Date(now.getTime() - HOLD_CLEANUP_LOOKBACK_MS)
  const quotes = await expiredQuotes(client, now, since, options.after ?? null)
  const full = quotes.length >= HOLD_CLEANUP_MAX_QUOTES
  const summary: HoldCleanupSummary = {
    scanned: quotes.length,
    notCharged: 0,
    alreadyClosed: 0,
    refunded: 0,
    failed: 0,
    deferred: 0,
    unreadable: 0,
    alertsResolved: 0,
    finishedChecks: 0,
    truncated: full,
    nextAfter: full ? quotes[quotes.length - 1].expiresAt : null,
  }

  const byPublisher = new Map<string, ExpiredQuote[]>()
  for (const quote of quotes) byPublisher.set(quote.publisherId, [...(byPublisher.get(quote.publisherId) ?? []), quote])

  const outcomes: QuoteOutcome[] = []
  /** The earliest quote the refund cap deferred: the next page must start no later than it. */
  let firstDeferred: string | null = null
  for (const [publisherId, own] of byPublisher) {
    const charges = await readLedger(client, publisherId, own.flatMap((quote) => chargeIds(quote.quoteId)))
    if (charges === 'error') {
      summary.unreadable += own.length
      continue
    }
    // The hold each charge took, from its deduction row (stored as a negative amount).
    const heldCents = new Map<string, number | null>()
    for (const row of charges) {
      if (row.type !== 'deduction') continue
      const cents = typeof row.amount === 'number' && row.amount < 0 ? -row.amount : null
      heldCents.set(row.dedupe_id, heldCents.has(row.dedupe_id) ? null : cents)
    }
    const charged = new Set(heldCents.keys())
    const held = own.map((quote) => ({ quote, ids: chargeIds(quote.quoteId).filter((id) => charged.has(id)) }))
    for (const { quote, ids } of held) {
      if (ids.length > 0) continue
      summary.notCharged += 1
      outcomes.push({ quote, known: true, charged: [], refunded: [] })
    }
    const withCharge = held.filter(({ ids }) => ids.length > 0)
    if (withCharge.length === 0) continue
    const closing = await readLedger(client, publisherId, withCharge.flatMap(({ ids }) => ids.flatMap((id) => [giveBackId(id), settleId(id)])))
    if (closing === 'error') {
      summary.unreadable += withCharge.length
      continue
    }
    const refunds = closing.filter((row) => row.type === 'refund')
    const givenBack = new Set(refunds.map((row) => row.dedupe_id))
    for (const { quote, ids } of withCharge) {
      // A deduction whose amount cannot be read (or a doubled row) is never guessed at: next run.
      if (ids.some((id) => heldCents.get(id) == null)) {
        summary.unreadable += 1
        continue
      }
      const outcome: QuoteOutcome = { quote, known: true, charged: ids, refunded: [] }
      for (const chargeId of ids) {
        if (givenBack.has(giveBackId(chargeId))) {
          summary.alreadyClosed += 1
          continue
        }
        const left = (heldCents.get(chargeId) as number) - positiveSum(refunds.filter((row) => row.dedupe_id === settleId(chargeId)))
        if (left <= 0) {
          summary.alreadyClosed += 1
          continue
        }
        if (summary.refunded + summary.failed >= HOLD_CLEANUP_MAX_REFUNDS) {
          summary.deferred += 1
          outcome.known = false
          if (firstDeferred === null || Date.parse(quote.expiresAt) < Date.parse(firstDeferred)) firstDeferred = quote.expiresAt
          continue
        }
        const result = await refundHold(client, publisherId, chargeId, left)
        if (result === 'failed') {
          summary.failed += 1
          outcome.known = false
        } else if (result === 'nothing_left') {
          summary.alreadyClosed += 1
        } else {
          summary.refunded += 1
          outcome.refunded.push(chargeId)
        }
      }
      outcomes.push(outcome)
    }
  }

  // Paging forward past a deferred quote would leave it behind for good once it is older than the
  // look-back. Held only when this run gave something back, so a page of failures cannot loop forever.
  if (firstDeferred !== null && summary.refunded > 0) summary.nextAfter = firstDeferred

  summary.alertsResolved = await resolveAlerts(client, outcomes, now)
  summary.alertsResolved += await settleFinishedChecks(client, summary, now, since)
  return summary
}
