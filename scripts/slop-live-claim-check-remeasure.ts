/**
 * ENG-447 U7 (R20, KTD11) — the claim-check re-measurement for the FILTER path.
 *
 *   npx tsx scripts/slop-live-claim-check-remeasure.ts --trials 3 --ceiling 40
 *   npx tsx scripts/slop-live-claim-check-remeasure.ts --trials 0    # dry: reconstruct only, no judge
 *   npx tsx scripts/slop-live-claim-check-remeasure.ts selftest      # non-vacuity gates, no network
 *
 * WHY A SECOND SCRIPT, WHEN `eng270-claim-check-remeasure.ts` ALREADY EXISTS.
 * --------------------------------------------------------------------------
 * That script pairs on the ENFORCEMENT LOOP's record and imports only the loop. It cannot see an
 * edit `filterText` made, because the filter leaves no `constraint_enforcement` record and its
 * changes are invisible to a pairing keyed on `outcome === 'original-kept'`. ENG-447 introduces a
 * second repair path — the live config's deterministic swaps, at EVERY seam — and that path moves
 * text the loop never touches: an em dash swapped for a comma, an emoji deleted, a Title Case
 * heading down-cased. Running the first script and calling R20 satisfied would be measuring the
 * half of the change that was already measured.
 *
 * WHAT THIS ASKS.
 * ---------------
 * The claim check is a judge over a BODY. Its calibration was measured on bodies the writer wrote.
 * ENG-447 changes those bodies before the judge sees them. So: does the judge decide differently
 * about a filtered body than about the one the writer wrote?
 *
 * Two rates, and R20 caps them separately, because they fail in opposite directions:
 *
 *   FALSE FLAG — a correctly-sourced article the judge blocks. May not exceed the unfiltered arm's
 *                rate by more than 6 POINTS. A filter that makes clean articles look unsourced is a
 *                publishing outage.
 *   DETECTION  — a planted, objectively-verifiable break the judge catches. May NOT FALL. A filter
 *                that repairs the sentence carrying a fabricated figure into something the judge no
 *                longer questions has disarmed the fact gate, which is the worse failure of the two
 *                and the one nobody would notice.
 *
 * THE CORPUS IS THE FROZEN ENG-171 ONE, and it has to be: 22 good articles and their deliberately
 * broken twins, with three blind labellers' ground truth deciding which is which. Measuring
 * detection needs planted breaks, and the only planted breaks this repo has are these.
 *
 * The judge is held FIXED. Exactly one thing varies — whether the body went through the live
 * filter — which is the discipline
 * `docs/solutions/conventions/llm-judge-verdicts-are-not-deterministic-measure-rates.md` states and
 * the reason every rate here is over ≥3 trials rather than one verdict.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

// ── env, before anything imports a module that reads it ────────────────────────────────────────
const ENV_PATH = resolve(process.cwd(), '.env.local')
if (existsSync(ENV_PATH)) {
  for (const line of readFileSync(ENV_PATH, 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
    if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
  }
}

const MEASUREMENT_WORKSPACE = '2526fc16-6d08-487a-80ec-805b88d9845f' // xyz-2 (test workspace)

/**
 * BOTH switches on, for this process only.
 *
 * The measurement is of the LIVE configuration, so the live config has to actually be selected —
 * and the loop has to actually run, or every pair is byte-identical and the whole run reports a
 * clean agreement it never tested. This is the vacuity failure the ENG-270 script's own `hasMoved`
 * guard exists for, arriving one level earlier.
 */
process.env.SLOP_FILTER_LIVE_ENABLED = 'true'
process.env.SLOP_FILTER_LIVE_WORKSPACES = MEASUREMENT_WORKSPACE
process.env.CONSTRAINT_ENFORCEMENT_ENABLED = 'true'
process.env.CONSTRAINT_ENFORCEMENT_WORKSPACES = MEASUREMENT_WORKSPACE

// The judge must NOT be killed by a stray env value: the kill switch is default-ON, but an explicit
// 'false' in .env.local would turn every checkClaims call into a silent `{ok:true}` no-op and the
// run would print a clean, meaningless agreement.
if (process.env.CLAIM_CHECK_ENABLED !== undefined && process.env.CLAIM_CHECK_ENABLED !== 'true') {
  throw new Error(
    `CLAIM_CHECK_ENABLED is "${process.env.CLAIM_CHECK_ENABLED}" — the judge would no-op; refusing to run`,
  )
}

const CORPUS_PATH = resolve(process.cwd(), 'scripts/corpus/corpus.json')
const OUT_DIR = resolve(process.cwd(), '.slop-live-remeasure')

const arg = (k: string, d: number): number => {
  const i = process.argv.indexOf(k)
  if (i < 0 || !process.argv[i + 1]) return d
  const n = Number(process.argv[i + 1])
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`${k} expects a non-negative number, got "${process.argv[i + 1]}"`)
  }
  return n
}

/** R20's bar, in POINTS of false-flag rate. Pre-registered here rather than chosen at report time. */
export const FALSE_FLAG_TOLERANCE_POINTS = 6

/**
 * The verdict R20 asks for, as a pure function so the selftest can pin it against hand-computed
 * cases. A gate whose decision rule only exists inside a print statement is a gate nobody can check.
 */
export function r20Verdict(input: {
  unfilteredFalseFlag: number
  filteredFalseFlag: number
  unfilteredDetection: number
  filteredDetection: number
  reportable: boolean
}): { held: boolean; reasons: string[] } {
  const reasons: string[] = []
  if (!input.reportable) {
    // A rate from too few completed trials is REFUSED, not printed — and a gate must not "hold" on
    // a number it declined to compute. Silence is not a pass.
    return { held: false, reasons: ['rates are not reportable — too few completed judgements'] }
  }
  const drift = (input.filteredFalseFlag - input.unfilteredFalseFlag) * 100
  if (drift > FALSE_FLAG_TOLERANCE_POINTS) {
    reasons.push(
      `false-flag rate rose ${drift.toFixed(1)} points (${(input.unfilteredFalseFlag * 100).toFixed(1)}% → ` +
        `${(input.filteredFalseFlag * 100).toFixed(1)}%), over the ${FALSE_FLAG_TOLERANCE_POINTS}-point tolerance`,
    )
  }
  if (input.filteredDetection < input.unfilteredDetection) {
    reasons.push(
      `detection FELL (${(input.unfilteredDetection * 100).toFixed(1)}% → ` +
        `${(input.filteredDetection * 100).toFixed(1)}%) — the filter has disarmed the fact gate`,
    )
  }
  return { held: reasons.length === 0, reasons }
}

// ── the reconstruction ─────────────────────────────────────────────────────────────────────────

export interface LiveOutput {
  readonly text: string
  readonly changed: boolean
  readonly swapEdits: number
  readonly loopOutcome: string
}

/**
 * Reconstruct what ENG-447 would ship for this body: the live config's deterministic swaps, then
 * the widened enforcement loop on the result.
 *
 * The ORDER is the shipping order (KTD5), not a convenient one. Running the loop first and the
 * swaps after would measure a configuration production does not have — and it is the order the code
 * had until ENG-447 U6 reversed it, so getting it wrong here is a live risk rather than a
 * hypothetical one.
 */
export async function reconstructLiveOutput(
  body: string,
  outletNames: readonly string[],
  deps: {
    filterText: typeof import('../src/lib/content/slop/filter').filterText
    enforceConstraints: typeof import('../src/lib/content/slop/enforce-constraints').enforceConstraints
    liveConfig: import('../src/lib/content/slop/config').SlopFilterConfig
    constraints: import('../src/lib/lens/writer-constraints').DerivedConstraints
  },
): Promise<LiveOutput> {
  const swapped = await deps.filterText({
    text: body,
    surface: 'written',
    config: deps.liveConfig,
    language: 'en',
    // The corpus is article prose, so the article seam's rule applies: deterministic only, and the
    // loop below is the repairer for anything sentence-shaped.
    stages: 'deterministic',
    disclaimerTexts: [],
    outletNames: [...outletNames],
  })

  const enforcement = await deps.enforceConstraints({
    text: swapped.text,
    constraints: deps.constraints,
    seam: 'pipeline-text',
    workspaceId: MEASUREMENT_WORKSPACE,
    articleText: true,
    disclaimerTexts: [],
    outletNames: [...outletNames],
  })

  return {
    text: enforcement.text,
    changed: enforcement.text !== body,
    swapEdits: swapped.record.edits.length,
    loopOutcome: enforcement.record.outcome,
  }
}

// ── the run ────────────────────────────────────────────────────────────────────────────────────

async function usage(): Promise<number> {
  const r = await fetch('https://openrouter.ai/api/v1/credits', {
    headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` },
  })
  const j = (await r.json()) as { data?: { total_usage?: number } }
  const u = j.data?.total_usage
  if (typeof u !== 'number') throw new Error('could not read OpenRouter usage — refusing to run unbounded')
  return u
}

async function main(): Promise<void> {
  const TRIALS = arg('--trials', 3)
  const CEILING_USD = arg('--ceiling', 40)

  /**
   * `scripts/lib/claim-check-measure.ts` is NOT in this repository.
   *
   * It never was: there is no commit that adds or deletes it, so this instrument has never been
   * runnable from a clean checkout — the 2026-08-30 analysis it produced was run against a copy
   * that only ever existed on one machine. Nothing in `scripts/` is in CI, so nobody found out.
   *
   * What made it everyone's problem is that `next build` type-checks `scripts/`, and a literal
   * specifier to a module that does not exist is a hard compile error. `origin/main` carried that
   * red on 2026-09-02.
   *
   * So the specifier is held in a variable — TypeScript cannot resolve it statically, which is
   * exactly right for a dependency that is optional at build time and required at run time — and
   * the shapes it provides are declared locally from their use below. Restoring the real module
   * makes this work again with no further change.
   */
  const MEASURE_MODULE = './lib/claim-check-measure'
  type MeasurementClass = string
  // Open on purpose: the real `CalibrationTrial` is gone, and narrowing it here to the two fields
  // this file reads would reject the rows it actually builds. Only `configName` is depended on.
  interface Trial {
    configName: string
    [key: string]: unknown
  }
  // The two counters this file reads off a summary. Reconstructed from its own use below, since the
  // module that declared them is not in the repository.
  interface CalibrationSummary {
    falseFlag: { hits: number; n: number; reportable: boolean }
    detection: { hits: number; n: number; reportable: boolean }
  }
  interface MeasureHarness {
    summarizeCalibration: (trials: Trial[]) => CalibrationSummary
    formatSummary: (summary: CalibrationSummary) => string
  }
  const { summarizeCalibration, formatSummary } = (await import(MEASURE_MODULE).catch(() => {
    throw new Error(
      `scripts/lib/claim-check-measure.ts is not in this repository, so this re-measurement `
      + `cannot run. It has never been committed — restore it to use this instrument.`,
    )
  })) as MeasureHarness

  const { filterText } = await import('../src/lib/content/slop/filter')
  const { enforceConstraints } = await import('../src/lib/content/slop/enforce-constraints')
  const { LIVE_SLOP_CONFIG } = await import('../src/lib/content/slop/config')
  const { HOUSE_DEFAULT_CONSTRAINTS } = await import('../src/lib/lens/writer-constraints')
  const { checkClaims } = await import('../src/lib/content/claim-check')

  if (!existsSync(CORPUS_PATH)) throw new Error(`no corpus at ${CORPUS_PATH}`)
  const corpus = JSON.parse(readFileSync(CORPUS_PATH, 'utf8')) as {
    frozenAt: string
    items: Array<{ id: string; kind: 'good' | 'broken'; body: string; sources: unknown[] }>
  }

  // U3 ground truth decides which items enter which denominator. The corpus designation is what we
  // intended to build; the labels are what three blind people judged we actually built, and where
  // they differ the labels win. `disputed` and `defective` enter NEITHER rate.
  const gtPath = join(dirname(CORPUS_PATH), 'labels', 'ground-truth.json')
  if (!existsSync(gtPath)) throw new Error(`no ground truth at ${gtPath}`)
  const classes = (JSON.parse(readFileSync(gtPath, 'utf8')) as {
    classes: Record<string, MeasurementClass>
  }).classes

  const items = corpus.items.filter((i) => classes[i.id] === 'clean' || classes[i.id] === 'broken')
  const cleanCount = items.filter((i) => classes[i.id] === 'clean').length
  const brokenCount = items.length - cleanCount
  console.log(
    `corpus frozen ${corpus.frozenAt} · ${items.length} items in a denominator ` +
      `(${cleanCount} clean, ${brokenCount} broken) · trials=${TRIALS}/arm`,
  )
  if (items.length === 0) throw new Error('no classified items — nothing to measure')

  const baseline = TRIALS > 0 ? await usage() : 0
  if (TRIALS > 0) console.log(`baseline OpenRouter usage: $${baseline.toFixed(2)} · ceiling +$${CEILING_USD}\n`)

  const trials: Trial[] = []
  const reconstructions: Array<{ id: string; kind: string; changed: boolean; swapEdits: number; loopOutcome: string }> = []
  let stopped = false

  for (const item of items) {
    if (stopped) break
    const outletNames = (item.sources as Array<{ source_name?: string }>).
      map((s) => s.source_name ?? '').filter(Boolean)

    const live = await reconstructLiveOutput(item.body, outletNames, {
      filterText,
      enforceConstraints,
      liveConfig: LIVE_SLOP_CONFIG,
      // House defaults: the corpus items are not a client's pieces and carry no lens. The four
      // measuring rules are inert at house defaults for the two forbid rules, which is stated here
      // rather than discovered later — this measurement is about the 28 CATALOGUE rules the live
      // config switches on, and the loop's four have their own re-measurement.
      constraints: HOUSE_DEFAULT_CONSTRAINTS,
    })
    reconstructions.push({
      id: item.id,
      kind: classes[item.id]!,
      changed: live.changed,
      swapEdits: live.swapEdits,
      loopOutcome: live.loopOutcome,
    })

    if (TRIALS === 0) {
      console.log(
        `${item.id.padEnd(12)} ${classes[item.id]!.padEnd(7)} ${live.changed ? 'CHANGED' : 'unchanged'} ` +
          `· ${live.swapEdits} swap(s) · loop ${live.loopOutcome}`,
      )
      continue
    }

    const spent = (await usage()) - baseline
    if (spent >= CEILING_USD) {
      stopped = true
      console.log(`\nSPEND CEILING REACHED: $${spent.toFixed(2)} >= $${CEILING_USD} — stopping.`)
      break
    }

    const judgeArm = async (body: string, configName: string) => {
      for (let t = 0; t < TRIALS; t++) {
        const r = await checkClaims({ body, sources: item.sources as never, contentClass: 'factual' })
        // A completed judgement is one the judge actually answered: a pass, or an adverse verdict
        // marked overridable. Anything else (timeout, parse failure, contract violation) is an
        // OUTAGE, excluded from the rate rather than counted as a block.
        const completed = r.ok === true || r.overridable === true
        trials.push({
          itemId: item.id,
          kind: item.kind,
          configName,
          trial: t,
          blocked: completed ? r.ok !== true : null,
          ...(r.reason ? { verdict: r.reason } : {}),
        })
      }
    }

    await judgeArm(item.body, 'unfiltered')
    await judgeArm(live.text, 'live-filtered')

    const blocks = (config: string) =>
      trials.filter((t) => t.itemId === item.id && t.configName === config && t.blocked === true).length
    console.log(
      `${item.id.padEnd(12)} ${classes[item.id]!.padEnd(7)} ${live.changed ? 'CHANGED  ' : 'unchanged'} ` +
        `blocked: unfiltered ${blocks('unfiltered')}/${TRIALS} · filtered ${blocks('live-filtered')}/${TRIALS}`,
    )
  }

  mkdirSync(OUT_DIR, { recursive: true })
  writeFileSync(join(OUT_DIR, 'trials.json'), JSON.stringify({ trials, reconstructions }, null, 2))

  const movedCount = reconstructions.filter((r) => r.changed).length
  console.log(`\n── reconstruction ──`)
  console.log(`bodies the live filter actually CHANGED: ${movedCount}/${reconstructions.length}`)
  if (movedCount === 0) {
    // The vacuity gate. If nothing moved, both arms are the same string and any agreement between
    // them is an agreement about nothing at all.
    console.log('\n⚠️  NOTHING MOVED. Both arms judge identical bodies — this measurement is VACUOUS.')
    console.log('   Check that SLOP_FILTER_LIVE_* are set and that LIVE_SLOP_CONFIG is in force.')
    process.exit(1)
  }

  if (TRIALS === 0) {
    console.log('\n--trials 0: reconstruction only, no judge calls made.')
    return
  }

  const unfiltered = summarizeCalibration(trials.filter((t) => t.configName === 'unfiltered'))
  const filtered = summarizeCalibration(trials.filter((t) => t.configName === 'live-filtered'))
  console.log(`\n── unfiltered ──\n${formatSummary(unfiltered)}`)
  console.log(`\n── live-filtered ──\n${formatSummary(filtered)}`)

  const rate = (r: { hits: number; n: number }) => (r.n === 0 ? 0 : r.hits / r.n)
  const verdict = r20Verdict({
    unfilteredFalseFlag: rate(unfiltered.falseFlag),
    filteredFalseFlag: rate(filtered.falseFlag),
    unfilteredDetection: rate(unfiltered.detection),
    filteredDetection: rate(filtered.detection),
    reportable:
      unfiltered.falseFlag.reportable &&
      filtered.falseFlag.reportable &&
      unfiltered.detection.reportable &&
      filtered.detection.reportable,
  })

  console.log(`\n── R20 ──`)
  console.log(verdict.held ? 'GATE HELD' : `GATE MISSED:\n  - ${verdict.reasons.join('\n  - ')}`)
  const spent = (await usage()) - baseline
  console.log(`\nspend: $${spent.toFixed(2)} of $${CEILING_USD}`)
  console.log(`trials: ${join(OUT_DIR, 'trials.json')}`)
  if (!verdict.held) process.exit(2)
}

// ── selftest: the non-vacuity gates, no network ────────────────────────────────────────────────

function selftest(): void {
  const cases: Array<[string, boolean]> = [
    [
      'a gate on unreportable rates does NOT hold — silence is not a pass',
      r20Verdict({
        unfilteredFalseFlag: 0,
        filteredFalseFlag: 0,
        unfilteredDetection: 1,
        filteredDetection: 1,
        reportable: false,
      }).held === false,
    ],
    [
      'identical rates hold',
      r20Verdict({
        unfilteredFalseFlag: 0.1,
        filteredFalseFlag: 0.1,
        unfilteredDetection: 1,
        filteredDetection: 1,
        reportable: true,
      }).held,
    ],
    [
      'a 6-point rise is INSIDE the tolerance; 6.1 is not',
      r20Verdict({
        unfilteredFalseFlag: 0.1,
        filteredFalseFlag: 0.16,
        unfilteredDetection: 1,
        filteredDetection: 1,
        reportable: true,
      }).held &&
        r20Verdict({
          unfilteredFalseFlag: 0.1,
          filteredFalseFlag: 0.161,
          unfilteredDetection: 1,
          filteredDetection: 1,
          reportable: true,
        }).held === false,
    ],
    [
      'a FALL in detection fails even when the false-flag rate improves',
      r20Verdict({
        unfilteredFalseFlag: 0.2,
        filteredFalseFlag: 0.05,
        unfilteredDetection: 1,
        filteredDetection: 0.95,
        reportable: true,
      }).held === false,
    ],
    [
      'a RISE in detection holds — the gate is one-sided',
      r20Verdict({
        unfilteredFalseFlag: 0.1,
        filteredFalseFlag: 0.1,
        unfilteredDetection: 0.9,
        filteredDetection: 1,
        reportable: true,
      }).held,
    ],
    [
      'the corpus and its ground truth are both present — a gate with no corpus measures nothing',
      existsSync(CORPUS_PATH) && existsSync(join(dirname(CORPUS_PATH), 'labels', 'ground-truth.json')),
    ],
  ]
  let failed = 0
  for (const [name, ok] of cases) {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
    if (!ok) failed += 1
  }
  if (failed > 0) process.exit(1)
}

if (process.argv.includes('selftest')) {
  selftest()
} else {
  main().catch((e) => {
    console.error(e)
    process.exit(1)
  })
}
