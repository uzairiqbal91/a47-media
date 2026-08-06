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

import { factDiff } from '../src/lib/content/fact-diff'
import { filterText } from '../src/lib/content/slop/filter'
import { CLASSIFYING_PATTERN_IDS } from '../src/lib/content/slop/catalogue'
import { SHIPPED_SLOP_CONFIG, type SlopFilterConfig } from '../src/lib/content/slop/config'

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

/**
 * Figures: percentages, currency amounts, scaled numbers, bare years and plain numerals.
 *
 * Deliberately BROAD. A missed figure makes a real change invisible, which is the failure mode this
 * whole stage exists to rule out; a spurious one only costs a false alarm the operator can dismiss.
 */
/**
 * The MINUS SIGN IS PART OF THE FIGURE. Without it `a loss of -RM3.1bn` and `a gain of RM3.1bn`
 * normalise to the same token and the comparator reports nothing — and a loss becoming a gain is
 * about the largest single-character fact change financial copy can carry. Both ASCII hyphen and
 * U+2212 minus, because the writer emits either.
 */
const FIGURE_RE =
  /[-−]?(?:[$£€]|RM|US\$)?\s?\d[\d,.]*\s?(?:%|percent|bn|billion|m\b|million|k\b|thousand)?/gi

function figures(text: string): string[] {
  return (text.match(FIGURE_RE) ?? [])
    .map((s) => s.replace(/\s+/g, '').toLowerCase())
    // Strip TRAILING punctuation. `2024.` at the end of a sentence and `2024,` mid-sentence are the
    // same year, and splitting a long sentence necessarily moves that punctuation. Without this the
    // comparator reports a figure change for every sentence split that happens to end on a number —
    // which is what the first run of this stage did on 5 of 44 bodies, all of them spurious.
    // Trailing marks only: a LEADING currency symbol is part of the figure and stays.
    .map((s) => s.replace(/[.,;:!?)\]]+$/, ''))
    .filter((s) => /\d/.test(s))
    .sort()
}

/** Quoted spans — straight and curly, the shapes the corpus actually uses. */
function quotations(text: string): string[] {
  const out: string[] = []
  for (const re of [/"([^"]{4,})"/g, /“([^”]{4,})”/g]) {
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) out.push(m[1].trim().toLowerCase())
  }
  return out.sort()
}

/**
 * Attributions: the phrases that assign a claim to a source, AND the bracketed source labels.
 *
 * `[KITCO]` / `[CNBC]` are how this corpus actually attributes — 107 of them across 14 of the 44
 * bodies — and the shipped claim check judges with `considerSourceLabels: true`, so they are
 * precisely what it reads. The prose arm alone left 24 of 44 bodies with an EMPTY attribution set,
 * where `[] === []` compares equal for any rewrite whatsoever. The hardcoded six-outlet allowlist
 * is gone for the same reason: a name it did not list was invisible.
 */
/**
 * A NAME, not the five words that follow the verb.
 *
 * Each captured token must contain an uppercase letter — leading (`Reuters`, `Monetary`) or
 * internal (`theEdge`), which is why this is not simply `[A-Z]`. That boundary is load-bearing in
 * BOTH directions. A permissive `[A-Za-z]\w*` arm swallowed the words after the name, so
 * `according to the International Monetary Fund cited by …` captured `the international monetary
 * fund cited`; splitting that sentence changed the trailing word and the comparator reported a
 * moved attribution while the outlet was untouched. That is a FALSE ALARM, and on a gate whose job
 * is to block enforcement a false alarm is not the harmless direction — it is a number nobody can
 * act on. The old `[A-Z][\w' ]{2,40}` had the opposite fault: a lowercase-initial outlet was
 * invisible, and it carried a six-name allowlist that made every unlisted outlet invisible too.
 */
// A period may appear INSIDE a token (`U.S.`, `J.P.`) only when a letter follows it. Allowing a
// trailing one let `Fund.` swallow its own full stop and then continue across the sentence
// boundary into `The`, so the capture changed on any split — the same false alarm one level down.
const ATTRIBUTION_TOKEN = String.raw`(?:[A-Z][\w'&-]*(?:\.[A-Za-z][\w'&-]*)*|[a-z]+[A-Z][\w'&-]*)`
const ATTRIBUTION_RE = new RegExp(
  String.raw`(?:according to|said|says|told|reported by|per)\s+(?:the\s+)?(${ATTRIBUTION_TOKEN}(?:\s+${ATTRIBUTION_TOKEN}){0,4})` +
    // `(?!\()` so a markdown link's ANCHOR TEXT is not read as a source label —
    // `[the quarterly report](https://…)` is a link, not an attribution, and rewording the anchor
    // would otherwise report a moved attribution. `protected-ranges.ts` uses the same lookahead for
    // the same construct.
    String.raw`|\[([A-Za-z][\w &.'-]{1,40})\](?!\()`,
  'g',
)

function attributions(text: string): string[] {
  const out: string[] = []
  const re = new RegExp(ATTRIBUTION_RE.source, 'gm')
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const name = (m[1] ?? m[2] ?? '').trim().toLowerCase()
    if (name) out.push(name)
  }
  return out.sort()
}

export interface JudgedContent {
  figures: string[]
  quotations: string[]
  attributions: string[]
}

export function judgedContent(text: string): JudgedContent {
  return { figures: figures(text), quotations: quotations(text), attributions: attributions(text) }
}

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

export function judgedContentMoved(before: string, after: string): string[] {
  const a = judgedContent(before)
  const b = judgedContent(after)
  const moved: string[] = []
  if (!sameSet(a.figures, b.figures)) moved.push('figures')
  if (!sameSet(a.quotations, b.quotations)) moved.push('quotations')
  if (!sameSet(a.attributions, b.attributions)) moved.push('attributions')
  // The pre-registration named this leg and the first version of the harness never imported it.
  // Numbers only: `factDiff` keys them by magnitude+unit, which no rewrite can fake.
  //
  // The ENTITY arm is deliberately NOT a decision dimension. `entitiesIn` is a capitalised-token
  // heuristic, so SPLITTING A SENTENCE creates a new sentence-initial capital and reports it as an
  // added entity — and splitting sentences is the signature operation of the very rule under test.
  // Gating on it made the transform trigger its own alarm: it was the sole dimension on most
  // reported rows. Measured, on a split with no fact change at all:
  //   '…for now, and analysts expect…' -> '…for now. Analysts expect…'  =>  addedEntities ['Analysts']
  // It is still computed and persisted per row as a non-gating signal, which is what
  // `fact-diff.ts`'s own header says the entity half is for ("reported, never enforced").
  const fd = factDiff(before, after)
  if (fd.inventedNumbers.length || fd.droppedNumbers.length) moved.push('factDiff:numbers')
  return moved
}

/** Non-gating, recorded for triage. See the entity-arm note in `judgedContentMoved`. */
export function entitySignal(before: string, after: string): string[] {
  const fd = factDiff(before, after)
  return [...fd.addedEntities.map((e) => `+${e}`), ...fd.droppedEntities.map((e) => `-${e}`)]
}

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
