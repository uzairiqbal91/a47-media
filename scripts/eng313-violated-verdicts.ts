/**
 * ENG-313 — the hand-check pack behind the §15 publish-block go/no-go.
 *
 * ── What this is ──
 * A READ-ONLY print-out of every refusing verdict in the window, rendered as one card per piece:
 * the rule in the client's own words, what the judge says it saw, and the article text to check
 * that claim against. The agent drafts a plain-English summary per card; the OPERATOR confirms or
 * disputes each. It changes nothing and writes nothing.
 *
 * Plan: docs/plans/2026-08-21-1913-chore-eng313-guideline-block-decision-plan.md (U2; R4, R5, R13, R14)
 *
 * ── Why the cards are shaped the way production's panel is (KTD3) ──
 * The extraction below is `final.violations[].{redLine, reason}`, exactly as `buildAttentionLines`
 * (`src/components/workspace/ContentDetailPanel.tsx`) reads it. The operator is being asked whether
 * a refusal would have been RIGHT, so they have to see the refusal in the form the product will
 * actually show — not a second, friendlier rendering of the same record.
 *
 * ── The three row shapes that are NOT judge false positives, and are labelled so ──
 *
 *   EMPTY VIOLATIONS LIST → the ENG-317 word band, on a row written before 2026-08-22. Until that
 *     date `verdictFrom` resolved `violated` on a length breach ALONE, even when the judge came
 *     back clean, and the breach was never written into the record. A band miss now WARNS instead,
 *     so no NEW row can reach this shape. Counting one of these as a judge error would be counting
 *     a length policy as a judge error. On these legacy rows the measure genuinely is not stored,
 *     so the card re-derives it and says that it did.
 *
 *   `stale_after_violation` → the piece broke a rule and was EDITED afterwards (R13). The rule is
 *     still true; the reason quotes prose that may no longer exist. Screened separately and
 *     excluded from the false-positive denominator, because "was this verdict right?" is not
 *     answerable against text that has since changed.
 *
 *   `judge_failed` → the judge ran and could not decide (R14). It PUBLISHES, so it is not a
 *     refusal — but the 2% bar is read off it, and a parse artifact is a different fact from a
 *     model failure. `rawSample` (the first 400 characters the judge actually returned) is printed
 *     so the two are distinguishable without leaving the record.
 *
 * ── Usage ──
 *   npx tsx scripts/eng313-violated-verdicts.ts
 *   npx tsx scripts/eng313-violated-verdicts.ts --since=2026-08-20T00:00:00.000Z
 *   npx tsx scripts/eng313-violated-verdicts.ts --unpublished     # R15 backlog sweep, at go time
 *   npx tsx scripts/eng313-violated-verdicts.ts --body-chars=4000
 *
 * READ-ONLY: every statement is a `select`. Safe to run against production repeatedly.
 */

import { readFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

import {
  WRITER_CONSTRAINT_SELECT,
  resolveWriterConstraints,
} from '@/lib/clients/lens-writer-constraints'
import { resolveArticleBody } from '@/lib/content/article-body'
import { countArticleWords } from '@/lib/content/article-requirements'
import {
  GUIDELINE_GATE_SHIP_BOUNDARY_TS,
  describeArticleLengthViolation,
  type GuidelineCheckRecord,
} from '@/lib/content/guideline-verdict'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

/** Same pinned boundary the evidence pull uses — one constant, imported, never a second copy. */
const DEFAULT_SINCE = GUIDELINE_GATE_SHIP_BOUNDARY_TS

/**
 * How many `judge_failed` rows to print in full (R14).
 *
 * A sample, and it says so. The bar is a SHARE, which the evidence pull computes over every row;
 * this section exists only to answer "parser artifact or real failure?", and that question is
 * answered by reading a handful of raw responses, not all of them.
 */
const JUDGE_FAILED_SAMPLE = 12

/**
 * Past this many refusing rows, test-workspace cards become a stated sample.
 *
 * PRODUCTION ROWS ARE NEVER SAMPLED (R4). The false-positive estimate is about whether a paid
 * client's article would have been wrongly refused; sampling the only rows that answer that
 * question to save reading time would be sampling away the measurement.
 */
const FULL_SCREEN_CAP = 40

/** Test workspaces, pinned. Kept identical to `scripts/eng313-guideline-report-pull.ts`. */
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
 * The known live shape as of 2026-08-21, from the plan's Dependencies / Assumptions.
 *
 * Printed as a reconciliation rather than an assertion: the table moves, and a script that throws
 * because the fleet produced one more article is useless a day later. A DELTA is the expected
 * outcome; what matters is that it is stated instead of absorbed.
 */
const KNOWN_SHAPE = { refusing: 18, emptyViolations: 7, asOf: '2026-08-21' } as const

interface RunRow {
  id: string
  lens_version_id: string | null
}

interface OutputRow {
  id: string
  created_at: string
  run_id: string | null
  client_workspace_id: string | null
  status: string | null
  review_status: string | null
  guideline_verdict: string | null
  guideline_verdict_body_hash: string | null
  guideline_check: GuidelineCheckRecord | null
  content: unknown
}

function rule(title: string) {
  console.log(`\n${'═'.repeat(100)}\n${title}\n${'═'.repeat(100)}`)
}

function arg(name: string): string | undefined {
  const hit = process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))
  if (!hit) return undefined
  return hit.includes('=') ? hit.split('=').slice(1).join('=') : ''
}

async function main() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !serviceKey) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be in .env.local')
  }
  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })

  /** PostgREST caps a page at 1000 rows; every read below pages through it. See the U1 script. */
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

  const since = arg('since') || DEFAULT_SINCE
  const bodyChars = Math.max(200, parseInt(arg('body-chars') || '2500', 10) || 2500)
  const unpublishedOnly = arg('unpublished') !== undefined

  const SELECT =
    'id, created_at, run_id, client_workspace_id, status, review_status, guideline_verdict, ' +
    'guideline_verdict_body_hash, guideline_check, content'

  console.log('ENG-313 — §15 refusing-verdict hand-check pack (READ-ONLY)')
  console.log(`database: ${supabaseUrl}`)
  console.log(`pulled at: ${new Date().toISOString()}`)
  console.log(`window: content_outputs.created_at >= ${since}, is_current = true`)
  console.log(
    '  (`is_current = true` is what the publish gate reads and what the report route counts — a\n' +
      '   superseded version carrying a stale refusal cannot refuse anything.)',
  )

  const refusingRows = await page<OutputRow>((from, to) =>
    sb
      .from('content_outputs')
      .select(SELECT)
      .eq('is_current', true)
      .gte('created_at', since)
      .in('guideline_verdict', ['violated', 'stale_after_violation'])
      .order('created_at', { ascending: true })
      .range(from, to),
  )

  const judgeFailedRows = await page<OutputRow>((from, to) =>
    sb
      .from('content_outputs')
      .select(SELECT)
      .eq('is_current', true)
      .gte('created_at', since)
      .eq('guideline_verdict', 'judge_failed')
      .order('created_at', { ascending: true })
      .range(from, to),
  )

  const workspaces = await sb.from('client_workspaces').select('id, name, archived_at')
  if (workspaces.error) throw new Error(workspaces.error.message)
  const wsById = new Map((workspaces.data ?? []).map((ws) => [ws.id as string, ws]))
  function wsName(id: string | null): string {
    if (!id) return '(self-serve — no client workspace)'
    const ws = wsById.get(id)
    return ws ? `${ws.name as string}${ws.archived_at ? ' [archived]' : ''}` : `(unknown ${id.slice(0, 8)})`
  }
  function isTest(id: string | null): boolean {
    return id !== null && TEST_WORKSPACE_IDS.has(id)
  }
  /**
   * Has this piece already gone out? (R15)
   *
   * `content_output_posts` is the truth for SOCIAL publication; `status`/`review_status` are the
   * workbench's own state. Both are printed on every card rather than collapsed into one boolean,
   * because "unpublished" is the predicate the backlog sweep turns on and a wrong reading of it
   * either spams an owner about a piece already out or misses one about to be refused.
   */
  const postedIds = new Set<string>()
  if (refusingRows.length > 0) {
    const ids = refusingRows.map((r) => r.id)
    for (let i = 0; i < ids.length; i += 200) {
      const { data, error } = await sb
        .from('content_output_posts')
        .select('content_output_id')
        .in('content_output_id', ids.slice(i, i + 200))
      if (error) throw new Error(error.message)
      for (const row of (data ?? []) as Array<{ content_output_id: string }>) {
        postedIds.add(row.content_output_id)
      }
    }
  }

  /**
   * The word band each refusing row was actually judged against, and the count re-derived now.
   *
   * ─── WHY THIS IS RECOMPUTED RATHER THAN READ ───
   *
   * ⚠ ONLY for rows written before 2026-08-22. Since ENG-385 `lengthViolations` IS persisted, and
   * the card above reads it — a recomputation would be a second, drifting answer beside the stored
   * one. On the legacy rows the measure genuinely is not there, so the row cannot say why it was
   * blocked. A script can do what the panel rightly will not: re-run the SAME deterministic counter
   * (`countArticleWords`) over the SAME stored body, and resolve the SAME band from the run's own
   * `lens_version_id` — not "the workspace's current lens", which would answer about a different
   * version's numbers.
   *
   * The recomputation is labelled as one on every card. It is evidence about why the block fired,
   * never a claim about what was stored.
   */
  const bandByOutputId = new Map<string, { min: number | null; max: number | null }>()
  {
    const runIds = [
      ...new Set(refusingRows.map((r) => r.run_id).filter((id): id is string => Boolean(id))),
    ]
    const runs: RunRow[] = []
    for (let i = 0; i < runIds.length; i += 200) {
      const { data, error } = await sb
        .from('runs')
        .select('id, lens_version_id')
        .in('id', runIds.slice(i, i + 200))
      if (error) throw new Error(error.message)
      runs.push(...((data ?? []) as RunRow[]))
    }
    const runById = new Map(runs.map((r) => [r.id, r]))
    const versionIds = [
      ...new Set(runs.map((r) => r.lens_version_id).filter((id): id is string => Boolean(id))),
    ]
    const versions: Array<Record<string, unknown>> = []
    for (let i = 0; i < versionIds.length; i += 200) {
      const { data, error } = await sb
        .from('lens_versions')
        .select(WRITER_CONSTRAINT_SELECT)
        .in('id', versionIds.slice(i, i + 200))
      if (error) throw new Error(error.message)
      // Same `unknown` hop the paginator's comment explains: `WRITER_CONSTRAINT_SELECT` is built at
      // runtime, so supabase-js types the result `GenericStringError[]` and refuses the direct cast.
      versions.push(...((data ?? []) as unknown as Array<Record<string, unknown>>))
    }
    const versionById = new Map(versions.map((v) => [v.id as string, v]))
    for (const row of refusingRows) {
      const versionId = row.run_id ? (runById.get(row.run_id)?.lens_version_id ?? null) : null
      const version = versionId ? versionById.get(versionId) : undefined
      if (!version) continue
      const band = resolveWriterConstraints(version).articleLength
      if (band) bandByOutputId.set(row.id, band)
    }
  }

  // ═══ Reconciliation against the known live shape ══════════════════════════════════════════════
  rule('0 · LIVE SHAPE — reconciled against what the plan recorded, never asserted')
  const emptyViolations = refusingRows.filter(
    (r) => (r.guideline_check?.final.violations ?? []).length === 0,
  )
  console.log(`  refusing verdicts in the window        ${refusingRows.length}   (plan recorded ${KNOWN_SHAPE.refusing} as of ${KNOWN_SHAPE.asOf})`)
  console.log(`  of those, with an EMPTY violations list ${emptyViolations.length}   (plan recorded ${KNOWN_SHAPE.emptyViolations})`)
  const deltaRefusing = refusingRows.length - KNOWN_SHAPE.refusing
  const deltaEmpty = emptyViolations.length - KNOWN_SHAPE.emptyViolations
  console.log(
    deltaRefusing === 0 && deltaEmpty === 0
      ? '  ✓ the split matches the recorded shape exactly'
      : `  Δ refusing ${deltaRefusing >= 0 ? '+' : ''}${deltaRefusing}, Δ empty ${deltaEmpty >= 0 ? '+' : ''}${deltaEmpty}` +
          ' — the table moved since the plan was written; the memo states the delta rather than the old number.',
  )
  console.log(`  judge_failed rows in the window        ${judgeFailedRows.length}`)

  const production = refusingRows.filter((r) => !isTest(r.client_workspace_id))
  const test = refusingRows.filter((r) => isTest(r.client_workspace_id))
  console.log(`\n  production-workspace refusing rows     ${production.length}   ← every one of these is screened (R4)`)
  console.log(`  test-workspace refusing rows           ${test.length}`)
  const sampleTest = refusingRows.length > FULL_SCREEN_CAP
  if (sampleTest) {
    console.log(
      `  ⚠ over the ${FULL_SCREEN_CAP}-row cap: test-workspace cards below are a STATED SAMPLE of ` +
        `${Math.min(test.length, FULL_SCREEN_CAP)} of ${test.length}.\n` +
        '    Production rows are never sampled.',
    )
  }

  /** One card, in the form production's attention panel renders it (KTD3). */
  function card(row: OutputRow, index: number, total: number) {
    const violations = row.guideline_check?.final.violations ?? []
    const repair = row.guideline_check?.repair
    const preRepair = row.guideline_check?.preRepair
    const body = resolveArticleBody(row.content)?.body ?? null
    const posted = postedIds.has(row.id)

    console.log(`\n${'─'.repeat(100)}`)
    console.log(`CARD ${index + 1}/${total}   output ${row.id}`)
    console.log(`  workspace   ${wsName(row.client_workspace_id)}${isTest(row.client_workspace_id) ? '   [TEST]' : '   [PRODUCTION]'}`)
    console.log(`  created     ${row.created_at}`)
    console.log(`  verdict     ${row.guideline_verdict}`)
    console.log(`  judged at   ${row.guideline_check?.judgedAt ?? '(no record)'}   model ${row.guideline_check?.final.model ?? '—'}`)
    console.log(`  rules in scope ${row.guideline_check?.final.redLineCount ?? '—'}   categories ${(row.guideline_check?.final.categoriesChecked ?? []).join(', ') || '—'}`)
    console.log(`  state       status=${row.status ?? '—'}  review_status=${row.review_status ?? '—'}  posted=${posted ? 'YES' : 'no'}`)
    console.log(`  body hash   ${row.guideline_verdict_body_hash ?? '(none — the verdict is not bound to a body)'}`)

    if (row.guideline_verdict === 'stale_after_violation') {
      console.log(
        '\n  ⚠ EDITED SINCE THE VIOLATION (R13). The rule below is still true, but the reason quotes\n' +
          '    prose that may no longer exist, and the body printed below is the EDITED text. This row is\n' +
          '    screened separately and is EXCLUDED from the false-positive denominator — "was the judge\n' +
          '    right?" is not answerable against text that has since changed.',
      )
    }

    const storedLength = row.guideline_check?.lengthViolations ?? []
    if (violations.length === 0 && storedLength.length > 0) {
      // ENG-385 — the measure is ON the row (written since 2026-08-22, or backfilled onto the nine
      // decoupled rows). Read, never re-derived: these are the numbers the block was decided on.
      console.log('\n  WORD-BAND BLOCK, measure read from the stored record (ENG-385). NOT a judge call —')
      console.log('    excluded from the judge false-positive denominator.')
      for (const [i, lv] of storedLength.entries()) {
        const line = describeArticleLengthViolation(lv)
        console.log(`\n    ${i + 1}. RULE   ${line.redLine}`)
        console.log(`       COUNT  ${line.reason}`)
      }
    } else if (violations.length === 0) {
      console.log(
        '\n  BLOCKED WITH NOTHING NAMED → the ENG-317 word band, on a row from before 2026-08-22,\n' +
          '    when a band breach still REFUSED and the measure was not yet persisted.\n' +
          '    NOT a judge call — excluded from the judge false-positive denominator. And under the\n' +
          '    current warn policy this row would not be refused at all. The stored row cannot say\n' +
          '    which bound it missed, so the numbers below are RE-DERIVED, not read:',
      )
      const band = bandByOutputId.get(row.id)
      const words = body === null ? null : countArticleWords(body)
      if (band === undefined) {
        console.log(
          '      band: NOT RESOLVABLE — the run carries no lens version, or the version carries no\n' +
            '            confirmed band. Which means this block cannot be explained from stored data at all.',
        )
      } else if (words === null) {
        console.log(`      band: ${band.min ?? '—'}–${band.max ?? '—'} words, but this row has no resolvable body to count.`)
      } else {
        const missed =
          band.max !== null && words > band.max
            ? `OVER by ${words - band.max} words (cap ${band.max})`
            : band.min !== null && words < band.min
              ? `UNDER by ${band.min - words} words (floor ${band.min})`
              : 'INSIDE the band — the stored body no longer breaches it (it was judged before an edit, or the band moved)'
        console.log(`      band (this run's lens version)  ${band.min ?? '—'}–${band.max ?? '—'} words`)
        console.log(`      recounted now, same counter     ${words} words  →  ${missed}`)
        console.log(
          '      ⚠ recomputed from the body ON THE ROW TODAY with `countArticleWords`. If the piece was\n' +
            '        edited after judging, this is not the count the block was made on.',
        )
      }
    } else {
      console.log('\n  WHAT THE PANEL WILL SHOW THE OPERATOR:')
      for (const [i, v] of violations.entries()) {
        console.log(`\n    ${i + 1}. RULE   ${v.redLine}`)
        console.log(`       SAW    ${v.reason}`)
        console.log(`       LIST   ${v.category ?? '(category unconfirmed — the rule text is what the block turns on)'}`)
      }
    }

    if (preRepair) {
      console.log(
        `\n  BEFORE THE REPAIR: ${preRepair.outcome} with ${preRepair.violations.length} violation(s).` +
          '  (Judge verdicts are not deterministic at temperature 0, so a flip between the two arms can\n' +
          '   be noise rather than a fix.)',
      )
    }
    if (repair) {
      console.log(`  REPAIR: attempted=${repair.attempted} accepted=${repair.accepted} outcome=${repair.outcome} mismatches=${repair.mismatches.length}`)
      if (repair.outcome === 'truncated') {
        console.log('    ⚠ TRUNCATED — the repair CALL ran out of tokens. An infrastructure fact, not a compliance one.')
      }
    }

    if (body === null) {
      console.log('\n  ARTICLE TEXT: (no resolvable article body on this row)')
    } else {
      console.log(`\n  ARTICLE TEXT (${body.length} chars; first ${Math.min(bodyChars, body.length)} shown — check the claim above against it):`)
      console.log(
        body
          .slice(0, bodyChars)
          .split('\n')
          .map((l) => `    │ ${l}`)
          .join('\n'),
      )
      if (body.length > bodyChars) console.log(`    │ … (${body.length - bodyChars} more chars; re-run with --body-chars=${body.length})`)
    }
    console.log('\n  OPERATOR: does this refusal look RIGHT?   [ right / wrong / cannot tell ]')
  }

  // ═══ 1 · Production refusing verdicts — every one ═════════════════════════════════════════════
  rule(`1 · PRODUCTION refusing verdicts — all ${production.length} screened (R4). These decide the estimate.`)
  const productionLive = production.filter((r) => r.guideline_verdict === 'violated')
  const productionStale = production.filter((r) => r.guideline_verdict === 'stale_after_violation')
  console.log(`  ${productionLive.length} live \`violated\` + ${productionStale.length} \`stale_after_violation\` (screened, not counted — R13)`)
  if (unpublishedOnly) {
    console.log('  --unpublished: only pieces that have NOT gone out are shown (R15 backlog sweep).')
  }
  const productionCards = unpublishedOnly ? production.filter((r) => !postedIds.has(r.id)) : production
  productionCards.forEach((row, i) => card(row, i, productionCards.length))
  if (productionCards.length === 0) console.log('\n  (none)')

  // ═══ 2 · Test-workspace refusing verdicts ═════════════════════════════════════════════════════
  const testCards = (unpublishedOnly ? test.filter((r) => !postedIds.has(r.id)) : test).slice(
    0,
    sampleTest ? FULL_SCREEN_CAP : test.length,
  )
  rule(
    `2 · TEST-workspace refusing verdicts — ${testCards.length} of ${test.length} shown` +
      (sampleTest ? ' (STATED SAMPLE)' : ' (all)') +
      '. Context only; they do not enter a production bar.',
  )
  testCards.forEach((row, i) => card(row, i, testCards.length))
  if (testCards.length === 0) console.log('\n  (none)')

  // ═══ 3 · judge_failed — parser artifact or real failure? (R14) ════════════════════════════════
  rule(`3 · judge_failed — ${judgeFailedRows.length} in the window; up to ${JUDGE_FAILED_SAMPLE} raw responses printed (R14)`)
  console.log(
    '  `judge_failed` PUBLISHES — it is not a refusal. It is here because the 2% bar is read off it,\n' +
      '  and a response the parser could not read is a different fact from a model that could not\n' +
      '  answer. `rawSample` is the first 400 characters the judge actually returned, present only on\n' +
      '  the parse path — a THROW has no response, so an absent sample means the call itself failed.',
  )
  for (const [i, row] of judgeFailedRows.slice(0, JUDGE_FAILED_SAMPLE).entries()) {
    const final = row.guideline_check?.final
    console.log(`\n  ${i + 1}. output ${row.id}   ${wsName(row.client_workspace_id)}${isTest(row.client_workspace_id) ? ' [TEST]' : ' [PRODUCTION]'}   ${row.created_at}`)
    console.log(`     failureReason: ${final?.failureReason ?? '(none recorded)'}`)
    console.log(`     model ${final?.model ?? '—'}   latency ${final?.latencyMs ?? '—'}ms`)
    if (final?.rawSample === undefined) {
      console.log('     rawSample: ABSENT → the call threw; there was no response to parse. A real failure.')
    } else {
      console.log('     rawSample (what the judge returned, first 400 chars):')
      console.log(
        final.rawSample
          .split('\n')
          .map((l) => `       │ ${l}`)
          .join('\n'),
      )
      console.log('     → read it: valid-looking JSON the parser missed is a PARSER ARTIFACT, not a judge failure.')
    }
  }
  if (judgeFailedRows.length === 0) console.log('\n  (none — the judge decided every piece it was asked about)')

  // ═══ 4 · The tally the memo needs ═════════════════════════════════════════════════════════════
  rule('4 · THE DENOMINATOR — what the false-positive estimate is computed over (R5, R13)')
  const productionJudgeArm = productionLive.filter(
    (r) => (r.guideline_check?.final.violations ?? []).length > 0,
  )
  const productionLengthArm = productionLive.filter(
    (r) => (r.guideline_check?.final.violations ?? []).length === 0,
  )
  console.log(`  production \`violated\` rows                       ${productionLive.length}`)
  console.log(`    − length-band blocks (no rule named)           ${productionLengthArm.length}   not a judge call`)
  console.log(`  = JUDGE CALLS TO CHECK (the denominator)         ${productionJudgeArm.length}`)
  console.log(`  excluded and screened separately:`)
  console.log(`    stale_after_violation (production)             ${productionStale.length}   (R13)`)
  console.log(`    every test-workspace refusing row              ${test.length}`)
  console.log(
    `\n  The estimate the memo states is: (production judge calls the operator marked WRONG) / ` +
      `${productionJudgeArm.length}, with n=${productionJudgeArm.length} printed beside it.\n` +
      `  It INFORMS the call; it does not gate it — there is no numeric false-positive bar, by design.`,
  )
  if (productionJudgeArm.length === 0) {
    console.log(
      '\n  ⚠ THE DENOMINATOR IS ZERO. No production judge call exists to check, so no false-positive\n' +
        '    estimate can be computed at all. That is a fact about the sample, not a clean result, and\n' +
        '    the memo must say so rather than reporting 0%.',
    )
  }

  // ═══ 5 · Backlog inventory (feeds R15 at go time) ═════════════════════════════════════════════
  rule('5 · BACKLOG — refusing pieces that have NOT gone out (R15 inventory)')
  const backlog = refusingRows.filter((r) => !postedIds.has(r.id))
  const byWorkspace = new Map<string, OutputRow[]>()
  for (const row of backlog) {
    const key = wsName(row.client_workspace_id)
    byWorkspace.set(key, [...(byWorkspace.get(key) ?? []), row])
  }
  console.log(
    `  ${backlog.length} of ${refusingRows.length} refusing pieces carry no post record — on deploy day these are the\n` +
      '  pieces that would meet a refusal for the first time. Owners get notice, or the piece gets\n' +
      '  pre-cleared, BEFORE the merge deploys (decided with the operator piece by piece).',
  )
  for (const [name, rows] of [...byWorkspace.entries()].sort((a, b) => b[1].length - a[1].length)) {
    console.log(`\n    ${rows.length}×  ${name}`)
    for (const row of rows) {
      console.log(`        ${row.id}  ${row.created_at.slice(0, 10)}  ${row.guideline_verdict}  status=${row.status ?? '—'} review=${row.review_status ?? '—'}`)
    }
  }
  if (backlog.length === 0) console.log('\n    (none — every refusing piece has already been posted)')

  rule('DONE — read-only. Nothing was written.')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
