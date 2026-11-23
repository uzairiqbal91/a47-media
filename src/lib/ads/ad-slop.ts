/**
 * ENG-2266 — the slop dashboard's arithmetic: how often each AI check fails, overall, by video AI
 * and by ad template, from saved `ad_check_runs`. Pure: no database or network, so every number on
 * the page is checked by a unit test.
 *
 * A run is judged only on the checks of its own version and mode (`parseAiCheck`): a check a run
 * didn't have is not counted for it. A warning is not a fail; it is counted on its own. A skipped
 * check is left out of that check's runs.
 */
import { AD_CHECK_LABELS, type AnyCheckId } from './ad-review-checks'
import { parseAiCheck } from './ad-review-view'

/** One saved run, with what it was about. */
export interface SlopRun {
  result: unknown
  /** The video AI that made the video, e.g. `seedance-2-5`. Null: unknown. */
  videoModel: string | null
  /** The ad template, e.g. `Talking head`. Null: unknown. */
  template: string | null
}

export interface CheckRate {
  id: AnyCheckId
  label: string
  /** Runs that judged this check (not skipped). */
  runs: number
  fails: number
  warns: number
}

export interface GroupRates {
  name: string
  runs: number
  /** Runs whose overall result failed. */
  failedRuns: number
  checks: CheckRate[]
}

export interface SlopSummary {
  runs: number
  /** Runs whose result couldn't be read. Left out of every count. */
  unreadable: number
  failedRuns: number
  checks: CheckRate[]
  byModel: GroupRates[]
  byTemplate: GroupRates[]
  /** Every check that appears, in first-seen order, for the group tables' columns. */
  checkIds: AnyCheckId[]
}

const UNKNOWN = 'Unknown'

function tally(into: Map<AnyCheckId, CheckRate>, id: AnyCheckId, status: string) {
  if (status === 'skipped') return
  const row = into.get(id) ?? { id, label: AD_CHECK_LABELS[id], runs: 0, fails: 0, warns: 0 }
  into.set(id, row)
  row.runs += 1
  if (status === 'fail') row.fails += 1
  else if (status === 'warn') row.warns += 1
}

export function slopSummary(runs: SlopRun[]): SlopSummary {
  const checks = new Map<AnyCheckId, CheckRate>()
  const groups = { model: new Map<string, { runs: number; failedRuns: number; checks: Map<AnyCheckId, CheckRate> }>(), template: new Map<string, { runs: number; failedRuns: number; checks: Map<AnyCheckId, CheckRate> }>() }
  const order: AnyCheckId[] = []
  let unreadable = 0
  let failedRuns = 0
  let read = 0

  for (const run of runs) {
    const check = parseAiCheck(run.result)
    if (!check) {
      unreadable += 1
      continue
    }
    read += 1
    const failed = check.overall === 'fail'
    if (failed) failedRuns += 1
    const keys = [
      ['model', run.videoModel?.trim() || UNKNOWN],
      ['template', run.template?.trim() || UNKNOWN],
    ] as const
    for (const [dim, name] of keys) {
      const g = groups[dim].get(name) ?? { runs: 0, failedRuns: 0, checks: new Map() }
      groups[dim].set(name, g)
      g.runs += 1
      if (failed) g.failedRuns += 1
      for (const c of check.checks) tally(g.checks, c.id, c.status)
    }
    for (const c of check.checks) {
      if (!order.includes(c.id)) order.push(c.id)
      tally(checks, c.id, c.status)
    }
  }

  const toGroups = (m: Map<string, { runs: number; failedRuns: number; checks: Map<AnyCheckId, CheckRate> }>): GroupRates[] =>
    [...m.entries()]
      .map(([name, g]) => ({ name, runs: g.runs, failedRuns: g.failedRuns, checks: order.flatMap((id) => (g.checks.has(id) ? [g.checks.get(id)!] : [])) }))
      .sort((a, b) => b.runs - a.runs || a.name.localeCompare(b.name))

  return {
    runs: read,
    unreadable,
    failedRuns,
    checks: order.flatMap((id) => (checks.has(id) ? [checks.get(id)!] : [])),
    byModel: toGroups(groups.model),
    byTemplate: toGroups(groups.template),
    checkIds: order,
  }
}

/** A share as a whole percent, or a dash when there is nothing to divide by. Never NaN. */
export function pct(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)}%` : '–'
}
