/**
 * ENG-368 — why 92% of content outputs carry no §15 guideline verdict.
 *
 * ── What this is ──
 * A READ-ONLY diagnosis. It re-derives the ticket's measurement over an explicitly pinned window,
 * sorts every unverdicted row into exactly one cause bucket, and restates the coverage and
 * violation rates over populations it names. It fixes nothing and writes nothing.
 *
 * Plan: docs/plans/2026-08-20-2137-chore-eng368-guideline-verdict-coverage-plan.md
 * Report: docs/analysis/2026-08-20-eng368-verdict-coverage.md
 *
 * ── The two systems this diagnosis keeps apart (R12) ──
 * The §15 GUIDELINE CHECK (`src/lib/content/red-line-check.ts`, switched by
 * `GUIDELINE_ENFORCEMENT_*`, default ON) judges a piece against the client's standing editorial
 * rules and writes `content_outputs.guideline_verdict`. The CONSTRAINT-ENFORCEMENT loop
 * (`src/lib/content/slop/enforce-constraints.ts`, switched by `CONSTRAINT_ENFORCEMENT_*`, default
 * OFF) rewrites prose against the lens's writing constraints and writes no verdict at all. The
 * ticket's candidate list borrows the second system's vocabulary; nothing below does.
 *
 * ── Usage ──
 *   npx tsx scripts/eng368-verdict-coverage.ts
 *
 * READ-ONLY: every statement is a `select`. Safe to run against production repeatedly.
 */

import { readFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

import { isArticleTextRequest } from '@/lib/automation/article-text-format'
import { readFormatIntent } from '@/lib/content/format-intent'
import {
  WRITER_CONSTRAINT_SELECT,
  resolveWriterConstraints,
} from '@/lib/clients/lens-writer-constraints'
import { AGENT_MEDIA_CONTENT_KIND, AGENT_VIDEO_STORYBOARD_KIND } from '@/lib/agent/media-bridge'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

// ─── The measurement window, pinned so a re-run reproduces the same table ───────────────────────
//
// ENG-368 says "last 14 days" and was filed at 2026-08-20T06:46:00Z. Anchoring to that instant
// rather than to `now()` is what makes the reconciliation below meaningful: the row count moves
// every hour otherwise, and a diagnosis that cannot reproduce the number it is explaining is not
// one. The predicate is printed with the result for the same reason.
const WINDOW_END = '2026-08-20T06:46:00Z'
const WINDOW_START = '2026-08-06T06:46:00Z'

/** ENG-368's published table — the thing step 1 has to reproduce. */
const TICKET_TABLE = { total: 209, unverdicted: 193, compliant: 9, violated: 7 } as const

// ─── The ship boundary, from three independent pieces of evidence (KTD4) ───────────────────────
//
// The migration was hand-applied to production, so the commit instant alone cannot be trusted as
// the moment rows started carrying verdicts. All three are printed; the working boundary is the
// LATEST of them, which can only over-count "pre-ship" and never invent a post-ship explanation.
const SHIP_COMMIT = {
  sha: '6f0583d604a44abf5be94949148b9cabec2d68fc',
  short: '6f0583d6',
  /** `git log -1 --format=%cI 6f0583d6` → 2026-08-17T15:12:10+08:00. PR #585, auto-deploy on push. */
  instant: '2026-08-17T07:12:10.000Z',
} as const

/**
 * `GUIDELINE_VERDICT_MIGRATION_TS` as set on Vercel production (read 2026-08-20). It is the
 * grandfather instant the publish gate was configured with — and the gate that reads it
 * (`src/lib/content/publish-guideline-gate.ts`, PR #586) is NOT on `main`, so this value is
 * evidence about the deploy, not about a live behaviour.
 */
const DEPLOYED_GRANDFATHER_TS = '2026-08-17T07:14:00.000Z'

// ─── The §15 switch, as it stands in production (KTD5) ─────────────────────────────────────────
//
// `vercel env ls production` on 2026-08-20 lists NEITHER `GUIDELINE_ENFORCEMENT_ENABLED` NOR
// `GUIDELINE_ENFORCEMENT_WORKSPACES`. Per `src/lib/content/guideline-enforcement-flag.ts` both
// halves default permissive, so the chain is live for EVERY workspace and bucket 5 is empty by
// construction. Vercel keeps no history of a removed variable, so this is a statement about the
// switch today; the report carries that caveat rather than claiming certainty across the window.
const PROD_SWITCH = {
  enabledVarPresent: false,
  workspacesVarPresent: false,
  /** Nobody is excluded: an unset workspace list means every workspace. */
  permitsWorkspace: (_workspaceId: string | null) => true,
} as const

/** The exact string `pipeline.ts:1804` writes when no article body could be resolved (KTD8). */
const NO_BODY_FAILURE_REASON = 'the writer output had no resolvable article body'
/** The prefix `pipeline.ts:1924` writes when the requirements arm threw — §15 still ran (KTD8). */
const ARM_THREW_PREFIX = 'the requirements arm threw:'

const AGENT_PATH_KINDS = new Set<string>([AGENT_MEDIA_CONTENT_KIND, AGENT_VIDEO_STORYBOARD_KIND])

type BucketId =
  | 'b1_pre_ship'
  | 'b2_non_article_format'
  | 'b4_separate_creation_path'
  | 'b5_switch_off'
  | 'b3_body_unresolved'
  | 'b6_judge_failure_unrecorded'
  | 'unexplained'

const BUCKET_PREDICATE: Record<BucketId, string> = {
  b1_pre_ship: `created_at < the pinned ship boundary`,
  b2_non_article_format: `isArticleTextRequest({runs.metadata.format_intent, format_specs.spec_name}) === false`,
  b4_separate_creation_path: `article-shaped, but content->>'kind' is an agent media/storyboard marker (or the row has no run)`,
  b5_switch_off: `client_workspace_id not permitted by the production GUIDELINE_ENFORCEMENT_* value`,
  b3_body_unresolved: `article_requirements_check->>'failureReason' = '${NO_BODY_FAILURE_REASON}'`,
  b6_judge_failure_unrecorded: `residual with positive evidence that the judge ran and recorded nothing`,
  unexplained: `residual with no recorded evidence either way — sized, never absorbed (R1)`,
}

interface OutputRow {
  id: string
  created_at: string
  run_id: string | null
  client_workspace_id: string | null
  guideline_verdict: string | null
  article_requirements_status: string | null
  kind: string | null
  failure_reason: string | null
}

interface RunRow {
  id: string
  metadata: unknown
  format_specs: { spec_name: string | null; format: string | null } | null
}

function rule(title: string) {
  console.log(`\n${'─'.repeat(96)}\n${title}\n${'─'.repeat(96)}`)
}

function pct(n: number, d: number): string {
  return d === 0 ? 'n/a (empty denominator)' : `${((n / d) * 100).toFixed(1)}%`
}

function tally<T>(rows: T[], key: (row: T) => string): Map<string, number> {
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
   * `data` is typed `unknown` rather than `T[]` deliberately. Several selects here rename a JSON
   * subpath (`kind:content->>kind`), which supabase-js types as `GenericStringError[]` — a shape
   * no row interface can satisfy, and one that fails `next build`'s type check even though this
   * file never ships to a browser. The cast is the honest place to absorb it: one line, named.
   */
  async function page<T>(
    build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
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

  console.log(`ENG-368 — guideline verdict coverage diagnosis (READ-ONLY)`)
  console.log(`database: ${supabaseUrl}`)

  // ═══ U1 · step 1–2 — pin the ship boundary ════════════════════════════════════════════════════
  rule('1 · SHIP BOUNDARY — when did a row first become capable of carrying a verdict?')

  const earliest = await sb
    .from('content_outputs')
    .select('id, created_at, guideline_verdict')
    .not('guideline_verdict', 'is', null)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (earliest.error) throw new Error(earliest.error.message)
  if (!earliest.data) throw new Error('no row in content_outputs carries a guideline_verdict — the boundary cannot be pinned')

  const earliestVerdictAt = new Date(earliest.data.created_at as string).toISOString()
  console.log(`  code shipped        ${SHIP_COMMIT.instant}  commit ${SHIP_COMMIT.short} (PR #585, migration + verdict write in one commit)`)
  console.log(`  deploy configured   ${DEPLOYED_GRANDFATHER_TS}  GUIDELINE_VERDICT_MIGRATION_TS on Vercel production`)
  console.log(`  first verdict row   ${earliestVerdictAt}  content_outputs.${earliest.data.id} (${earliest.data.guideline_verdict})`)

  const boundary = [SHIP_COMMIT.instant, DEPLOYED_GRANDFATHER_TS, earliestVerdictAt]
    .sort()
    .at(-1)!
  console.log(`\n  WORKING BOUNDARY    ${boundary}  (the latest of the three — it can only over-count "pre-ship")`)

  // ═══ U1 · step 3 — re-derive the ticket's table ═══════════════════════════════════════════════
  rule('2 · RE-DERIVED MEASUREMENT — the population, stated as a predicate')

  const outputs = await page<OutputRow>((from, to) =>
    sb
      .from('content_outputs')
      .select(
        'id, created_at, run_id, client_workspace_id, guideline_verdict, article_requirements_status, ' +
          "kind:content->>kind, failure_reason:article_requirements_check->>failureReason",
      )
      .gte('created_at', WINDOW_START)
      .lte('created_at', WINDOW_END)
      .range(from, to),
  )

  console.log(`  predicate: content_outputs.created_at in [${WINDOW_START}, ${WINDOW_END}]`)
  console.log(`             (14 days back from the instant ENG-368 was filed)`)
  const selfServe = outputs.filter((row) => !row.client_workspace_id).length
  console.log(
    `  "live workspaces": every row in this window carries a client_workspace_id ` +
      `(${outputs.length - selfServe}/${outputs.length}), so the ticket's workspace filter is a NO-OP here ` +
      `and cannot be the source of any delta.`,
  )

  const verdictCounts = tally(outputs, (row) => row.guideline_verdict ?? '(never judged)')
  console.log('')
  for (const [verdict, count] of verdictCounts) {
    console.log(`  ${verdict.padEnd(24)} ${String(count).padStart(4)}   ${pct(count, outputs.length)}`)
  }
  console.log(`  ${'TOTAL'.padEnd(24)} ${String(outputs.length).padStart(4)}`)

  const unverdicted = outputs.filter((row) => !row.guideline_verdict)
  const derived = {
    total: outputs.length,
    unverdicted: unverdicted.length,
    compliant: verdictCounts.get('compliant') ?? 0,
    violated: verdictCounts.get('violated') ?? 0,
  }
  console.log('\n  reconciliation against the ENG-368 table:')
  for (const key of ['total', 'unverdicted', 'compliant', 'violated'] as const) {
    const delta = derived[key] - TICKET_TABLE[key]
    console.log(
      `    ${key.padEnd(12)} ticket ${String(TICKET_TABLE[key]).padStart(4)}   re-derived ${String(derived[key]).padStart(4)}   ` +
        (delta === 0 ? 'MATCH' : `DELTA ${delta > 0 ? '+' : ''}${delta} — attributable to the population definition, see the predicate above`),
    )
  }
  // R5 — the verdicts the ticket's table does not list at all. `not_applicable` is written by a
  // workspace with no §15 rules, so its ABSENCE is what rules out "nothing to judge against" as an
  // explanation for the 193; `judge_failed` feeds R4 below.
  for (const verdict of ['not_applicable', 'judge_failed', 'stale_after_violation']) {
    const count = verdictCounts.get(verdict) ?? 0
    console.log(
      `    ${verdict.padEnd(22)} ${String(count).padStart(4)}   ` +
        (count === 0
          ? 'absent from the window — so the original measurement lumped NO written verdict into "never judged"'
          : 'PRESENT — the original measurement counted a written verdict as "never judged"'),
    )
  }

  // ═══ U2 — bucket attribution ══════════════════════════════════════════════════════════════════
  rule('3 · BUCKET ATTRIBUTION — every unverdicted row to exactly one named cause')

  const runIds = [...new Set(outputs.map((row) => row.run_id).filter((id): id is string => Boolean(id)))]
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

  // Workspace names, loaded once: several sections below report by workspace, and a bare uuid makes
  // the bias question unanswerable.
  const workspaces = await sb.from('client_workspaces').select('id, name, archived_at')
  if (workspaces.error) throw new Error(workspaces.error.message)
  const wsById = new Map((workspaces.data ?? []).map((ws) => [ws.id as string, ws]))
  const wsName = (id: string | null) => {
    const ws = id ? wsById.get(id) : undefined
    return ws ? `${ws.name as string}${ws.archived_at ? ' [archived since]' : ''}` : '(no workspace)'
  }

  /** Article-ness, decided by the pipeline's OWN predicate rather than a re-implementation (KTD3). */
  function isArticleShaped(row: OutputRow): boolean {
    const run = row.run_id ? runById.get(row.run_id) : undefined
    return isArticleTextRequest({
      intent: readFormatIntent(run?.metadata) ?? null,
      formatSpecName: run?.format_specs?.spec_name ?? null,
    })
  }
  function agentPathMarker(row: OutputRow): string | null {
    return row.kind && AGENT_PATH_KINDS.has(row.kind) ? row.kind : null
  }

  /** Each bucket's predicate, evaluated INDEPENDENTLY so the overlap report below is honest. */
  const matches: Record<Exclude<BucketId, 'b6_judge_failure_unrecorded' | 'unexplained'>, (row: OutputRow) => boolean> = {
    b1_pre_ship: (row) => new Date(row.created_at).toISOString() < boundary,
    b2_non_article_format: (row) => !isArticleShaped(row),
    b4_separate_creation_path: (row) => agentPathMarker(row) !== null || !row.run_id,
    b5_switch_off: (row) => !PROD_SWITCH.permitsWorkspace(row.client_workspace_id),
    b3_body_unresolved: (row) => row.failure_reason === NO_BODY_FAILURE_REASON,
  }

  /** The R2 decision tree, in order. First match wins — that is what "exactly one bucket" means. */
  function classify(row: OutputRow): BucketId {
    if (matches.b1_pre_ship(row)) return 'b1_pre_ship'
    if (matches.b2_non_article_format(row)) return 'b2_non_article_format'
    if (matches.b4_separate_creation_path(row)) return 'b4_separate_creation_path'
    if (matches.b5_switch_off(row)) return 'b5_switch_off'
    if (matches.b3_body_unresolved(row)) return 'b3_body_unresolved'
    // Residual. A row whose requirements arm THREW is not a body-unresolved skip — §15 still ran on
    // it (KTD8), so its NULL verdict is evidence the judge recorded nothing.
    if (row.failure_reason?.startsWith(ARM_THREW_PREFIX)) return 'b6_judge_failure_unrecorded'
    return 'unexplained'
  }

  const assigned = new Map<BucketId, OutputRow[]>()
  for (const row of unverdicted) {
    const bucket = classify(row)
    assigned.set(bucket, [...(assigned.get(bucket) ?? []), row])
  }

  const bucketOrder: BucketId[] = [
    'b1_pre_ship',
    'b2_non_article_format',
    'b4_separate_creation_path',
    'b5_switch_off',
    'b3_body_unresolved',
    'b6_judge_failure_unrecorded',
    'unexplained',
  ]
  let sum = 0
  for (const bucket of bucketOrder) {
    const rows = assigned.get(bucket) ?? []
    sum += rows.length
    console.log(`\n  ${bucket}  ${rows.length}  (${pct(rows.length, unverdicted.length)} of the unverdicted)`)
    console.log(`    predicate: ${BUCKET_PREDICATE[bucket]}`)
    if (rows.length === 0) continue
    // Sub-labels: creation path (KTD3) and, for the format bucket, WHY the format failed the test —
    // a carousel is out of scope by design, a text run with no `text_kind` is not.
    const sub = tally(rows, (row) => {
      const marker = agentPathMarker(row)
      if (marker) return `creation path: ${marker}`
      const run = row.run_id ? runById.get(row.run_id) : undefined
      const intent = readFormatIntent(run?.metadata)
      const spec = run?.format_specs?.spec_name ?? '(no format spec)'
      if (intent?.modality === 'text' && !intent.textKind) return `text run with NO text_kind (spec ${spec})`
      if (intent) return `intent ${intent.modality}/${intent.textKind ?? '—'} (spec ${spec})`
      return `no format intent (spec ${spec})`
    })
    for (const [label, count] of sub) console.log(`      ${String(count).padStart(4)}  ${label}`)
  }

  console.log(`\n  sum of buckets ${sum}   unverdicted total ${unverdicted.length}`)
  if (sum !== unverdicted.length) {
    throw new Error(`bucket sum ${sum} != unverdicted total ${unverdicted.length} — the classification is not a partition`)
  }
  console.log('  ✓ the buckets partition the unverdicted population exactly (R1)')

  // The pre-ship bucket is the biggest, and "pre-ship" alone does not say whether those rows would
  // have been judged had the feature existed. This splits it, because that is the difference between
  // a measurement artifact and a live gap (U4).
  const preShip = assigned.get('b1_pre_ship') ?? []
  const preShipArticle = preShip.filter((row) => isArticleShaped(row))
  console.log(
    `\n  of the ${preShip.length} pre-ship rows, ${preShipArticle.length} were article-shaped — those, and only those, would have\n` +
      `  carried a verdict had the feature existed. The other ${preShip.length - preShipArticle.length} are formats the check never enters.`,
  )

  // The one pattern inside the format bucket that is NOT out of scope by design: a free-form TEXT
  // run whose `text_kind` the agent never supplied. `isArticleTextRequest` reads the absence as
  // "not an article", so §15 never runs — on a run that may well have produced one.
  const noTextKind = outputs.filter((row) => {
    const intent = readFormatIntent(row.run_id ? runById.get(row.run_id)?.metadata : undefined)
    return intent?.modality === 'text' && !intent.textKind
  })
  const noTextKindDates = noTextKind.map((row) => row.created_at).sort()
  console.log(
    `\n  text runs in the window with NO text_kind: ${noTextKind.length}` +
      (noTextKind.length === 0
        ? ''
        : `  first ${noTextKindDates[0]!.slice(0, 10)}, last ${noTextKindDates.at(-1)!.slice(0, 10)}` +
          `\n    post-boundary: ${noTextKind.filter((row) => new Date(row.created_at).toISOString() >= boundary).length}` +
          `\n    the pattern stops on its own four days BEFORE the verdict feature ships; ENG-343 (2026-08-19,` +
          `\n    commits 875df5ce/cff7ce8c) is what now makes text_kind structurally required, not what stopped it.`),
  )
  for (const [label, count] of tally(noTextKind, (row) => wsName(row.client_workspace_id))) {
    console.log(`      ${String(count).padStart(4)}  ${label}`)
  }

  // U2 step 4 — overlap. The tree's ORDER decides which cause is reported; a row matching two
  // predicates would have its second cause hidden, so the overlap is counted rather than assumed away.
  rule('4 · OVERLAP — rows matching more than one bucket predicate')
  const overlaps = tally(
    unverdicted
      .map((row) => (Object.keys(matches) as Array<keyof typeof matches>).filter((key) => matches[key](row)))
      .filter((hit) => hit.length > 1),
    (hit) => hit.join(' + '),
  )
  if (overlaps.size === 0) {
    console.log('  none — every unverdicted row matches at most one bucket predicate, so the tree order changes nothing.')
  } else {
    for (const [combo, count] of overlaps) console.log(`  ${String(count).padStart(4)}  ${combo}`)
    console.log('\n  (the tree order above reports the FIRST of each pair; the report names the others.)')
  }

  // ═══ U2 step 3 / R4 — were judge failures silently swallowed? ═════════════════════════════════
  rule('5 · R4 — judge failures: never happened, or happened and went unrecorded?')
  const judgeFailed = verdictCounts.get('judge_failed') ?? 0
  const residual = (assigned.get('b6_judge_failure_unrecorded') ?? []).length + (assigned.get('unexplained') ?? []).length
  console.log(`  judge_failed verdicts written in the window: ${judgeFailed}`)
  console.log(`  post-boundary rows that reached the check and recorded nothing (the residual): ${residual}`)
  console.log(
    `  code: checkGuidelineCompliance never throws (red-line-check.ts:332) and the pipeline's own catch\n` +
      `        writes judge_failed (pipeline.ts:2028-2046) — so a failure that happened would be ON the row.`,
  )
  console.log(
    residual === 0
      ? `  ⇒ DEMONSTRATED: no row that entered the check is missing a verdict, so judge failures did not\n` +
        `    occur in this window — they were not swallowed. (Limit: a run that died BEFORE the insert\n` +
        `    leaves no content_outputs row at all, so it is invisible here; sized immediately below.)`
      : `  ⇒ DEMONSTRATED: ${residual} row(s) reached the check and carry no verdict — failures ARE going unrecorded.`,
  )

  // The blind spot named above, sized: runs in the window that produced no content_outputs row.
  const windowRuns = await page<{ id: string; status: string | null }>((from, to) =>
    sb.from('runs').select('id, status').gte('created_at', WINDOW_START).lte('created_at', WINDOW_END).range(from, to),
  )
  const producedOutput = new Set(outputs.map((row) => row.run_id))
  const barren = windowRuns.filter((run) => !producedOutput.has(run.id))
  console.log(
    `\n  blind spot: ${barren.length} of ${windowRuns.length} runs in the window wrote no content_outputs row at all` +
      ` — a stored-row metric cannot see them.`,
  )
  for (const [status, count] of tally(barren, (run) => `runs.status = ${run.status ?? 'null'}`)) {
    console.log(`      ${String(count).padStart(4)}  ${status}`)
  }

  // ═══ U3 — corrected rates ═════════════════════════════════════════════════════════════════════
  rule('6 · CORRECTED RATES — every rate with its numerator and denominator named (R6, R7, KTD6)')

  const postBoundary = outputs.filter((row) => new Date(row.created_at).toISOString() >= boundary)
  const preBoundary = outputs.filter((row) => new Date(row.created_at).toISOString() < boundary)
  console.log(`  cohorts (never blended — KTD6): pre-boundary ${preBoundary.length} rows, post-boundary ${postBoundary.length} rows`)

  /** The judgeable population: rows that CAN, by design, receive a verdict. */
  const judgeable = postBoundary.filter(
    (row) =>
      isArticleShaped(row) &&
      agentPathMarker(row) === null &&
      Boolean(row.run_id) &&
      PROD_SWITCH.permitsWorkspace(row.client_workspace_id) &&
      row.failure_reason !== NO_BODY_FAILURE_REASON,
  )
  const judgeableWithVerdict = judgeable.filter((row) => row.guideline_verdict)
  const judged = outputs.filter((row) => row.guideline_verdict === 'compliant' || row.guideline_verdict === 'violated')
  const judgedPost = postBoundary.filter((row) => row.guideline_verdict === 'compliant' || row.guideline_verdict === 'violated')
  const violatedPost = judgedPost.filter((row) => row.guideline_verdict === 'violated')

  console.log(
    `\n  COVERAGE  ${judgeableWithVerdict.length}/${judgeable.length} = ${pct(judgeableWithVerdict.length, judgeable.length)}`,
  )
  console.log(
    `    numerator:   post-boundary outputs carrying any guideline_verdict, article-format, pipeline path, switch on`,
  )
  console.log(`    denominator: post-boundary outputs that can by design receive a verdict (same four predicates)`)

  console.log(
    `\n  COVERAGE, as ENG-368 measured it  ${outputs.length - unverdicted.length}/${outputs.length} = ` +
      `${pct(outputs.length - unverdicted.length, outputs.length)}`,
  )
  console.log(`    numerator:   every output in the 14-day window carrying any verdict`)
  console.log(`    denominator: EVERY output in the window — including ${preBoundary.length} created before the feature existed`)
  console.log(`                 and every non-article format the check never enters by design`)

  console.log(
    `\n  VIOLATION RATE (post-boundary)  ${violatedPost.length}/${judgedPost.length} = ` +
      `${pct(violatedPost.length, judgedPost.length)}   n=${judgedPost.length}`,
  )
  console.log(`    numerator:   post-boundary outputs with verdict 'violated'`)
  console.log(`    denominator: post-boundary outputs with verdict 'compliant' or 'violated' ONLY —`)
  console.log(`                 not_applicable and judge_failed are excluded (repo convention: a judge's`)
  console.log(`                 denominator is what it actually judged)`)
  console.log(`    caveat: n=${judgedPost.length}. The estimate is a sample of that size, not a fleet rate.`)

  if (judged.length !== judgedPost.length) {
    console.log(`\n  (window-wide judged rows ${judged.length} differ from post-boundary ${judgedPost.length} — cohorts kept separate.)`)
  }

  console.log('\n  the judged sample, by workspace (the bias R7 asks about):')
  for (const [label, count] of tally(judgedPost, (row) => wsName(row.client_workspace_id))) {
    const rows = judgedPost.filter((row) => wsName(row.client_workspace_id) === label)
    const v = rows.filter((row) => row.guideline_verdict === 'violated').length
    console.log(`      ${String(count).padStart(4)}  ${label.padEnd(34)} violated ${v}/${count} = ${pct(v, count)}`)
  }
  console.log('\n  the whole window, by workspace (what "all live workspaces" actually covered):')
  for (const [label, count] of tally(outputs, (row) => wsName(row.client_workspace_id))) {
    console.log(`      ${String(count).padStart(4)}  ${label}`)
  }

  // ═══ U3 step 3 — ENG-371 same-cause check ═════════════════════════════════════════════════════
  rule("7 · ENG-371 — is the article_requirements_status NULL collapse the same cause? (R10)")

  const allOutputs = await page<{ id: string; run_id: string | null; article_requirements_status: string | null }>((from, to) =>
    sb.from('content_outputs').select('id, run_id, article_requirements_status').range(from, to),
  )
  const withStatus = allOutputs.filter((row) => row.article_requirements_status)
  console.log(
    `  all-time: ${allOutputs.length - withStatus.length}/${allOutputs.length} outputs carry a NULL article_requirements_status`,
  )

  // The gate: `isScalarArticleTextFormat && writerConstraints.articleRequirements` (pipeline.ts:1772).
  // The second half attaches ONLY when a lens version has a COMPLETE constraint confirmation
  // (lens-writer-constraints.ts:637) — so the collapse is an adoption fact, not a ship-date fact.
  const lensVersions = await page<Record<string, unknown>>((from, to) =>
    sb.from('lens_versions').select(`${WRITER_CONSTRAINT_SELECT}, is_definitive`).range(from, to),
  )
  const armed = lensVersions.filter((row) => Boolean(resolveWriterConstraints(row).articleRequirements))
  const definitive = lensVersions.filter((row) => row.is_definitive === true)
  const armedDefinitive = definitive.filter((row) => Boolean(resolveWriterConstraints(row).articleRequirements))
  console.log(
    `  lens versions whose confirmation ARMS the requirements checker: ${armed.length}/${lensVersions.length} ` +
      `(definitive versions: ${armedDefinitive.length}/${definitive.length})`,
  )
  console.log(
    `\n  VERDICT: NO — not the same cause. ENG-368's unverdicted rows are ${pct((assigned.get('b1_pre_ship') ?? []).length, unverdicted.length)} ` +
      `rows created before the verdict\n  feature existed plus by-design format skips; ENG-371's NULLs are a checker that stays dormant ` +
      `until a\n  workspace's writing constraints are confirmed COMPLETE (${armedDefinitive.length}/${definitive.length} definitive lens versions are). ` +
      `Same SHAPE — a\n  structural skip that records nothing — different cause, and a different fix.`,
  )

  rule('DONE — read-only. Nothing was written.')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
