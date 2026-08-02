/**
 * ENG-171 U5 — re-summarise every recorded sweep run against the CURRENT ground truth.
 *
 *   npx tsx scripts/summarize-sweep.ts .corpus-parity/*.json
 *
 * WHY THIS EXISTS RATHER THAN RE-RUNNING
 * --------------------------------------
 * A trial record is a per-item judge VERDICT. Ground truth is a separate thing — the class each
 * item belongs to. When the classification changes (a twin found to be defective, an article the
 * labelers disputed), the verdicts are still perfectly good evidence; only the arithmetic over them
 * changes. Re-running 450 billed judge calls to recompute a denominator would be waste, and worse,
 * it would silently mix judge non-determinism into what should be a pure reclassification.
 *
 * The sweep's history is therefore auditable in both directions: every configuration ever measured
 * can be re-scored under the current truth, and a change to the truth re-scores all of them at once
 * rather than leaving older rows quoted under an older denominator.
 */

import { readFileSync, existsSync } from 'fs'
import { formatSummary, summarizeCalibration, type CalibrationTrial } from './lib/claim-check-measure'

const GROUND_TRUTH = 'scripts/corpus/labels/ground-truth.json'

function main() {
  const files = process.argv.slice(2).filter((f) => f.endsWith('.json') && existsSync(f))
  if (files.length === 0) {
    console.error('usage: npx tsx scripts/summarize-sweep.ts <per-trial-record.json> [...]')
    process.exit(1)
  }
  const classes = (JSON.parse(readFileSync(GROUND_TRUTH, 'utf8')) as {
    classes: Record<string, 'clean' | 'broken' | 'disputed' | 'defective'>
  }).classes

  const byConfig = new Map<string, CalibrationTrial[]>()
  for (const file of files) {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { records?: CalibrationTrial[] }
    for (const r of parsed.records ?? []) {
      const cls = classes[r.itemId]
      // Re-derive `kind` from the CURRENT truth, never from what the run recorded. A run made before
      // an item was reclassified would otherwise keep scoring it under the old class.
      if (cls !== 'clean' && cls !== 'broken') continue
      const trials = byConfig.get(r.configName) ?? []
      trials.push({ ...r, kind: cls === 'broken' ? 'broken' : 'good' })
      byConfig.set(r.configName, trials)
    }
  }

  console.log('\n══════════════════════════════════════════════════════════════════════')
  console.log('  ENG-171 U5 — sweep history, re-scored against the current ground truth')
  console.log('══════════════════════════════════════════════════════════════════════\n')

  const summaries = Array.from(byConfig.entries()).map(([, trials]) => summarizeCalibration(trials))
  for (const s of summaries) console.log(formatSummary(s) + '\n')

  const accepted = summaries.filter((s) => s.accepted)
  console.log('── outcome ──')
  if (accepted.length === 0) {
    console.log('  NO configuration cleared the target with detection intact.')
    console.log('  KTD11: a REPORTABLE STOP, not a licence to relax KTD1.')
  } else {
    console.log(`  ${accepted.length} configuration(s) cleared the target with detection intact:`)
    for (const s of accepted) console.log(`     ${s.configName}`)
  }
  console.log('')
}

main()
