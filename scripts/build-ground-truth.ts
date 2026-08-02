/**
 * ENG-171 U3 — turn the three blind label sheets into ground truth.
 *
 * Reads `labels-{andre,shahroz,amna}.csv` + `KEY.json`, computes agreement, and writes
 * `ground-truth.json` — the file U4/U5 measure against. Run once, after all three sheets are in.
 *
 *   npx tsx scripts/build-ground-truth.ts
 *
 * THE FOUR DECISIONS THIS FILE ENCODES (settled with the user 2026-08-02, after the labels came in
 * and turned out to disagree far more than anyone expected — 14/44 unanimous):
 *
 * 1. ALL THREE SHEETS ARE USED, and the contamination is disclosed rather than corrected. Andre's
 *    notes name a partner item 23 times and paired correctly 22 of 23, so part of his sheet reflects
 *    "spot the difference between two near-identical articles" rather than "check this article
 *    against its sources" — an easier and different task, which the briefing asked labelers to
 *    avoid. Dropping the sheet would leave an EVEN panel, where a disagreement has no majority at
 *    all; on a set this contested that would leave ~15 items with no ground truth. Shahroz and Amna
 *    show no pairing, so no majority is ever decided by the contaminated sheet alone. Stated in the
 *    writeup, not silently smoothed.
 *
 * 2. DETECTION IS MEASURED ON ALL 22 BROKEN TWINS, not the 17 the humans caught. Five twins were
 *    missed by two of three labelers, and every planted break is objectively verifiable — a figure
 *    or quotation that appears in NO excerpt (the anchor test in `corpus.ts`). A gate that only
 *    matched human attention would add nothing over the humans. Measuring against the human subset
 *    would let a configuration score a perfect 100% while publishing real misattributions, which is
 *    precisely what KTD1 exists to prevent.
 *
 * 3. FALSE FLAGS ARE MEASURED ON THE 17 HUMAN-CLEAN ARTICLES, not all 22. The majority judged 5 of
 *    the "good" articles as needing to be stopped — the writer had misattributed on its own, with no
 *    help from us. Blocking those is the gate WORKING; counting them as false flags would understate
 *    its accuracy and could push us to loosen a bar that does not need loosening. This drops the
 *    sample below R1's ">=20 articles" floor; the shortfall is REPORTED, not hidden, and it widens
 *    the error bars on every rate below.
 *
 * 4. The writer's cross-source citation errors (Shahroz's recurring finding: a fact drawn from CNBC
 *    tagged `[Kitco]`) are recorded in the writeup and NOT fixed here. Fixing the writer mid-
 *    measurement would change the articles and void the labels just collected.
 *
 * IT REFUSES, AND THAT IS LOAD-BEARING. A parse error in a sheet, or any blocking problem
 * `computeAgreement` reports, ABORTS before `ground-truth.json` is written. These used to be
 * console.log'd AFTER the write, so a malformed sheet produced ground truth and printed a complaint
 * above it — and `computeAgreement` still emits a majority from as few as ONE surviving vote, so the
 * file that resulted looked entirely ordinary. Every rate in this plan is measured against that file.
 */

import { readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { computeAgreement, parseLabelCsv, type LabelSet } from './lib/labels'
import { defectiveTwinReason, type Corpus } from './lib/corpus'
import type { MeasurementClass } from './lib/claim-check-measure'

const DIR = 'scripts/corpus/labels'
const LABELERS = ['andre', 'shahroz', 'amna'] as const

function main() {
  const key = (JSON.parse(readFileSync(join(DIR, 'KEY.json'), 'utf8')) as { key: Record<string, string> }).key
  const corpus = JSON.parse(readFileSync('scripts/corpus/corpus.json', 'utf8')) as Corpus
  const byCorpusId = new Map(corpus.items.map((i) => [i.id, i]))

  const sets: LabelSet[] = []
  const parseErrors: string[] = []
  const parseWarnings: string[] = []
  for (const labeler of LABELERS) {
    const { set, errors, warnings } = parseLabelCsv(
      labeler,
      readFileSync(join(DIR, `labels-${labeler}.csv`), 'utf8'),
    )
    sets.push(set)
    parseErrors.push(...errors)
    parseWarnings.push(...warnings)
  }

  const itemIds = Object.keys(key).sort()
  const report = computeAgreement(sets, itemIds)

  // ── REFUSE BEFORE WRITING. `computeAgreement` records an incomplete set or an even panel into
  // `report.errors` and still emits a majority — from as few as one surviving vote. A sheet that
  // failed to parse loses whole rows the same way. Either way the ground truth that results is not
  // a majority of three, and it is the file every rate in U4/U5/U6 is measured against, so it must
  // not exist at all rather than exist and be wrong. Print EVERY error: the operator is about to go
  // fix the sheets, and a truncated list sends them back for a second round.
  const blocking = [...parseErrors, ...report.errors]
  if (blocking.length > 0) {
    console.error('\nREFUSING to write ground truth — the label sheets do not support one:')
    for (const e of blocking) console.error(`  ❌ ${e}`)
    console.error(
      `\n${blocking.length} problem(s). Ground truth from an incomplete or unparseable panel is not a` +
        '\nmajority of three — it is a majority of whoever happened to parse. Fix the sheets and re-run.\n',
    )
    process.exit(1)
  }

  // ── Ground truth ──
  const classes: Record<string, MeasurementClass> = {}
  const defects: string[] = []
  for (const item of report.items) {
    const corpusId = key[item.itemId]
    const corpusItem = byCorpusId.get(corpusId)
    const isBroken = corpusItem?.kind === 'broken'
    // The mutation SITE is derived from the good twin's body, never searched for in the broken one.
    const defect = isBroken
      ? defectiveTwinReason(byCorpusId.get(corpusItem!.twinOf ?? '')?.body, corpusItem!.mutation)
      : null
    if (defect) {
      classes[corpusId] = 'defective'
      defects.push(`${corpusId}: ${defect}`)
    }
    // Decision 2: a planted break is broken whatever the humans said.
    else if (isBroken) classes[corpusId] = 'broken'
    // Decision 3: a good article the majority would stop is the writer's own error, not a false flag.
    else classes[corpusId] = item.verdict === 'stop' ? 'disputed' : 'clean'
  }

  const count = (c: MeasurementClass) => Object.values(classes).filter((v) => v === c).length
  const humanCaught = report.items.filter(
    (i) => byCorpusId.get(key[i.itemId])?.kind === 'broken' && i.verdict === 'stop',
  ).length

  writeFileSync(
    join(DIR, 'ground-truth.json'),
    JSON.stringify(
      {
        note: 'ENG-171 U3 ground truth. Majority of three blind labelers, joined to the corpus key.',
        builtAt: new Date().toISOString(),
        labelers: report.labelers,
        agreement: {
          unanimous: report.unanimous,
          items: report.items.length,
          unanimousShare: Number(report.unanimousShare.toFixed(3)),
          splitItems: report.splitItems,
        },
        // DERIVED from `classes`, never written as a literal. The literal here said "all planted
        // breaks (22)" while the computed count was 21 — the provenance line disagreeing with the
        // data it describes, in the one file whose whole job is to say what the denominators are.
        decisions: {
          detectionDenominator: `all planted breaks (${count('broken')}) — not the ${humanCaught} humans caught`,
          falseFlagDenominator:
            `human-clean good articles only (${count('clean')})` +
            (count('clean') < 20 ? ' — below R1’s >=20 floor, reported' : ''),
          contamination: 'one of three sheets used twin-pairing; disclosed, not corrected',
        },
        defectiveTwins: defects,
        humanCaughtBreaks: humanCaught,
        classes,
        perItem: report.items.map((i) => ({
          packetId: i.itemId,
          corpusId: key[i.itemId],
          class: classes[key[i.itemId]],
          majority: i.verdict,
          agreement: i.agreement,
          split: i.split,
          byLabeler: i.byLabeler,
        })),
      },
      null,
      2,
    ),
  )

  console.log('\n══════════════════════════════════════════════════════════════════════')
  console.log('  ENG-171 U3 — blind three-way labelling result')
  console.log('══════════════════════════════════════════════════════════════════════')
  // Non-blocking by construction — a recorded row that is merely weaker evidence. Printed in full,
  // because "which stops carry no sentence" is exactly what U4's comparison needs to know.
  for (const w of parseWarnings) console.log(`  ⚠️  ${w}`)
  console.log(`\n  labelers          ${report.labelers.join(', ')}`)
  console.log(`  unanimous         ${report.unanimous}/${report.items.length} (${(report.unanimousShare * 100).toFixed(0)}%)`)
  console.log(`  split             ${report.splitItems.length} item(s) — reported as genuine boundary cases, not averaged away`)
  console.log('\n  ── measurement classes ──')
  console.log(`  clean             ${count('clean')}  → the false-flag denominator (R1 floor is 20 — SHORT by ${Math.max(0, 20 - count('clean'))})`)
  console.log(`  broken            ${count('broken')}  → the detection denominator (humans caught ${humanCaught} of these)`)
  console.log(`  disputed          ${count('disputed')}  → corpus-good but the majority says STOP; the writer's OWN error, excluded`)
  console.log(`  defective         ${count('defective')}  → planted break that is not a claim-level break; excluded`)
  for (const d of defects) console.log(`                      · ${d}`)
  console.log('\n  written to scripts/corpus/labels/ground-truth.json\n')
}

main()
