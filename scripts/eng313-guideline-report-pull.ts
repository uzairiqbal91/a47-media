/**
 * ENG-313 — the evidence pull behind the §15 publish-block go/no-go.
 *
 * ── What this is ──
 * A READ-ONLY report. It prints, per workspace and per rule, the figures ENG-313's bars are read
 * from — block rate, judge-failure share, gate-disabled share, repair figures, operator
 * dispositions — over two named windows, with COVERAGE and JUDGE LIVENESS printed beside the rates
 * so a clean block rate on partial coverage or a dead judge cannot read as safety. It changes no
 * checker, judge, repair or report code, and writes nothing.
 *
 * Plan: docs/plans/2026-08-21-1913-chore-eng313-guideline-block-decision-plan.md (U1; R1, R2, R3, R12)
 *
 * ── The three traps this print-out is shaped around ──
 *
 *   1. A TOTAL JUDGE OUTAGE DRIVES THE BLOCK RATE TO ZERO (R3). Every piece resolves
 *      `judge_failed`, nothing is blocked, and "0% blocked" is exactly what a perfectly-behaved
 *      fleet also reports. So judge activity is printed FIRST, before any rate.
 *   2. A COVERAGE METRIC THAT STRADDLES ITS OWN SHIP DATE MEASURES THE DENOMINATOR (R2, KTD4).
 *      Both windows start at an instant the feature already existed, and the naive
 *      all-current-outputs share is printed beside the judgeable one rather than instead of it.
 *   3. A `violated` VERDICT WITH AN EMPTY VIOLATIONS LIST IS NOT A JUDGE CALL (R12). It is the
 *      ENG-317 word band, resolved by `verdictFrom` on a length breach alone. Pooling the two arms
 *      would let a length policy read as a judge false-positive rate, and vice versa.
 *
 * ── Usage ──
 *   npx tsx scripts/eng313-guideline-report-pull.ts
 *   npx tsx scripts/eng313-guideline-report-pull.ts --parity=21
 *
 * `--parity=<days>` recomputes the aggregate over the EXACT now-relative window
 * `GET /api/compliance/guideline-report?days=<days>` uses, so the two can be diffed line for line.
 *
 * READ-ONLY: every statement is a `select`. Safe to run against production repeatedly.
 */

import { readFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

import { AGENT_MEDIA_CONTENT_KIND, AGENT_VIDEO_STORYBOARD_KIND } from '@/lib/agent/media-bridge'
import { isArticleTextRequest } from '@/lib/automation/article-text-format'
import { readFormatIntent } from '@/lib/content/format-intent'
import {
  buildGuidelineReport,
  GUIDELINE_RULE_MUTE_THRESHOLD,
  MUTE_MIN_BLOCKS,
  isRuleMuteConfigured,
  type GuidelineClearanceRow,
  type GuidelineReportRow,
  type GuidelineWorkspaceReport,
} from '@/lib/content/guideline-compliance-report'
import {
  GUIDELINE_GATE_SHIP_BOUNDARY_TS,
  type GuidelineCheckRecord,
  type OverrideDisposition,
} from '@/lib/content/guideline-verdict'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

// ─── The two windows, pinned so a re-run reproduces the same table (KTD4) ───────────────────────
//
// Window A opens at the instant ENG-368 pinned from three independent sources — the ship commit,
// the deployed `GUIDELINE_VERDICT_MIGRATION_TS`, and the first verdict-bearing row — taking the
// LATEST of the three. Importing the constant rather than re-typing it keeps this script and the
// live `guidelineCheckNeverRan` predicate on ONE boundary; a second copy is how they drift.
const WINDOW_A_START = GUIDELINE_GATE_SHIP_BOUNDARY_TS

/**
 * Window B opens at the ENG-368 coverage fix (#623, live 2026-08-20).
 *
 * Before it, most verdicts were hidden by a denominator bug, so a rate computed across the fix
 * averages a broken instrument with a working one. Window B is the trustworthy denominator; window
 * A is printed beside it because a shorter window is a smaller sample, and the bars have to be read
 * knowing which is which.
 */
const WINDOW_B_START = '2026-08-20T00:00:00.000Z'

/**
 * Workspaces whose rows are practice, not client work (R12).
 *
 * PINNED, not inferred from the name — a name is not a fact about a workspace, and a heuristic on
 * "(test)" would silently reclassify a client the day somebody renames one. Sourced from
 * `docs/analysis/2026-08-20-eng368-verdict-coverage.md` §6, which named the four workspaces the
 * judged sample came from, and confirmed with the operator before the first pull.
 *
 * AN UNLISTED WORKSPACE DEFAULTS TO PRODUCTION. That is the conservative direction for a bar that
 * decides whether a paid client's article can be refused: the error this can make is holding a test
 * workspace to a production bar, never letting a production workspace hide inside a test average.
 */
const TEST_WORKSPACE_IDS = new Set<string>([
  '428450e4-2934-4af0-ba4d-418cc809ed62', // andre-trungphan (test)
  'cca82c6b-ecfd-4717-876c-9dd1c582377a', // Daman Markets — QA Asad (test)
  '2526fc16-6d08-487a-80ec-805b88d9845f', // xyz-2 (test)
  'db83fd65-10f8-4d41-b3e5-219cceddc27f', // Asad_test
  'b6d2f284-91d0-4cc4-a93c-8cf9eac25646', // Amna Test
  '98102ed4-a271-4ac6-a877-afae03e446c9', // ZZ Gate Test 5 Aug
  '2084510a-7f26-4602-b36b-e67b94a144a2', // ZZ U9b Test
  '0e4d45e6-cb59-41d2-b2ba-c6d1320a3255', // xyz
  '93faa98f-34ae-4597-b483-1654d2dc14c3', // xxx
])

/**
 * The §15 switch as it stands in production, restated from the U4 probe.
 *
 * `vercel env ls production` lists NEITHER `GUIDELINE_ENFORCEMENT_ENABLED` NOR
 * `GUIDELINE_ENFORCEMENT_WORKSPACES`, and per `src/lib/content/guideline-enforcement-flag.ts` both
 * halves default permissive — so the chain is live for EVERY workspace and the switch excludes
 * nobody from the judgeable denominator below. Stated as a constant rather than assumed, because if
 * it ever stops being true the coverage denominator is wrong and this line is where that shows.
 */
const PROD_SWITCH_PERMITS_EVERY_WORKSPACE = true

/** ENG-313's bars, read against the figures below. */
const BARS = {
  /** Block rate at or under 1-in-3 on every MEASURED production workspace. */
  blockRate: 1 / 3,
  /** Judge-failure share under 2%. */
  judgeFailedShare: 0.02,
} as const

const AGENT_PATH_KINDS = new Set<string>([AGENT_MEDIA_CONTENT_KIND, AGENT_VIDEO_STORYBOARD_KIND])

interface OutputRow {
  id: string
  created_at: string
  run_id: string | null
  client_workspace_id: string | null
  is_current: boolean | null
  guideline_verdict: string | null
  guideline_check: GuidelineCheckRecord | null
  kind: string | null
}

interface RunRow {
  id: string
  metadata: unknown
  format_specs: { spec_name: string | null; format: string | null } | null
}

interface ClearanceRow {
  client_workspace_id: string | null
  new_value: unknown
  changed_at: string | null
}

function rule(title: string) {
  console.log(`\n${'─'.repeat(100)}\n${title}\n${'─'.repeat(100)}`)
}

function pct(n: number, d: number): string {
  return d === 0 ? 'n/a (empty denominator)' : `${((n / d) * 100).toFixed(1)}%`
}

function share(value: number | null): string {
  return value === null ? 'n/a' : `${(value * 100).toFixed(1)}%`
}

function tally<T>(rows: readonly T[], key: (row: T) => string): Map<string, number> {
  const out = new Map<string, number>()
  for (const row of rows) out.set(key(row), (out.get(key(row)) ?? 0) + 1)
  return new Map([...out.entries()].sort((a, b) => b[1] - a[1]))
}

async function main() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !serviceKey) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be in .env.local')
  }
  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })

  /**
   * PostgREST caps a page at 1000 rows; every read below pages through it.
   *
   * `data` is typed `unknown` rather than `T[]` deliberately: the selects here rename a JSON
   * subpath (`kind:content->>kind`), which supabase-js types as `GenericStringError[]` — a shape no
   * row interface can satisfy, and one that fails `next build`'s type check even though this file
   * never ships to a browser. The cast is the honest place to absorb it: one line, named.
   */
  async function page<T>(
    build: (
      from: number,
      to: number,
    ) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  ): Promise<T[]> {
    const rows: T[] = []
    for (let from = 0; ; from += 1000) {
      const { data, error } = await build(from, from + 999)
      if (error) throw new Error(error.message)
      const batch = (data ?? []) as T[]
      rows.push(...batch)
      if (batch.length < 1000) return rows
    }
  }

  const OUTPUT_SELECT =
    'id, created_at, run_id, client_workspace_id, is_current, guideline_verdict, guideline_check, ' +
    "kind:content->>kind"

  /** `is_current = true` is the population the report ROUTE counts; this pull matches it exactly. */
  async function readOutputs(sinceIso: string): Promise<OutputRow[]> {
    return page<OutputRow>((from, to) =>
      sb
        .from('content_outputs')
        .select(OUTPUT_SELECT)
        .eq('is_current', true)
        .gte('created_at', sinceIso)
        .range(from, to),
    )
  }

  async function readClearances(sinceIso: string): Promise<ClearanceRow[]> {
    return page<ClearanceRow>((from, to) =>
      sb
        .from('client_workspace_audit_log')
        .select('client_workspace_id, new_value, changed_at')
        .eq('field', 'guideline_gate_override')
        .gte('changed_at', sinceIso)
        .range(from, to),
    )
  }

  /** The route's own mapping, copied so the parity check compares like with like. */
  function toClearanceRows(rows: readonly ClearanceRow[]): GuidelineClearanceRow[] {
    return rows.map((r) => {
      const value = r.new_value
      const disposition =
        value && typeof value === 'object' ? (value as { disposition?: unknown }).disposition : null
      return {
        workspaceId: r.client_workspace_id ?? null,
        disposition: typeof disposition === 'string' ? (disposition as OverrideDisposition) : null,
      }
    })
  }

  function toReportRows(rows: readonly OutputRow[]): GuidelineReportRow[] {
    return rows.map((row) => ({
      id: row.id,
      client_workspace_id: row.client_workspace_id,
      created_at: row.created_at,
      guideline_verdict: row.guideline_verdict as GuidelineReportRow['guideline_verdict'],
      guideline_check: row.guideline_check,
    }))
  }

  console.log('ENG-313 — §15 publish-block evidence pull (READ-ONLY)')
  console.log(`database: ${supabaseUrl}`)
  console.log(`pulled at: ${new Date().toISOString()}`)

  // ═══ PARITY MODE ══════════════════════════════════════════════════════════════════════════════
  //
  // The cross-check gate in the plan's Verification Contract. It reproduces the route's own window
  // — `now - days`, `is_current = true`, same clearance predicate — so the two aggregates can be
  // diffed line for line against `GET /api/compliance/guideline-report?days=<days>` opened as staff.
  const parityArg = process.argv.find((a) => a.startsWith('--parity'))
  if (parityArg) {
    const days = Math.min(Math.max(parseInt(parityArg.split('=')[1] ?? '21', 10) || 21, 1), 90)
    const since = new Date(Date.now() - days * 86_400_000).toISOString()
    rule(`PARITY — the route's own window: days=${days}, since=${since}`)
    const rows = await readOutputs(since)
    const clearances = await readClearances(since)
    const reports = buildGuidelineReport(toReportRows(rows), toClearanceRows(clearances))
    console.log(`  rows read: ${rows.length}   clearances read: ${clearances.length}`)
    console.log(`  muteThreshold ${GUIDELINE_RULE_MUTE_THRESHOLD}  muteMinBlocks ${MUTE_MIN_BLOCKS}  configured=${isRuleMuteConfigured()}`)
    console.log(
      '\n  diff this against: GET /api/compliance/guideline-report?days=' +
        `${days}  (staff session; the response echoes its own \`since\`, which will be MINUTES later\n` +
        '  than the one above — a delta of a row or two created in between is expected and is not a mismatch)\n',
    )
    console.log(JSON.stringify({ windowDays: days, since, workspaces: reports }, null, 2))
    console.log('\nDONE — parity mode. Read-only; nothing was written.')
    return
  }

  // ═══ Load the whole post-ship population once ═════════════════════════════════════════════════
  const outputs = await readOutputs(WINDOW_A_START)
  const clearanceRows = await readClearances(WINDOW_A_START)

  const runIds = [...new Set(outputs.map((r) => r.run_id).filter((id): id is string => Boolean(id)))]
  const runs: RunRow[] = []
  for (let i = 0; i < runIds.length; i += 200) {
    const { data, error } = await sb
      .from('runs')
      .select('id, metadata, format_specs!runs_format_spec_id_fkey(spec_name, format)')
      .in('id', runIds.slice(i, i + 200))
    if (error) throw new Error(error.message)
    runs.push(...((data ?? []) as unknown as RunRow[]))
  }
  const runById = new Map(runs.map((run) => [run.id, run]))

  const workspaces = await sb.from('client_workspaces').select('id, name, archived_at')
  if (workspaces.error) throw new Error(workspaces.error.message)
  const wsById = new Map((workspaces.data ?? []).map((ws) => [ws.id as string, ws]))

  /** The workspace's name, or the two non-workspace keys the report can produce. */
  function wsName(id: string): string {
    if (id === 'self_serve') return '(self-serve — no client workspace)'
    const ws = wsById.get(id)
    return ws ? `${ws.name as string}${ws.archived_at ? ' [archived]' : ''}` : `(unknown ${id.slice(0, 8)})`
  }
  function isTest(id: string): boolean {
    // Self-serve rows carry no client §15 to enforce and resolve `not_applicable` upstream. They
    // are neither a client's production work nor a test workspace, so they are reported apart from
    // both rather than being folded into the production average.
    return id !== 'self_serve' && TEST_WORKSPACE_IDS.has(id)
  }

  function isArticleShaped(row: OutputRow): boolean {
    const run = row.run_id ? runById.get(row.run_id) : undefined
    return isArticleTextRequest({
      intent: readFormatIntent(run?.metadata) ?? null,
      formatSpecName: run?.format_specs?.spec_name ?? null,
    })
  }
  function isAgentPath(row: OutputRow): boolean {
    return row.kind !== null && AGENT_PATH_KINDS.has(row.kind)
  }
  /** A row that CAN, by design, receive a verdict — the coverage denominator (R2). */
  function isJudgeable(row: OutputRow): boolean {
    return (
      isArticleShaped(row) &&
      !isAgentPath(row) &&
      Boolean(row.run_id) &&
      PROD_SWITCH_PERMITS_EVERY_WORKSPACE
    )
  }

  console.log(
    `\npopulation: content_outputs where is_current = true and created_at >= ${WINDOW_A_START}` +
      `  →  ${outputs.length} rows, ${clearanceRows.length} §15 clearances`,
  )

  // ═══ Per window ═══════════════════════════════════════════════════════════════════════════════
  const WINDOWS: Array<{ label: string; start: string; why: string }> = [
    {
      label: 'A · since the pinned ship instant',
      start: WINDOW_A_START,
      why: 'the longest window in which a row could carry a verdict at all — the largest sample, on a partly-broken instrument',
    },
    {
      label: 'B · since the ENG-368 coverage fix',
      start: WINDOW_B_START,
      why: 'the trustworthy denominator (#623, live 2026-08-20) — the smallest sample, on a working instrument',
    },
  ]

  for (const win of WINDOWS) {
    const rows = outputs.filter((r) => new Date(r.created_at).toISOString() >= win.start)
    const clearances = clearanceRows.filter(
      (c) => c.changed_at !== null && new Date(c.changed_at).toISOString() >= win.start,
    )

    rule(`WINDOW ${win.label}   start ${win.start}   ${rows.length} current outputs`)
    console.log(`  why this window: ${win.why}`)

    // ─── R3 · judge liveness FIRST, before any rate ───────────────────────────────────────────
    //
    // Printed above the block rate on purpose. A window with near-zero judge activity reads as an
    // instrument outage, and every rate below it is then a statement about the instrument rather
    // than about the fleet. Reading the bars first and the liveness second is how "0% blocked"
    // gets mistaken for a clean fleet.
    const judged = rows.filter((r) => r.guideline_check?.final !== undefined)
    const judgedDays = new Set(
      judged
        .map((r) => r.guideline_check?.judgedAt ?? r.guideline_check?.final.checkedAt ?? null)
        .filter((t): t is string => Boolean(t))
        .map((t) => t.slice(0, 10)),
    )
    const lastJudgedAt = judged
      .map((r) => r.guideline_check?.judgedAt ?? r.guideline_check?.final.checkedAt ?? '')
      .filter(Boolean)
      .sort()
      .at(-1)
    const windowDays = Math.max(
      1,
      Math.ceil((Date.now() - Date.parse(win.start)) / 86_400_000),
    )
    console.log(`\n  JUDGE LIVENESS (R3) — read this BEFORE any rate below`)
    console.log(`    pieces carrying a judge record   ${judged.length} of ${rows.length} current outputs`)
    console.log(`    distinct days the judge ran      ${judgedDays.size} of ~${windowDays} days in the window`)
    console.log(`    last judge record written        ${lastJudgedAt ?? '(none — the judge wrote nothing in this window)'}`)
    for (const [model, count] of tally(judged, (r) => r.guideline_check?.final.model ?? '(no model recorded)')) {
      console.log(`      ${String(count).padStart(4)}  ${model}`)
    }
    if (judged.length === 0) {
      console.log(
        `    ⚠ NO JUDGE ACTIVITY AT ALL in this window. Every rate below is a statement about the\n` +
          `      instrument, not the fleet. Per AE2 this reads as an instrument outage — a no-go — even\n` +
          `      though the block rate is arithmetically clean.`,
      )
    }

    // ─── R2 · coverage beside the rates ───────────────────────────────────────────────────────
    const judgeable = rows.filter(isJudgeable)
    const judgeableWithVerdict = judgeable.filter((r) => r.guideline_verdict)
    const anyVerdict = rows.filter((r) => r.guideline_verdict)
    console.log(`\n  COVERAGE (R2) — the share of current outputs carrying any verdict at all`)
    console.log(
      `    judgeable denominator   ${judgeableWithVerdict.length}/${judgeable.length} = ${pct(judgeableWithVerdict.length, judgeable.length)}`,
    )
    console.log(
      `      denominator: article-text format, pipeline creation path, a run attached, switch on`,
    )
    console.log(
      `    naive denominator       ${anyVerdict.length}/${rows.length} = ${pct(anyVerdict.length, rows.length)}` +
        `   (EVERY current output, including formats the check never enters by design)`,
    )
    console.log(
      `    ⚠ known gaps, neither fixed here (Scope Boundaries):\n` +
        `      ENG-372 — a NULL verdict is indistinguishable from a refused check, so the numerator\n` +
        `                above cannot separate "judged clean" from "never asked".\n` +
        `      ENG-373 — a run that died BEFORE the content_outputs insert leaves no row at all, so it\n` +
        `                is invisible to BOTH denominators. A stored-row metric cannot see it.\n` +
        `      Read the block rate as a rate over what was measured, never as a fleet safety figure.`,
    )

    // ─── R12 · the arm split, before the aggregate ─────────────────────────────────────────────
    //
    // `buildGuidelineReport` counts `stale_after_violation` INTO `violated` (both refuse at
    // publish), so the aggregate below cannot show the arms. Computed here from the rows.
    const refusing = rows.filter(
      (r) => r.guideline_verdict === 'violated' || r.guideline_verdict === 'stale_after_violation',
    )
    const judgeArm = refusing.filter((r) => (r.guideline_check?.final.violations ?? []).length > 0)
    const lengthArm = refusing.filter((r) => (r.guideline_check?.final.violations ?? []).length === 0)
    const staleRows = rows.filter((r) => r.guideline_verdict === 'stale_after_violation')
    console.log(`\n  ARM SPLIT (R12) — what the ${refusing.length} refusing verdicts actually are`)
    console.log(`    judge violations (named rules)   ${judgeArm.length}`)
    console.log(
      `    length-band blocks (empty list)  ${lengthArm.length}   ← the ENG-317 word band, resolved by ` +
        `\`verdictFrom\` on a length breach\n` +
        `                                          ALONE. Not a judge call, and never a judge false positive.`,
    )
    console.log(`    of which stale_after_violation   ${staleRows.length}   (edited since the violation — R13)`)
    if (judgeArm.length + lengthArm.length !== refusing.length) {
      throw new Error(
        `arm split ${judgeArm.length} + ${lengthArm.length} != refusing total ${refusing.length}`,
      )
    }
    console.log(`    ✓ the arms sum to the total refusing count (${refusing.length})`)

    // ─── R1 · the aggregate, test and production NEVER blended ─────────────────────────────────
    const reports = buildGuidelineReport(toReportRows(rows), toClearanceRows(clearances))
    const groups: Array<{ title: string; entries: GuidelineWorkspaceReport[] }> = [
      {
        title: 'PRODUCTION workspaces — the bars are read from THESE and only these',
        entries: reports.filter((r) => !isTest(r.workspaceId) && r.workspaceId !== 'self_serve'),
      },
      {
        title: 'TEST workspaces — reported apart; never averaged into a production rate',
        entries: reports.filter((r) => isTest(r.workspaceId)),
      },
      {
        title: 'SELF-SERVE — no client §15 to enforce; resolves not_applicable upstream',
        entries: reports.filter((r) => r.workspaceId === 'self_serve'),
      },
    ]

    for (const group of groups) {
      console.log(`\n  ${group.title}`)
      if (group.entries.length === 0) {
        console.log('    (none in this window)')
        continue
      }
      for (const r of group.entries) {
        const armJudge = refusing.filter(
          (row) =>
            (row.client_workspace_id ?? 'self_serve') === r.workspaceId &&
            (row.guideline_check?.final.violations ?? []).length > 0,
        ).length
        const armLength = refusing.filter(
          (row) =>
            (row.client_workspace_id ?? 'self_serve') === r.workspaceId &&
            (row.guideline_check?.final.violations ?? []).length === 0,
        ).length
        // A workspace with nothing measured has NO rate — printed as such, never as 0%. Reporting
        // 0% blocked for a client nothing was checked against reads as a perfect score.
        const rateLine =
          r.blockRate === null
            ? 'no rate — nothing was measured'
            : `${share(r.blockRate)}  (${r.violated}/${r.measured})` +
              (r.blockRate <= BARS.blockRate ? '  ✓ at or under the 1-in-3 bar' : '  ✗ ABOVE the 1-in-3 bar')
        const jfLine =
          r.judgeFailedShare === null
            ? 'n/a'
            : `${share(r.judgeFailedShare)}  (${r.judgeFailed}/${r.measured + r.notApplicable + r.judgeFailed + r.gateDisabled})` +
              (r.judgeFailedShare < BARS.judgeFailedShare ? '  ✓ under the 2% bar' : '  ✗ AT OR ABOVE the 2% bar')
        console.log(`\n    ${wsName(r.workspaceId)}`)
        console.log(`      block rate            ${rateLine}`)
        console.log(`      measured (denom)      ${r.measured}   = compliant ${r.compliant} + violated ${r.violated}` +
          (r.measured < 5 ? '   ⚠ UNMEASURABLE at this sample size (AE3): a bar read off this is noise' : ''))
        console.log(`      arm split             judge ${armJudge}, length-band ${armLength}`)
        console.log(`      judge-failure share   ${jfLine}`)
        console.log(`      gate-disabled share   ${share(r.gateDisabledShare)}  (${r.gateDisabled} pieces the check did not run on)`)
        console.log(`      not_applicable        ${r.notApplicable}   (no §15 rules to judge against)`)
        console.log(`      repaired → compliant  ${r.repairedToCompliant}   repair truncated ${r.repairTruncated}`)
        console.log(
          `      clearances            ${r.clearances}` +
            (r.clearances === 0
              ? '   (nobody cleared a block — so no operator disposition exists yet)'
              : `   judge_was_right ${r.dispositions.judge_was_right}, judge_was_wrong ${r.dispositions.judge_was_wrong}, rule_is_wrong ${r.dispositions.rule_is_wrong}`),
        )
        if (r.rules.length === 0) {
          console.log('      rules that blocked    (none)')
        } else {
          console.log('      rules that blocked:')
          for (const ruleCount of r.rules) {
            console.log(
              `        ${String(ruleCount.blocked).padStart(3)}×  ${share(ruleCount.blockRate)}  ` +
                `[${ruleCount.category ?? 'category unconfirmed'}]${ruleCount.muted ? '  MUTED' : ''}  ${ruleCount.rule}`,
            )
          }
        }
        if (r.unenforcedCountable.length > 0) {
          console.log('      countable §15 limits NOTHING enforces (R2 of the §15 plan):')
          for (const line of r.unenforcedCountable) console.log(`        · ${line}`)
        }
      }
    }
  }

  // ═══ The bars, read once, over window B ═══════════════════════════════════════════════════════
  rule('THE BARS — ENG-313, read over window B (the trustworthy denominator)')
  const bRows = outputs.filter((r) => new Date(r.created_at).toISOString() >= WINDOW_B_START)
  const bReports = buildGuidelineReport(
    toReportRows(bRows),
    toClearanceRows(
      clearanceRows.filter(
        (c) => c.changed_at !== null && new Date(c.changed_at).toISOString() >= WINDOW_B_START,
      ),
    ),
  )
  const prodReports = bReports.filter((r) => !isTest(r.workspaceId) && r.workspaceId !== 'self_serve')
  const measurable = prodReports.filter((r) => r.measured > 0)
  console.log(`  production workspaces present in window B:      ${prodReports.length}`)
  console.log(`  of those, with anything measured at all:        ${measurable.length}`)
  for (const r of measurable) {
    console.log(
      `    ${wsName(r.workspaceId).padEnd(36)} block rate ${share(r.blockRate)} over n=${r.measured}` +
        (r.blockRate !== null && r.blockRate > BARS.blockRate ? '   ✗ over 1-in-3' : '   ✓'),
    )
  }
  const overBar = measurable.filter((r) => r.blockRate !== null && r.blockRate > BARS.blockRate)
  const jfOverBar = bReports.filter(
    (r) => r.judgeFailedShare !== null && r.judgeFailedShare >= BARS.judgeFailedShare,
  )
  console.log(
    `\n  bar 1 — block rate ≤ 1-in-3 on every measured production workspace: ` +
      (measurable.length === 0
        ? 'UNREADABLE — no production workspace measured anything in this window'
        : overBar.length === 0
          ? 'CLEARS'
          : `FAILS on ${overBar.length} (${overBar.map((r) => wsName(r.workspaceId)).join(', ')})`),
  )
  console.log(
    `  bar 2 — judge-failure share < 2%: ` +
      (jfOverBar.length === 0
        ? 'CLEARS on every workspace'
        : `FAILS on ${jfOverBar.length} (${jfOverBar.map((r) => wsName(r.workspaceId)).join(', ')})`),
  )
  console.log(
    `\n  ⚠ A BAR THAT "CLEARS" ON AN EMPTY OR TINY DENOMINATOR HAS NOT CLEARED (AE3). The memo reads\n` +
      `    the sample size beside every rate, and thin or outage-shaped data is a no-go with a dated\n` +
      `    re-check — never a go by default.`,
  )

  rule('DONE — read-only. Nothing was written.')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
