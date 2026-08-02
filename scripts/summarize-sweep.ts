/**
 * ENG-171 U5 — re-summarise every recorded sweep run against the CURRENT ground truth.
 *
 *   npx tsx scripts/summarize-sweep.ts .corpus-parity/*.json
 *   npx tsx scripts/summarize-sweep.ts --pool-unstamped .corpus-parity/*.json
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
 *
 * A CONFIGURATION NAME IS NOT A CONFIGURATION
 * -------------------------------------------
 * Rows used to be keyed on `configName` alone. But a name is a pointer into a registry that moves:
 * `shipped` meant Sonnet 4.5 + the `shipped` instruction in `eng171-u4-baseline.json` and Opus 5 +
 * `balanced` in `eng171-u6-acceptance.json` — the same key, changed inside a single PR. Pooling them
 * printed one row (19/102 false flags, 95% detection) that belonged to NEITHER configuration, and it
 * looked exactly like an ordinary result. So:
 *
 *   - runs written after this change stamp their RESOLVED configuration into the file (`configs`),
 *     and rows are keyed on that — model, instruction, judgeTrials, unclear. Two runs of the same
 *     configuration pool correctly however they are named; two configurations never pool.
 *   - runs written BEFORE it carry only a name, and there is no way to recover what it meant. Those
 *     rows are scoped to their FILE, which is the honest answer: an unstamped run cannot be
 *     attributed to a configuration, so it cannot be pooled with another one on trust.
 *
 * `--pool-unstamped` pools unstamped runs by name anyway. It exists because the ENG-171 top-up runs
 * (`eng171-topup-*.json`) are genuinely additional trials of the configuration in the sweep files,
 * and the historical figures quoted in `claim-check-config.ts` were computed with them pooled — so
 * the flag is what reproduces those numbers. It is opt-in and prints what it merged, rather than
 * being the default and printing nothing.
 */

import { readFileSync, existsSync } from 'fs'
import { basename, resolve } from 'path'
import {
  formatSummary,
  summarizeCalibration,
  type CalibrationTrial,
  type MeasurementClass,
} from './lib/claim-check-measure'

const GROUND_TRUTH = 'scripts/corpus/labels/ground-truth.json'

/**
 * The configuration a run recorded about ITSELF, read out of the file.
 *
 * Deliberately structural rather than imported from `src/lib/content/claim-check-config.ts`: the
 * point is what the run measured, which is a historical fact in the file, not what the registry says
 * that name resolves to today. Importing the live registry would reintroduce the bug through the
 * back door.
 */
interface StampedConfig {
  name: string
  model: string
  instruction: string
  judgeTrials: number
  unclear: string
  /** Load-bearing: at 15s a reasoning judge timed out on 44% of trials, all failing CLOSED. Two runs
   *  that differ only here measured different things, so it belongs in the identity. */
  timeoutMs?: number
}

/** The row key AND the row label — the levers, spelled out, so two rows can never be confused. */
function stampedKey(c: StampedConfig): string {
  return (
    `${c.name}  [${c.model} · ${c.instruction} · trials=${c.judgeTrials} · unclear=${c.unclear}` +
    ` · timeout=${c.timeoutMs ?? 'default'}]`
  )
}

function main() {
  const args = process.argv.slice(2)
  const poolUnstamped = args.includes('--pool-unstamped')
  const requested = args.filter((a) => !a.startsWith('--') && a.endsWith('.json'))
  // A misspelled path used to vanish here, leaving a confident report computed over fewer files than
  // the operator named — and a smaller denominator prints a TIGHTER R2 bound, i.e. more confidence
  // than the evidence supports. Refuse instead. Duplicates are refused for the same reason: passing
  // one file twice double-counts every trial in it.
  const missing = requested.filter((a) => !existsSync(a))
  if (missing.length > 0) {
    console.error(`No such result file(s):\n${missing.map((m) => `  ${m}`).join('\n')}`)
    process.exit(1)
  }
  const seen = new Set<string>()
  const duplicates = requested.filter((a) => (seen.has(resolve(a)) ? true : (seen.add(resolve(a)), false)))
  if (duplicates.length > 0) {
    console.error(`The same result file was passed more than once:\n${duplicates.map((d) => `  ${d}`).join('\n')}`)
    process.exit(1)
  }
  const files = requested
  if (files.length === 0) {
    console.error('usage: npx tsx scripts/summarize-sweep.ts [--pool-unstamped] <per-trial-record.json> [...]')
    process.exit(1)
  }
  const classes = (JSON.parse(readFileSync(GROUND_TRUTH, 'utf8')) as {
    classes: Record<string, MeasurementClass>
  }).classes

  const byConfig = new Map<string, CalibrationTrial[]>()
  /** Which files fed each unstamped row — printed, so a pooled row can be taken apart again. */
  const unstampedSources = new Map<string, Set<string>>()
  /**
   * Row key -> the string to PRINT for it.
   *
   * Identity and label are deliberately different for an unstamped row: identity must carry the full
   * path (two files can share a basename), while a header repeating an absolute path on every row is
   * noise. The provenance block above the rows already lists the full paths.
   */
  const labels = new Map<string, string>()
  /**
   * Basenames shared by more than one input. For those, the label falls back to the full path:
   * two rows printing byte-identical headers is the same confusion as pooling them, one step later —
   * and the outcome block would then name an ACCEPTED configuration by a label that also matches a
   * REJECTED row. Disambiguate only on collision, so the common case stays readable.
   */
  const collidingBasenames = new Set(
    files
      .map((f) => basename(f))
      .filter((b, i, all) => all.indexOf(b) !== i),
  )

  for (const file of files) {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as {
      records?: CalibrationTrial[]
      configs?: StampedConfig[]
    }
    const stamped = new Map((parsed.configs ?? []).map((c) => [c.name, c]))
    for (const r of parsed.records ?? []) {
      // The parity mode writes a different record shape into the same directory. Skip it rather
      // than counting a row with no item as an item.
      if (!r || typeof r.itemId !== 'string' || typeof r.configName !== 'string') continue
      const cls = classes[r.itemId]
      // Re-derive `kind` from the CURRENT truth, never from what the run recorded. A run made before
      // an item was reclassified would otherwise keep scoring it under the old class.
      if (cls !== 'clean' && cls !== 'broken') continue

      const hit = stamped.get(r.configName)
      let key: string
      if (hit) {
        key = stampedKey(hit)
      } else if (poolUnstamped) {
        key = `${r.configName}  (unstamped runs, POOLED by name — --pool-unstamped)`
        unstampedSources.set(key, (unstampedSources.get(key) ?? new Set()).add(file))
      } else {
        // Scoped by the FULL path, displayed by basename. Two result files can share a basename —
        // the same run compared across worktrees is the obvious case, and this repo uses them — and
        // keying on the display string would silently re-pool the very configurations this scoping
        // exists to separate, printing one averaged rate with a single file named above it.
        key = `${r.configName}  (unstamped run · ${file})`
        const shown = collidingBasenames.has(basename(file)) ? file : basename(file)
        labels.set(key, `${r.configName}  (unstamped run · ${shown})`)
        unstampedSources.set(key, (unstampedSources.get(key) ?? new Set()).add(file))
      }

      const trials = byConfig.get(key) ?? []
      // Rewrite `configName` to the row key. `summarizeCalibration` refuses trials from more than
      // one configuration, which is the same rule expressed at a different layer — the key IS the
      // configuration identity here, so it has to be the name the summary carries.
      trials.push({ ...r, configName: key, kind: cls === 'broken' ? 'broken' : 'good' })
      byConfig.set(key, trials)
    }
  }

  console.log('\n══════════════════════════════════════════════════════════════════════')
  console.log('  ENG-171 U5 — sweep history, re-scored against the current ground truth')
  console.log('══════════════════════════════════════════════════════════════════════\n')

  if (unstampedSources.size > 0) {
    console.log('── provenance ──')
    console.log('  Some runs predate configuration stamping: the file records a config NAME and')
    console.log('  nothing about what that name resolved to. A registry entry can change meaning')
    console.log('  (`shipped` did, inside one PR), so a name alone cannot prove two runs measured the')
    console.log(
      poolUnstamped
        ? '  same thing. --pool-unstamped pools them BY NAME on your word. Rows and their files:'
        : '  same thing. Those rows are scoped to their file — pass --pool-unstamped to pool by name:',
    )
    for (const [key, srcs] of unstampedSources) {
      console.log(`    ${labels.get(key) ?? key}\n      ← ${Array.from(srcs).sort().join(', ')}`)
    }
    console.log('')
  }

  const summaries = Array.from(byConfig.entries()).map(([key, trials]) => {
    const summary = summarizeCalibration(trials)
    return { ...summary, configName: labels.get(key) ?? summary.configName }
  })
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
