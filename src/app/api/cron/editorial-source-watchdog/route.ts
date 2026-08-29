/**
 * ENG-298 U5 (R4/R5) — the daily editorial sourcing watchdog.
 *
 * WHY IT EXISTS: the upstream feed carried sources on 100% of March stories and then lost them to a
 * broken threshold gate. Nothing noticed for roughly four months. ENG-299 fixed the gate; this is
 * the thing that would have caught it on day one.
 *
 * WHAT IT MEASURES (KTD3 — receipts, not flags): `news.created_at` arrivals. Append-only evidence
 * that nothing on the happy path erases, so the guard reads something that survives the transitions
 * it is detecting. Sourced-ness is counted in APP CODE with the one shared predicate
 * (`articleHasSources`), because no jsonb filter expresses it — see that function for why.
 *
 * THE ARMS (R4), all evaluated, all independent:
 *   - zero ingest      — no editorial arrival at all in 24h. Silence is a failure mode too, and it
 *                        is the one a "share of arrivals" metric can never see.
 *   - daily share      — ≥5 arrivals and under 80% sourced. The five-arrival floor stops a
 *                        two-article day from paging on a 50% "rate".
 *   - 7-day slow burn  — the trailing week under 80% sourced. A low-volume regression never trips
 *                        the daily arm (it sits under the floor every day) and would otherwise slip
 *                        between the windows forever.
 *   - could-not-measure — a failed probe. NEVER counted as healthy and never conflated with a
 *                        sourcing alarm: "we did not look" and "we looked and it is bad" need
 *                        different responses, and collapsing them is how a broken probe reads as a
 *                        clean bill of health.
 *
 * DELIVERY (KTD4): the ops alert is raised FIRST and unconditionally; the Linear ticket is
 * reconciled after, best-effort. The stored issue id lives in the alert's `context` (which
 * `reportOpsAlert` now MERGES rather than replaces, so it survives every recurrence), and that id
 * plus the static per-kind dedupe key is what stops a daily duplicate.
 */
import { NextResponse } from 'next/server'

import { createServiceClient } from '@/lib/supabase/server'
import { articleHasSources } from '@/lib/content/sources'
import { reportOpsAlert, type OpsAlertResult } from '@/lib/ops/report-ops-alert'
import { fileLinearIssue, linearWriteRefusal, readLinearIssueState, reopenLinearIssue } from '@/lib/ops/linear-issues'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 120

/** Minimum arrivals before a SHARE is meaningful. Below it, a bad day is noise, not a signal. */
const MIN_ARRIVALS_FOR_SHARE = 5
/** The share every window is held to. */
const SOURCED_SHARE_FLOOR = 0.8
/** Bounded read: a day of editorial arrivals is ~100 rows; this is the ceiling, not the expectation. */
const MAX_ARRIVALS_SCANNED = 2_000

/**
 * Static per-alarm dedupe keys.
 *
 * STATIC, not date-stamped, and that is the whole dedupe design: a key containing today's date
 * would mint a new alert row — and a new Linear ticket — every single day the problem persists,
 * which is precisely the daily-duplicate failure KTD4 exists to prevent. One key per arm means one
 * row per arm, bumped on recurrence.
 */
const ALARM = {
  zeroIngest: { kind: 'editorial_source_watchdog', dedupeKey: 'editorial_zero_ingest' },
  dailyShare: { kind: 'editorial_source_watchdog', dedupeKey: 'editorial_sourced_share_24h' },
  slowBurn: { kind: 'editorial_source_watchdog', dedupeKey: 'editorial_sourced_share_7d' },
  couldNotMeasure: { kind: 'editorial_source_watchdog', dedupeKey: 'editorial_watchdog_probe_failed' },
} as const

type Window = { arrivals: number; sourced: number; share: number | null }

function summarise(rows: { sources: unknown }[]): Window {
  const arrivals = rows.length
  const sourced = rows.filter((row) => articleHasSources(row.sources)).length
  return { arrivals, sourced, share: arrivals === 0 ? null : sourced / arrivals }
}

const pct = (share: number | null) => (share === null ? 'n/a' : `${Math.round(share * 100)}%`)

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const service = await createServiceClient()
  const now = Date.now()
  const since24h = new Date(now - 24 * 60 * 60 * 1000).toISOString()
  const since7d = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString()

  // ONE read covering the wider window, split in app code. Two queries could straddle a write and
  // report a 24h count the 7-day count does not contain.
  const { data: rows, error } = await service
    .from('news')
    .select('news_id, created_at, sources')
    .eq('source_type', 'editorial')
    .gte('created_at', since7d)
    .order('created_at', { ascending: false })
    .limit(MAX_ARRIVALS_SCANNED)

  if (error) {
    // KTD3 — a failed probe is its own alarm, never a healthy answer and never a sourcing alarm.
    const alert = await reportOpsAlert(service, {
      ...ALARM.couldNotMeasure,
      message: 'Editorial sourcing watchdog could not measure — the arrivals probe failed',
      context: { error: error.message, checkedAt: new Date(now).toISOString() },
    })
    await reconcileLinearTicket(service, {
      alarm: ALARM.couldNotMeasure,
      alert,
      title: 'Editorial sourcing watchdog cannot measure',
      description:
        'The daily editorial sourcing watchdog could not read `news` arrivals, so today\'s sourcing '
        + 'health is UNKNOWN — not healthy.\n\n'
        + `Probe error: ${error.message}\n\n`
        + 'Owner: ENG-298. The check re-runs daily and this ticket reopens if it fails again.',
    })
    return NextResponse.json({ measured: false, alarm: 'could_not_measure', error: error.message })
  }

  const all = (rows ?? []) as { created_at: string; sources: unknown }[]
  const day = summarise(all.filter((row) => row.created_at >= since24h))
  const week = summarise(all)

  const fired: string[] = []
  const linear: Record<string, string> = {}

  const raise = async (
    alarm: { kind: string; dedupeKey: string },
    name: string,
    message: string,
    description: string,
  ) => {
    fired.push(name)
    // Ops alert FIRST and unconditionally (KTD4). The ticket is the second delivery, never the one
    // the alarm depends on.
    const alert = await reportOpsAlert(service, {
      ...alarm,
      message,
      context: {
        checkedAt: new Date(now).toISOString(),
        window24h: day,
        window7d: week,
      },
    })
    linear[name] = await reconcileLinearTicket(service, { alarm, alert, title: message, description })
  }

  const windowLines =
    `Trailing 24h: ${day.arrivals} editorial arrivals, ${day.sourced} sourced (${pct(day.share)}).\n`
    + `Trailing 7d: ${week.arrivals} editorial arrivals, ${week.sourced} sourced (${pct(week.share)}).`

  if (day.arrivals === 0) {
    await raise(
      ALARM.zeroIngest,
      'zero_ingest',
      'No editorial articles arrived in the last 24 hours',
      'The Workbench received ZERO editorial articles in the trailing 24 hours. Either upstream '
      + 'ingestion stopped or the feed is not reaching this database.\n\n'
      + `${windowLines}\n\n`
      + 'This arm exists because a sourcing metric computed from arrivals cannot see an absence of '
      + 'arrivals. Owner: ENG-298; upstream feed reliability is ENG-351.',
    )
  } else if (day.arrivals >= MIN_ARRIVALS_FOR_SHARE && (day.share ?? 1) < SOURCED_SHARE_FLOOR) {
    await raise(
      ALARM.dailyShare,
      'daily_share',
      `Editorial sourcing dropped to ${pct(day.share)} in the last 24 hours`,
      `Only ${day.sourced} of ${day.arrivals} editorial articles that arrived in the last 24 hours `
      + `carry sources (${pct(day.share)}, floor ${Math.round(SOURCED_SHARE_FLOOR * 100)}%).\n\n`
      + `${windowLines}\n\n`
      + 'This is the shape of the March-to-July silent loss ENG-299 fixed: check the upstream '
      + 'source-capture gate first. Unsourced articles are already unreachable for new work '
      + '(ENG-298), so the exposure is future content, not published content.',
    )
  }

  // Evaluated INDEPENDENTLY of the daily arms — a slow burn is exactly the regression whose every
  // individual day sits under the five-arrival floor.
  if (week.arrivals >= MIN_ARRIVALS_FOR_SHARE && (week.share ?? 1) < SOURCED_SHARE_FLOOR) {
    await raise(
      ALARM.slowBurn,
      'slow_burn',
      `Editorial sourcing is ${pct(week.share)} over the trailing 7 days`,
      `Only ${week.sourced} of ${week.arrivals} editorial articles that arrived in the last 7 days `
      + `carry sources (${pct(week.share)}, floor ${Math.round(SOURCED_SHARE_FLOOR * 100)}%).\n\n`
      + `${windowLines}\n\n`
      + 'No single day tripped the daily arm — this is a low-volume or missed-day regression that '
      + 'would otherwise slip between the daily windows. Owner: ENG-298.',
    )
  }

  return NextResponse.json({
    measured: true,
    window24h: day,
    window7d: week,
    alarms: fired,
    linear,
  })
}

/**
 * KTD4 — reconcile the alert's Linear ticket. File / reopen / leave alone, and never throw.
 *
 * The decision reads the STORED issue id, not the alert's insert-vs-bump outcome alone: a first
 * firing whose Linear call failed must still file on the second firing, and an alert row that
 * already carries an issue id must never file a second one however many times it recurs. Outcome
 * and stored id together are what make "file exactly once, reopen when closed" hold across a
 * failure.
 */
async function reconcileLinearTicket(
  service: Awaited<ReturnType<typeof createServiceClient>>,
  input: {
    alarm: { kind: string; dedupeKey: string }
    alert: OpsAlertResult
    title: string
    description: string
  },
): Promise<string> {
  const { alarm, alert, title, description } = input
  if (alert.outcome === 'dropped') {
    // The alert itself did not land, so there is no row to hang an issue id on. Filing anyway
    // would produce a ticket nothing remembers — and therefore a duplicate tomorrow.
    return 'skipped_alert_dropped'
  }

  // ENG-433 — refuse before the attempt, so a non-production run reports a deliberate SKIP rather
  // than a `file_failed:` string, and never writes a `linearLastError` that reads like an outage.
  // `fileLinearIssue`/`reopenLinearIssue` refuse independently; this arm exists so the operator-
  // facing outcome names the real reason. Logged because a silent non-file is indistinguishable
  // from a healthy day, which is the failure the could-not-measure arm exists to prevent.
  const writeRefusal = linearWriteRefusal()
  if (writeRefusal) {
    console.warn(
      `[editorial-source-watchdog] alarm ${alarm.dedupeKey} fired but Linear writes are refused: ${writeRefusal}. `
      + 'The ops alert was still recorded. This is expected on preview and local runs.',
    )
    return 'skipped_non_production'
  }

  const storedIssueId = typeof alert.context.linearIssueId === 'string' ? alert.context.linearIssueId : null

  const persist = async (patch: Record<string, unknown>) => {
    const merged = { ...alert.context, ...patch }
    const { error } = await service.from('ops_alerts').update({ context: merged }).eq('id', alert.alertId ?? '')
    if (error) console.error('[editorial-source-watchdog] alert context update failed:', error.message)
  }

  if (!storedIssueId) {
    const filed = await fileLinearIssue({ title, description })
    if (!filed.ok) {
      // Recorded, not lost: the next firing sees no issue id and tries again.
      await persist({ linearLastError: filed.error, linearLastAttemptAt: new Date().toISOString() })
      return `file_failed:${filed.error}`
    }
    await persist({
      linearIssueId: filed.data.id,
      linearIssueIdentifier: filed.data.identifier,
      linearIssueUrl: filed.data.url,
      linearLastError: null,
      linearFiledAt: new Date().toISOString(),
    })
    return `filed:${filed.data.identifier}`
  }

  const state = await readLinearIssueState(storedIssueId)
  if (!state.ok) {
    await persist({ linearLastError: state.error, linearLastAttemptAt: new Date().toISOString() })
    return `state_read_failed:${state.error}`
  }
  if (!state.data.closed) {
    // The alarm persists and the ticket is open. Nothing to do — the ops alert's occurrence count
    // already carries the recurrence, and a comment per day would be noise on a live ticket.
    return 'left_open'
  }
  const reopened = await reopenLinearIssue(storedIssueId)
  if (!reopened.ok) {
    await persist({ linearLastError: reopened.error, linearLastAttemptAt: new Date().toISOString() })
    return `reopen_failed:${reopened.error}`
  }
  await persist({ linearLastError: null, linearReopenedAt: new Date().toISOString() })
  return `reopened:${alarm.dedupeKey}`
}
