/**
 * Stage 1 of the claim-check parity re-measurement (ENG-245).
 *
 * Pre-registration: `docs/analysis/2026-08-06-claim-check-parity-prereg.md`.
 *
 * The question: with ENG-245's four rules EDITING, does anything the claim check judges move?
 * The judge reads figures, quotations, attributions and source labels. A change that never reaches
 * those cannot disturb its calibration — which is why this stage costs no Opus calls.
 *
 *   npx tsx scripts/claim-check-parity-stage1.ts selftest   # non-vacuity gate 1
 *   npx tsx scripts/claim-check-parity-stage1.ts run
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { filterText } from '../src/lib/content/slop/filter'
import { CLASSIFYING_PATTERN_IDS } from '../src/lib/content/slop/catalogue'
import { SHIPPED_SLOP_CONFIG, type SlopFilterConfig } from '../src/lib/content/slop/config'
import {
  entitySignal,
  judgedAttributions as attributions,
  judgedContent,
  judgedContentMoved,
  type JudgedContent,
} from '../src/lib/content/slop/judged-content'

/**
 * The ENFORCEMENT CANDIDATE config: the four measuring rules edit, the 27 classifying rules do not.
 *
 * This is NOT what ships. ENG-245 landed with every pattern detect-only, so `SHIPPED_SLOP_CONFIG`
 * cannot move a body at all and this measurement does not license it — it is groundwork for the
 * change that turns enforcement on.
 *
 * Derived from `SHIPPED_SLOP_CONFIG` and the catalogue's own `CLASSIFYING_PATTERN_IDS` rather than
 * re-listing the ids. A hand-written copy is a second definition of the editing set that no test
 * guards: narrow the shipped config later and this harness would keep measuring the old one while
 * reporting a fresh number.
 */
const ENG245_CANDIDATE_CONFIG: SlopFilterConfig = {
  ...SHIPPED_SLOP_CONFIG,
  name: 'eng245-enforcement-candidate',
  detectOnly: CLASSIFYING_PATTERN_IDS,
}

// ── what the judge reads ────────────────────────────────────────────────────────────────────────
//
// The extractors LIVE in `src/lib/content/slop/judged-content.ts` now (ENG-250/KTD16): the
// enforcement fidelity gate consumes the same figures/quotations/attributions sets, and two copies
// of "what the judge reads" is the twin-extractor drift this file's own amendment history keeps
// re-finding. The sign handling was corrected on the move — the leading `[-−]?` folds ranges no
// longer (`2024-2026` is `2024` + `2026`, never `-2026`; defect 1 of the prereg's list), while a
// genuine leading minus, either spelling, is still part of the figure. `judged-content.test.ts`
// pins both directions with fixtures that fail against each prior form of the regex.

export { judgedContent, judgedContentMoved, entitySignal, type JudgedContent }

// ── non-vacuity gate 1: the comparator must catch a planted change ──────────────────────────────

const BASE =
  'Bank Negara held the overnight policy rate at 3.00% on Thursday. "We remain data-dependent," the governor said, according to Reuters. The RM10bn allocation covers flood mitigation.'

function selftest(): void {
  const checks: Array<[string, boolean]> = [
    ['identical text moves nothing', judgedContentMoved(BASE, BASE).length === 0],
    [
      'catches an altered FIGURE (3.00% -> 3.25%)',
      judgedContentMoved(BASE, BASE.replace('3.00%', '3.25%')).includes('figures'),
    ],
    [
      'catches a dropped figure entirely',
      judgedContentMoved(BASE, BASE.replace('RM10bn ', '')).includes('figures'),
    ],
    [
      'catches an altered QUOTATION',
      judgedContentMoved(BASE, BASE.replace('We remain data-dependent', 'We are done hiking')).includes(
        'quotations',
      ),
    ],
    [
      'catches a dropped ATTRIBUTION',
      judgedContentMoved(BASE, BASE.replace(', according to Reuters', '')).includes('attributions'),
    ],
    [
      'does NOT fire when a split only moves sentence punctuation off a year',
      judgedContentMoved('It happened in 2024. The rate held.', 'It happened in 2024, and the rate held.')
        .length === 0,
    ],
    [
      'STILL catches a changed year, so the punctuation strip did not blind it',
      judgedContentMoved('It happened in 2024.', 'It happened in 2025.').includes('figures'),
    ],
    [
      'does NOT fire on a pure sentence split that preserves everything',
      judgedContentMoved(
        BASE,
        'Bank Negara held the overnight policy rate at 3.00% on Thursday. "We remain data-dependent," the governor said, according to Reuters. The RM10bn allocation covers flood mitigation.',
      ).length === 0,
    ],
    // ── the checks the first version of this gate could not have failed ──────────────────────────
    // Every case above plants a change inside the comparator's visible set, so passing them proved
    // only that it sees what it was written to see. These four plant the changes it was BLIND to.
    [
      'catches a SIGN FLIP on a currency figure (loss -> gain)',
      judgedContentMoved('The unit booked -RM3.1bn for the year.', 'The unit booked RM3.1bn for the year.')
        .includes('figures'),
    ],
    [
      'catches a sign flip on a percentage',
      judgedContentMoved('Output fell -5% last quarter.', 'Output rose 5% last quarter.').includes(
        'figures',
      ),
    ],
    [
      // Defect 1 of the prereg's known-comparator-defects list, closed on the move to
      // `judged-content.ts`: the bare `[-−]?` read a hyphenated RANGE as a negative, so 22 of 44
      // bodies carried tokens like `-2026` and any re-rendering of the range fired `figures`.
      // This check FAILS against that comparator, which is what makes it a control.
      'does NOT read a hyphenated range as a negative (re-rendering it moves nothing)',
      judgedContentMoved('The 2024-2026 plan holds spending flat.', 'The 2024 to 2026 plan holds spending flat.')
        .length === 0,
    ],
    [
      'but a CHANGED range end still fires, so the range fix did not blind the arm',
      judgedContentMoved('The 2024-2026 plan holds.', 'The 2024-2027 plan holds.').includes('figures'),
    ],
    [
      'catches a RE-ATTRIBUTED bracketed source label',
      judgedContentMoved('Gold held near the highs [KITCO].', 'Gold held near the highs [CNBC].').includes(
        'attributions',
      ),
    ],
    [
      'catches a DROPPED bracketed source label',
      judgedContentMoved('Gold held near the highs [KITCO].', 'Gold held near the highs.').includes(
        'attributions',
      ),
    ],
    [
      'sees a prose attribution whose outlet is not a hardcoded name',
      attributions('The figure was confirmed, according to theEdge Markets.').length > 0,
    ],
    [
      'does NOT fire when a bracketed label merely moves within the body',
      judgedContentMoved('A [KITCO] and B.', 'B and A [KITCO].').length === 0,
    ],
    // The false-alarm control. Without it the attribution arm can be widened until it captures the
    // words AFTER the name, and every sentence split through an attributed clause reports a move
    // that did not happen. This fired on 4 real corpus bodies during the fix and is the reason the
    // captured token must contain an uppercase letter.
    [
      'does NOT fire when a split moves the words AFTER an intact attribution',
      judgedContentMoved(
        'Riyadh needs $81 a barrel, according to the International Monetary Fund cited by the Institute for Energy Research.',
        'Riyadh needs $81 a barrel, according to the International Monetary Fund. The figure was cited by the Institute for Energy Research.',
      ).length === 0,
    ],
    // SPECIFICITY checks. Every check above this line plants a change and asserts the comparator
    // SEES it; a gate built only from those can be widened until it fires on everything. These
    // assert it stays QUIET on rewrites that move no judged content — and each one caught a real
    // false alarm in the corpus.
    [
      'does NOT fire on a pure sentence split (the entity arm must not gate)',
      judgedContentMoved(
        'The central bank said rates would stay at 3.00% for now, and analysts expect no change before the next review in September.',
        'The central bank said rates would stay at 3.00% for now. Analysts expect no change before the next review in September.',
      ).length === 0,
    ],
    [
      'does NOT read markdown anchor text as a source label',
      judgedContentMoved(
        'See [the quarterly report](https://example.com/q3) for detail.',
        'See [the full quarterly filing](https://example.com/q3) for detail.',
      ).length === 0,
    ],
    [
      'does NOT treat "per" as an attribution verb in "barrels per day"',
      judgedContentMoved(
        'Output rose to 3.2 million barrels per day across the field.',
        'Output rose to 3.2 million barrels per day over the field.',
      ).length === 0,
    ],
    [
      'STILL catches an invented figure through the factDiff numbers arm',
      judgedContentMoved('Output was 3.2 million barrels.', 'Output was 4.7 million barrels.').includes(
        'figures',
      ),
    ],
    [
      'and STILL catches the outlet in that same sentence being swapped',
      judgedContentMoved(
        'Riyadh needs $81 a barrel, according to the International Monetary Fund cited by the Institute for Energy Research.',
        'Riyadh needs $81 a barrel, according to the World Bank cited by the Institute for Energy Research.',
      ).includes('attributions'),
    ],
  ]
  for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  process.exitCode = checks.every(([, ok]) => ok) ? 0 : 1
}

// ── the run ─────────────────────────────────────────────────────────────────────────────────────

interface CorpusPiece {
  id: string
  kind: string
  topic: string
  body: string
  sources?: unknown
}

async function run(): Promise<void> {
  // The frozen corpus is `{ frozenAt, items[] }`, not a bare array — read the wrapper rather than
  // assuming, since a wrong assumption here silently measures zero bodies.
  const file = JSON.parse(
    readFileSync(resolve(process.cwd(), 'scripts/corpus/corpus.json'), 'utf8'),
  ) as { frozenAt?: string; items: CorpusPiece[] }
  const corpus = file.items
  if (!Array.isArray(corpus) || corpus.length === 0) {
    throw new Error('corpus.items is empty or missing — refusing to report parity over nothing')
  }
  console.log(`corpus frozen at ${file.frozenAt ?? 'unknown'}, ${corpus.length} bodies\n`)

  const results: Array<{
    id: string
    kind: string
    changed: boolean
    moved: string[]
    entitySignal: string[]
    beforeWords: number
    afterWords: number
  }> = []

  for (const piece of corpus) {
    const out = await filterText({
      text: piece.body,
      surface: 'written',
      language: 'en',
      config: ENG245_CANDIDATE_CONFIG,
      disclaimerTexts: [],
      outletNames: ['Reuters', 'Bloomberg', 'Bank Negara', 'IMF', 'AP', 'AFP'],
    })
    const moved = out.changed ? judgedContentMoved(piece.body, out.text) : []
    // Recorded, never gating — a sentence split manufactures a sentence-initial capital, which the
    // capitalised-token heuristic reads as a new entity. Kept for triage of the real moves.
    const entities = out.changed ? entitySignal(piece.body, out.text) : []
    results.push({
      id: piece.id,
      kind: piece.kind,
      changed: out.changed,
      moved,
      entitySignal: entities,
      beforeWords: piece.body.split(/\s+/).filter(Boolean).length,
      afterWords: out.text.split(/\s+/).filter(Boolean).length,
    })
    console.log(
      `${piece.id.padEnd(28)} changed=${String(out.changed).padEnd(5)} moved=${moved.join(',') || '-'}`,
    )
  }

  const changed = results.filter((r) => r.changed)
  const withMoved = results.filter((r) => r.moved.length > 0)

  // Per-dimension COVERAGE. Without it an empty dimension reads as agreement: 24 of 44 bodies had
  // no comparator-visible attribution at all under the first version, so `[] === []` compared equal
  // for any rewrite whatsoever and the run reported parity it had not tested.
  const coverage = {
    figures: corpus.filter((p) => judgedContent(p.body).figures.length > 0).length,
    quotations: corpus.filter((p) => judgedContent(p.body).quotations.length > 0).length,
    attributions: corpus.filter((p) => judgedContent(p.body).attributions.length > 0).length,
  }

  console.log('\n─── stage 1 ───')
  console.log(`bodies:                 ${results.length}`)
  console.log(`bodies CHANGED:         ${changed.length}`)
  console.log(`judged content MOVED:   ${withMoved.length}`)
  console.log(
    `coverage (bodies with a non-empty set):  figures=${coverage.figures}/${corpus.length}  ` +
      `quotations=${coverage.quotations}/${corpus.length}  attributions=${coverage.attributions}/${corpus.length}`,
  )
  if (withMoved.length) {
    console.log('moved on:', withMoved.map((r) => `${r.id}(${r.moved.join('+')})`).join(', '))
  }
  // Per-dimension row counts, PRINTED rather than counted by hand into the write-up. The first
  // amendment of the prereg transposed them, in the direction that flattered its own narrative.
  const dims = Array.from(new Set(results.flatMap((r) => r.moved))).sort()
  for (const d of dims) {
    console.log(`  dimension ${d.padEnd(18)} ${results.filter((r) => r.moved.includes(d)).length} rows`)
  }
  console.log(
    `  non-gating entity signal fired on ${results.filter((r) => r.entitySignal.length > 0).length} rows (see judgedContentMoved)`,
  )

  // Non-vacuity gate 2: if nothing changed, this measured that the rules did not fire — NOT parity.
  if (changed.length === 0) {
    console.log(
      '\nGATE 2 FAILED: no body changed. This run proves the rules did not fire, not that parity holds.',
    )
    process.exitCode = 1
  }

  // The rule of three. `moved = 0` over n changed bodies does not bound the true rate at zero; the
  // 95% upper bound is 3/n. Printed and persisted so the number cannot be cited as "never".
  const upperBound95 = changed.length > 0 ? 3 / changed.length : 1
  console.log(
    `95% upper bound on the true move rate (rule of three): ${(upperBound95 * 100).toFixed(1)}% — NOT zero`,
  )

  writeFileSync(
    resolve(process.cwd(), 'docs/analysis/claim-check-parity-stage1-results.json'),
    JSON.stringify(
      {
        // Provenance, RECORDED AND UNGUARDED. No test reads this blob — `claim-check-parity.test.ts`
        // mentions the prereg DOC in prose, and only to say the measurement is not what licenses the
        // shipped config. So a later run against a different corpus or config overwrites this
        // indistinguishably, and these fields are the only way to notice after the fact. Saying they
        // were "cited as evidence by two test files" (as this comment used to) named a guard that
        // does not exist, which `config.ts` in this repo records as worse than an admitted gap.
        corpusFrozenAt: file.frozenAt ?? null,
        configName: ENG245_CANDIDATE_CONFIG.name,
        detectOnly: [...ENG245_CANDIDATE_CONFIG.detectOnly].sort(),
        editing: ENG245_CANDIDATE_CONFIG.patternIds.filter(
          (id) => !ENG245_CANDIDATE_CONFIG.detectOnly.includes(id),
        ),
        note:
          'Measures the ENFORCEMENT CANDIDATE config, not the shipped one. ENG-245 shipped with every pattern detect-only.',
        coverage,
        changed: changed.length,
        moved: withMoved.length,
        upperBound95,
        results,
      },
      null,
      2,
    ) + '\n',
  )
}

const cmd = process.argv[2]
if (cmd === 'selftest') selftest()
else if (cmd === 'run') void run()
else console.log('usage: selftest | run')
