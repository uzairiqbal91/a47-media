import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import {
  buildGuidelineReport,
  GUIDELINE_RULE_MUTE_THRESHOLD,
  MUTE_MIN_BLOCKS,
  type GuidelineClearanceRow,
  type GuidelineReportRow,
} from '@/lib/content/guideline-compliance-report'

/**
 * GET /api/compliance/guideline-report — §15 U10 (R16, R21).
 *
 * The surface every Success Criterion in the plan is evaluated from. Per rule, per workspace, over
 * a window:
 *
 *   - the BLOCK RATE, over `compliant + violated` and nothing else;
 *   - the JUDGE-FAILURE share and the GATE-DISABLED share as first-class figures, because a total
 *     judge outage drives the block rate to zero and "0% blocked" is exactly what a perfectly
 *     behaved fleet also reports;
 *   - repaired-then-compliant, distinguishable from never-violated;
 *   - the OPERATOR DISPOSITION, so a high block rate reads as a judge problem or a rule problem
 *     rather than being guessed at;
 *   - which rules have MUTED themselves, beside their own rates.
 *
 * ─── STAFF ONLY ───
 *
 * It reports across every workspace at once, and its rows name a client's own editorial rules and
 * how often their articles broke them. That is an A47 operations view, on the same footing as the
 * cross-client roster — and the clearance it reports on is staff-only for the same reason (KTD17).
 *
 * Query params:
 *   days        — window, default 21 (the plan's third-week trigger), max 90
 *   workspace_id — narrow to one workspace
 */
export const runtime = 'nodejs'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(req: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = await createServiceClient()
  const { data: isStaff, error: staffErr } = await service.rpc('is_staff', { uid: user.id })
  if (staffErr) {
    console.error('[guideline-report] is_staff RPC failed:', staffErr)
    return NextResponse.json({ error: 'Could not verify access' }, { status: 500 })
  }
  if (isStaff !== true) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  const { searchParams } = new URL(req.url)
  const days = Math.min(Math.max(parseInt(searchParams.get('days') || '21', 10) || 21, 1), 90)
  const workspaceId = searchParams.get('workspace_id')
  if (workspaceId && !UUID.test(workspaceId)) {
    return NextResponse.json({ error: 'workspace_id must be a uuid' }, { status: 400 })
  }
  const since = new Date(Date.now() - days * 86_400_000).toISOString()

  let query = service
    .from('content_outputs')
    // ENG-372 — `guideline_skip_reason` is the recorded WHY behind an unjudged piece. Selected here
    // so the report can stop inferring it.
    .select('id, run_id, client_workspace_id, created_at, guideline_verdict, guideline_check, guideline_skip_reason')
    .gte('created_at', since)
    .eq('is_current', true)
  if (workspaceId) query = query.eq('client_workspace_id', workspaceId)

  const { data: rows, error } = await query
  if (error) {
    console.error('[guideline-report] content_outputs query failed:', error.message)
    return NextResponse.json({ error: 'Could not read the compliance verdicts' }, { status: 500 })
  }

  // ─── ENG-373 — the runs that produced NO output row at all ───
  //
  // Every §15 coverage number above is computed from `content_outputs`. A run that dies BEFORE the
  // insert leaves no row, so it is not in the numerator, not in the denominator, and not in any
  // bucket — it is invisible to a report that only ever looks at outputs. Measured over
  // 2026-08-06 → 2026-08-20: 14 of 223 runs (6.3%) wrote nothing, all `failed`.
  //
  // This does not change the block rate, and deliberately so: publish blocking cannot refuse a
  // piece that was never created. What it changes is every CLAIM about coverage — including in
  // client-facing material — which is why the number is reported beside the buckets rather than
  // folded into them. A run with no output row now shows up as its own figure instead of vanishing.
  //
  // Same family as ENG-299: a metric computed from stored rows cannot see what the pipeline refused
  // to write.
  let runsQuery = service
    .from('runs')
    .select('id, client_workspace_id, status')
    .gte('created_at', since)
  if (workspaceId) runsQuery = runsQuery.eq('client_workspace_id', workspaceId)
  const { data: runRows, error: runsError } = await runsQuery
  if (runsError) {
    // NOT fatal — the verdict buckets are still correct without it. But NOT silent either: a zero
    // here must mean "no run vanished", never "we could not check", which is the distinction
    // `clearanceReadFailed` below already draws for its own read.
    console.error('[guideline-report] runs query failed:', runsError.message)
  }

  const outputRunIds = new Set(
    (rows ?? [])
      .map((r) => (r as { run_id?: string | null }).run_id)
      .filter((id): id is string => typeof id === 'string'),
  )
  const runsWithoutOutput = (runRows ?? []).filter(
    (r) => !outputRunIds.has((r as { id: string }).id),
  )

  // The clearances, from the audit log — the ONLY record of what an operator thought of a block.
  let clearanceQuery = service
    .from('client_workspace_audit_log')
    .select('client_workspace_id, new_value')
    .eq('field', 'guideline_gate_override')
    .gte('changed_at', since)
  if (workspaceId) clearanceQuery = clearanceQuery.eq('client_workspace_id', workspaceId)
  const { data: clearanceRows, error: clearanceError } = await clearanceQuery
  if (clearanceError) {
    // NOT fatal, but NOT silent either. Without the dispositions the block rate is still correct;
    // it just cannot be read as a judge problem or a rule problem, which is most of the point.
    console.error('[guideline-report] clearance query failed:', clearanceError.message)
  }

  const clearances: GuidelineClearanceRow[] = (clearanceRows ?? []).map((r) => {
    const value = (r as { new_value?: unknown }).new_value
    const disposition = value && typeof value === 'object'
      ? (value as { disposition?: unknown }).disposition
      : null
    return {
      workspaceId: (r as { client_workspace_id?: string | null }).client_workspace_id ?? null,
      disposition: typeof disposition === 'string'
        ? disposition as GuidelineClearanceRow['disposition']
        : null,
    }
  })

  return NextResponse.json({
    windowDays: days,
    since,
    // The threshold and its floor travel WITH the report. A muted rule read without them is a
    // number nobody can check, and the threshold is an env var that differs per environment.
    muteThreshold: GUIDELINE_RULE_MUTE_THRESHOLD,
    muteMinBlocks: MUTE_MIN_BLOCKS,
    // `clearanceReadFailed` is an explicit flag, never inferred from an empty array — "no operator
    // cleared anything" and "we could not read the clearances" are different facts and a zero
    // disposition count means the first.
    clearanceReadFailed: Boolean(clearanceError),
    // ENG-373 — runs in the window that produced no `content_outputs` row, so no coverage figure
    // above can see them. `runsReadFailed` is an explicit flag for the same reason
    // `clearanceReadFailed` is: a zero must mean "none vanished", never "we could not look".
    runsWithoutOutput: {
      total: runsWithoutOutput.length,
      byStatus: runsWithoutOutput.reduce<Record<string, number>>((acc, r) => {
        const status = (r as { status?: string | null }).status ?? 'unknown'
        acc[status] = (acc[status] ?? 0) + 1
        return acc
      }, {}),
      runsInWindow: (runRows ?? []).length,
    },
    runsReadFailed: Boolean(runsError),
    workspaces: buildGuidelineReport((rows ?? []) as GuidelineReportRow[], clearances),
  })
}
