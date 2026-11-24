/**
 * ENG-2267 — "Fails and fixes" on an Ad review video: every automatic check run on the ad, the checks
 * that failed, where each fail goes (`FIX_ROUTES`) and what was done, plus the remakes and why the ad
 * was handed to a person. Pure: it reads the `ad_auto_checks` row and its remakes as stored.
 */
import { AD_CHECK_LABELS, type AdCheckId } from './ad-review-checks'
import { FIX_ROUTES, type FailAction, type FixRoute } from './auto-check-ad'

export type FixLoopRun = {
  checkedAt: string
  generationId: string
  attempt: number
  overall: string | null
  fails: { check: string; label: string; route: FixRoute | null }[]
  action: FailAction | null
}

export type FixLoopView = {
  status: string
  flagReason: string | null
  remakes: number
  reburns: number
  runs: FixLoopRun[]
  remakeReasons: { attempt: number; checks: string[] }[]
}

export const FIX_ROUTE_LABELS: Record<FixRoute, string> = {
  caption: 'Burn the captions again',
  remake: 'Re-plan and remake',
  brief: 'Fix the brief',
  length: 'Change the length asked for',
  person: 'A person decides',
}

export const FAIL_ACTION_LABELS: Record<FailAction, string> = {
  reburn: 'Captions burned again on the same video',
  remake: 'Remade',
  flagged: 'Handed to a person',
  delivered: 'Delivered with the fixes (customer ad, no remake)',
}

const ACTIONS = new Set<string>(Object.keys(FAIL_ACTION_LABELS))

function rec(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function labelFor(check: string): string {
  return (AD_CHECK_LABELS as Record<string, string>)[check] ?? check
}

function routeFor(check: string): FixRoute | null {
  return (FIX_ROUTES as Record<string, FixRoute>)[check] ?? null
}

export function buildFixLoopView(row: unknown, remakeRows: unknown[]): FixLoopView | null {
  const r = rec(row)
  if (!r || typeof r.status !== 'string') return null
  const runs: FixLoopRun[] = []
  for (const item of Array.isArray(r.results) ? r.results : []) {
    const run = rec(item)
    if (!run) continue
    const data = rec(run.data)
    const failed = Array.isArray(run.failed) ? run.failed.filter((id): id is string => typeof id === 'string') : []
    runs.push({
      checkedAt: typeof run.checkedAt === 'string' ? run.checkedAt : '',
      generationId: typeof run.generationId === 'string' ? run.generationId : '',
      attempt: typeof run.attempt === 'number' ? run.attempt : 0,
      overall: typeof data?.overall === 'string' ? data.overall : null,
      fails: failed.map((check) => ({ check, label: labelFor(check), route: routeFor(check) })),
      action: typeof run.action === 'string' && ACTIONS.has(run.action) ? run.action as FailAction : null,
    })
  }
  const remakeReasons = remakeRows.flatMap((item) => {
    const remake = rec(item)
    if (!remake || typeof remake.attempt !== 'number') return []
    const checks = (Array.isArray(remake.reason) ? remake.reason : [])
      .map((reason) => rec(reason)?.check)
      .filter((check): check is AdCheckId => typeof check === 'string')
      .map(labelFor)
    return [{ attempt: remake.attempt, checks }]
  })
  return {
    status: r.status,
    flagReason: typeof r.flag_reason === 'string' ? r.flag_reason : null,
    remakes: typeof r.remakes === 'number' ? r.remakes : 0,
    reburns: typeof r.reburns === 'number' ? r.reburns : 0,
    runs,
    remakeReasons,
  }
}
