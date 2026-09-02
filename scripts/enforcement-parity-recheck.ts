/**
 * ENG-250 (U14) — the parity re-check of the SHIPPED enforcement loop.
 *
 * Pre-registration: `docs/analysis/2026-08-07-enforcement-parity-recheck.md` — bounds fixed and
 * committed BEFORE the first model call. Read it first; this header only restates the shape.
 *
 * The question: does the shipped `enforceConstraints` — the real function, uninjected, kill
 * switch at default — move anything the claim check reads, over a corpus of the enforcement
 * spike's shape? GATE A demands a clean zero on the corrected comparator; GATE B holds the
 * spike's cleanSurvival bar; GATE C holds the effect direction. Any breach → report and STOP.
 *
 *   npx tsx scripts/enforcement-parity-recheck.ts selftest     # non-vacuity gates, no env
 *   npx tsx scripts/enforcement-parity-recheck.ts corpus [n]   # pull inputs, generate n pieces (default 30)
 *   npx tsx scripts/enforcement-parity-recheck.ts run          # run the shipped loop over the corpus
 *   npx tsx scripts/enforcement-parity-recheck.ts report       # print the gate verdicts
 *
 * ROUND 3 (the enablement round) added the DEV/EVAL split — see {@link sliceOf}:
 *
 *   … run --slice dev  --tag p1     # iterate a prompt candidate against the DEV slice only
 *   … run --slice eval --tag p1     # ONE evaluation per candidate, on the held-out slice
 *   … report --slice eval --tag p1
 *
 * Every (tag, slice, non-default client) triple owns its OWN results file, and each file records the
 * LOOP FINGERPRINT it was produced under — the prompts AND the loop constants that change what the
 * loop does (round-2 review F4). A `run` whose current loop hashes differently from the stored
 * fingerprint ABORTS rather than resuming — this project has already once reported a cached result
 * as a fresh one, and `run`'s resume-by-id is exactly the shape that does it. `report` refuses the
 * same two ways: a file recorded for another client is not re-scored at this client's thresholds,
 * and a file from another loop is printed but VOID (round-2 review F6).
 *
 * NOTE, and it is expected rather than a regression: every results file written before round 5
 * carries the OLD (prompt-only) hash, so none of them resume or re-score under this harness.
 *
 * All run state lives under /tmp/enforce-recheck/ and never enters the repo (production client
 * material — the same rule both spikes followed).
 *
 * ⚠️ ENG-275 — THIS HARNESS NO LONGER MATCHES PRODUCTION'S WRITER PROMPT.
 *
 * It assembles its own user prompt around `GENERATE_FREEFORM_TEXT`. Production
 * (`pipeline.ts`, free-form text branch) now ALSO puts the verified source excerpts —
 * `buildVerifiedSet(provenanceSources, MAX_MULTI_SOURCE_BODY_LENGTH)`, the judge's own block —
 * into that prompt, because the writer drafting blind to the evidence it is judged against was the
 * cause of the fabrication ENG-274 found.
 *
 * So a run of this script measures a writer that production does not have: same system prompt,
 * strictly less evidence. Whatever it reports about grounding, fabrication or fidelity is a
 * measurement of the OLD seam. Mirror the evidence block here before drawing any such conclusion.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

import {
  CONSTRAINT_ENFORCEMENT_VERSION,
  ENFORCEMENT_MODEL,
  ENFORCEMENT_TEMPERATURE,
  ENFORCEMENT_TIMEOUT_MS,
  FIXER_SYSTEM,
  MAX_ENFORCEMENT_PASSES,
  MAX_WORD_SHRINK_RATIO,
  TARGETED_PASS_NUMBER,
  buildEnforcementPrompt,
  buildTargetedPrompt,
  enforceConstraints,
  scanEnforceableViolations,
} from '../src/lib/content/slop/enforce-constraints'
import { furnitureRegressions } from '../src/lib/content/slop/furniture-parity'
import { judgedContentMoved } from '../src/lib/content/slop/judged-content'
import {
  LENS_CONSTRAINT_PATTERN_IDS,
  closingCarveOutStart,
  measureLensViolations,
  type LensViolation,
} from '../src/lib/content/slop/lens-constraints-rules'
import { computeProtectedRanges, maskProtected } from '../src/lib/content/slop/protected-ranges'
import { splitSentences } from '../src/lib/content/slop/sentences'
import type { DerivedConstraints } from '../src/lib/lens/writer-constraints'

const DIR = '/tmp/enforce-recheck'
const CORPUS = `${DIR}/corpus.json`
const RESULTS = `${DIR}/results.json`
const SPEND = `${DIR}/spend.json`

/** Pinned inputs — see the prereg's Method section. */
const LENS_VERSION_ID = '70cffe0e-af03-457f-903b-780aa81e61da'
const ARTICLE_ID = '1786018625'
const DEFAULT_N = 30

/**
 * The OPERATOR-CONFIRMED writer constraints of every live publication, read from prod on
 * 2026-08-07 (`lens_versions.writer_*` on each workspace's Definitive master; all eight confirmed
 * that day by `pengu`). Round 4, AMENDMENT 2.
 *
 * Copied here as data rather than queried at run time on purpose: a measurement whose thresholds
 * can change under it between runs cannot be re-scored, and the confirmation date is part of the
 * record. Re-read prod before quoting these as current.
 */
const CONFIRMED_CONSTRAINT_SETS: Record<
  string,
  { words: number; sentences: number; forbidQ: boolean; forbidEx: boolean }
> = {
  'a47-news': { words: 15, sentences: 4, forbidQ: false, forbidEx: false },
  asad_test: { words: 25, sentences: 4, forbidQ: false, forbidEx: false },
  'daman-markets': { words: 25, sentences: 4, forbidQ: true, forbidEx: true },
  'mena-fintech': { words: 25, sentences: 4, forbidQ: true, forbidEx: true },
  'south-asian-desk': { words: 25, sentences: 4, forbidQ: false, forbidEx: false },
  'south-era-network': { words: 35, sentences: 4, forbidQ: false, forbidEx: false },
  'takaful-emarat': { words: 30, sentences: 4, forbidQ: false, forbidEx: false },
  'xyz-2': { words: 20, sentences: 4, forbidQ: true, forbidEx: true },
}

function constraintsFor(client: string): DerivedConstraints {
  const set = CONFIRMED_CONSTRAINT_SETS[client]
  if (!set) {
    throw new Error(`unknown client '${client}' — one of: ${Object.keys(CONFIRMED_CONSTRAINT_SETS).join(', ')}`)
  }
  return {
    maxSentenceWords: set.words,
    maxParagraphSentences: set.sentences,
    forbidBodyQuestions: set.forbidQ,
    forbidBodyExclamations: set.forbidEx,
    questionExemption: 'the closing engagement prompt',
    exclamationExemption: 'emoji-prefixed headlines',
    derivedFields: [],
  }
}

/**
 * The corpus's own client, and the constraint set every run defaults to.
 *
 * The 30 pieces come from ONE pinned lens version, whose workspace is `xyz` — ARCHIVED 2026-08-05,
 * and it never confirmed constraints. There is no per-piece client mapping to recover. `xyz-2` is
 * the same operator's live successor (identical `created_by`/`publisher_id`, same name stem, same
 * three-lens shape), and its confirmed set — 20 words / 4 sentences / both forbids — is
 * byte-identical to the values rounds 1–3 measured under. So the confirmed-threshold amendment is a
 * provenance upgrade on this corpus and moves no number; see the doc's AMENDMENT 2.
 */
const DEFAULT_CLIENT = 'xyz-2'
/** `--client <name>` selects another confirmed set (the sensitivity table's use). */
function requestedClient(): string {
  return argValue('--client') ?? DEFAULT_CLIENT
}
/**
 * The workspace this harness runs AS. Not a production id: the corpus's own client (`xyz`) is
 * archived, and the allowlist must be satisfied by something that cannot be confused with a live
 * workspace in a log. Enforcement is a conjunction — the boolean AND this id — so the harness
 * declares both or it measures nothing.
 */
const RECHECK_WORKSPACE_ID = 'enforcement-parity-recheck'

const RECHECK_CONSTRAINTS: DerivedConstraints = constraintsFor(requestedClient())

// ── ROUND 3: the DEV/EVAL split, the run tag, and the prompt fingerprint ────────────────────────

export type Slice = 'dev' | 'eval' | 'all'

/**
 * The split, fixed by INDEX and nothing else: `rc#i` is DEV when `i % 3 === 0`.
 *
 * DEV = rc#0,3,6,9,12,15,18,21,24,27 (n = 10). EVAL = the other twenty, held out.
 *
 * Chosen as the plainest every-third rule over the generation order, so the two slices interleave
 * and neither is a contiguous block of one generation session. DISCLOSED, because the run-3
 * rejection profile was read before the split was written: this rule puts only ONE of run 3's
 * seven figure-rejected pieces (rc#27) in DEV. That biases DEV AGAINST seeing the transposition
 * effect the round is tuning for — the conservative direction; it cannot flatter EVAL.
 */
export function sliceOf(id: string): Exclude<Slice, 'all'> {
  return Number(id.replace(/^rc#/, '')) % 3 === 0 ? 'dev' : 'eval'
}

/**
 * Flag reader, both spellings, and LOUD on a flag with no value (round-2 review F7).
 *
 * The bug this replaces: only the space-separated form was matched, so `--slice=eval` and a
 * trailing `--slice` both resolved to `undefined` → `'all'`, and a run meant for the held-out slice
 * silently ran the DEV pieces the round iterated on. A measurement instrument may not answer a
 * question it was not asked; it must refuse.
 *
 * Pure over an argv array so the selftest can pin every case without touching `process.argv`.
 */
export function argValueFrom(argv: readonly string[], flag: string): string | undefined {
  const equals = argv.find((a) => a.startsWith(`${flag}=`))
  if (equals !== undefined) {
    const value = equals.slice(flag.length + 1)
    if (value === '') throw new Error(`${flag} was given no value ('${flag}=')`)
    return value
  }
  const i = argv.indexOf(flag)
  if (i === -1) return undefined
  const value = argv[i + 1]
  // A trailing flag, or one immediately followed by another flag, is a typo — never a default.
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`${flag} was given no value — it must be followed by one, or written ${flag}=<value>`)
  }
  return value
}
function argValue(flag: string): string | undefined {
  return argValueFrom(process.argv, flag)
}
function requestedSlice(): Slice {
  const v = argValue('--slice') ?? 'all'
  if (v !== 'dev' && v !== 'eval' && v !== 'all') throw new Error(`--slice must be dev|eval|all, got ${v}`)
  return v
}
function requestedTag(): string {
  const v = argValue('--tag') ?? 'base'
  if (!/^[a-z0-9-]{1,24}$/.test(v)) throw new Error(`--tag must match /^[a-z0-9-]{1,24}$/, got ${v}`)
  return v
}
/**
 * `base`+`all`+the default client keeps the historical path, so runs 1–3 stay readable by `report`
 * with no flags.
 *
 * The CLIENT rides in the name from round 5 (round-2 review F6): the file name used to be
 * (tag, slice) only while `report` re-scored it under whatever `--client` was passed, so the same
 * path could hold — and then be scored as — two different publications' thresholds. A non-default
 * client gets its own file, and the recorded-client guard in `run`/`report` covers the rest.
 */
function resultsPath(tag: string, slice: Slice, client: string): string {
  const suffix = client === DEFAULT_CLIENT ? '' : `-${client}`
  return tag === 'base' && slice === 'all' && suffix === ''
    ? RESULTS
    : `${DIR}/results-${tag}-${slice}${suffix}.json`
}

/**
 * One synthetic violation of EVERY kind, so the fingerprint renders the annotation TEMPLATES
 * (round-2 review F3).
 *
 * The bug this fixes: both prompts were rendered with an EMPTY violations array, so every line the
 * templates emit — including round 4's deficit arithmetic, the whole point of the targeted attempt —
 * sat outside the guard. Verified by mutation before the fix: rewording `targetedAnnotationBlock`
 * left the hash unchanged. Fixed values (offsets, text, measurements) so the hash stays stable, and
 * one entry per `kind` because the templates BRANCH on kind and an unbranched arm is uncovered.
 */
const FINGERPRINT_VIOLATIONS: readonly LensViolation[] = [
  {
    patternId: 'lens-sentence-too-long',
    kind: 'sentence_length',
    start: 0,
    end: 20,
    text: '<SENTENCE>',
    measured: 21,
    limit: 20,
  },
  {
    patternId: 'lens-paragraph-too-long',
    kind: 'paragraph_length',
    start: 20,
    end: 40,
    text: '<PARAGRAPH>',
    measured: 9,
    limit: 4,
  },
  { patternId: 'lens-body-question', kind: 'body_question', start: 40, end: 50, text: '<QUESTION>', measured: null, limit: null },
  {
    patternId: 'lens-body-exclamation',
    kind: 'body_exclamation',
    start: 50,
    end: 60,
    text: '<EXCLAMATION>',
    measured: null,
    limit: null,
  },
]

/**
 * A deterministic probe of the FIDELITY GATE, so the fingerprint covers what the gate refuses and
 * not merely the names of its dimensions. Trips several arms at once: a sign flip, a dropped
 * attribution, a dropped citation marker, a dropped link, a dropped blockquote, dropped emphasis.
 */
const GATE_PROBE_BEFORE = `Output fell -5% in May¹, according to Reuters.

> A quoted line

A [link](https://example.com/a) and **bold** text.`
const GATE_PROBE_AFTER = `Output rose 5% in May, sources said.

A quoted line

A link and plain text.`

/**
 * ENG-270 — a PURE SPLIT across the two shapes the comparator was narrowed for: a full stop moving
 * inside the quote marks, and `He said <Name> will …` naming the subject of a reported clause.
 * Both must report NOTHING. Restore either over-firing arm and this probe starts naming a
 * dimension, which moves the fingerprint.
 */
const SPLIT_PROBE_BEFORE = `Trump said on Truth Social that "all sides should stand down" and told reporters that Netanyahu will decide on strategy.`
const SPLIT_PROBE_AFTER = `Trump said on Truth Social that "all sides should stand down." He said Netanyahu will decide on strategy.`

/**
 * ENG-270 — the DAMAGE the narrowing must still catch, in the same position: a name swapped inside
 * a reported clause, which no positional arm compares. It must report `attributions` via the
 * presence guard. Delete that guard and this probe goes silent, moving the fingerprint.
 */
const SWAP_PROBE_BEFORE = `He said Netanyahu will decide on strategy.`
const SWAP_PROBE_AFTER = `He said Erdogan will decide on strategy.`

/**
 * The exact string the fingerprint hashes, exported so the selftest can assert what it COVERS
 * rather than assert that two hashes differ (round-2 review F8).
 *
 * WHY IT IS A LOOP FINGERPRINT AND NOT A PROMPT ONE (round-2 review F4). It was sold as "the thing a
 * results file was produced under" while hashing only the prompt text, so a change to the model, the
 * pass cap, the temperature, the shrink ratio, the timeout or the gate — every one of which changes
 * what the loop does to a piece — left the hash identical and a stale file resumable. It now covers
 * all of them. Consequence, and it is correct rather than a regression: every results file written
 * before round 5 carries the old prompt-only hash and will not resume.
 */
export function loopFingerprintMaterial(): string {
  const full = buildEnforcementPrompt('<BODY>', RECHECK_CONSTRAINTS, FINGERPRINT_VIOLATIONS, 'fingerprint')
  // The loop's behaviour includes the TARGETED final attempt (round 4), so its instruction is part
  // of what a results file was produced under. Without it, the round-3 EVAL files would still
  // hash-match and `run` would happily resume them under a loop that behaves differently — the
  // exact "reported a cached result as a fresh one" failure this guard exists for.
  const targeted = buildTargetedPrompt('<BODY>', RECHECK_CONSTRAINTS, FINGERPRINT_VIOLATIONS, 'fingerprint')
  // The two halves stay LABELLED rather than merged: they overlap (both report `figures`), and a
  // merged set would hide one half going quiet while the other still answers.
  const gate =
    `furniture:${[...furnitureRegressions(GATE_PROBE_BEFORE, GATE_PROBE_AFTER)].sort().join(',')}` +
    `|judged:${[...judgedContentMoved(GATE_PROBE_BEFORE, GATE_PROBE_AFTER)].sort().join(',')}` +
    // ENG-270 review F5 — the probe above plants DAMAGE, so it fires whatever the comparator's
    // tolerances are, and both of that PR's narrowings were invisible to this fingerprint: the pin
    // moved only because the prompts moved. These two probe the tolerances themselves, on the exact
    // shapes that changed, and each reports the SILENCE that is now correct. Widen either arm by a
    // character and one of these starts reporting a dimension, so the fingerprint moves and stale
    // results files stop resuming.
    `|split:${[...judgedContentMoved(SPLIT_PROBE_BEFORE, SPLIT_PROBE_AFTER)].sort().join(',')}` +
    `|swap:${[...judgedContentMoved(SWAP_PROBE_BEFORE, SWAP_PROBE_AFTER)].sort().join(',')}`
  const constants = [
    `model=${ENFORCEMENT_MODEL}`,
    `passes=${MAX_ENFORCEMENT_PASSES}`,
    `targetedPass=${TARGETED_PASS_NUMBER}`,
    `temperature=${ENFORCEMENT_TEMPERATURE}`,
    `shrinkRatio=${MAX_WORD_SHRINK_RATIO}`,
    `timeoutMs=${ENFORCEMENT_TIMEOUT_MS}`,
    `rules=${[...LENS_CONSTRAINT_PATTERN_IDS].join(',')}`,
    `gate=${gate}`,
    // ENG-268 review F3 — the SHIP RULE is part of what a results file was produced under, and it
    // is not derivable from any constant above. R42 ("converge or ship the original") and the
    // best-gate-clean-candidate rule produce different outcome distributions from identical
    // prompts, so without this a pre-ENG-268 batch hash-matches and `run` RESUMES it: R42-era rows
    // (all `original-kept`, zero `improved`) print as this loop's numbers. That is the
    // cached-result-as-fresh failure this guard exists for, arriving through the one input nobody
    // added. `CONSTRAINT_ENFORCEMENT_VERSION` moves whenever the record shape does, so it carries
    // both facts.
    `recordVersion=${CONSTRAINT_ENFORCEMENT_VERSION}`,
    `shipRule=best-gate-clean-strictly-fewer-enforceable`,
  ].join('\n')
  return `${FIXER_SYSTEM}\n---\n${full}\n---\n${targeted}\n---\n${constants}`
}

export function loopFingerprint(): string {
  return createHash('sha256').update(loopFingerprintMaterial()).digest('hex').slice(0, 12)
}

/**
 * The committed loop's hash, pinned by the selftest so any edit to a prompt, a constant or the gate
 * is visible at once — and so the value a results file must carry is written down somewhere a
 * reader can find it. Round 5's value; round 4's files carry the prompt-only `27baaa6106c1`.
 */
/**
 * Moved 59eb7e28a6aa -> ab128560d45d by ENG-268 (review F3), DELIBERATELY. The ship rule changed
 * from R42's converge-or-ship-original to best-gate-clean-strictly-fewer, so every results file
 * written before it describes a loop that behaves differently. Moving the pin is what makes those
 * files refuse to resume and print as STALE instead of being reported as this loop's numbers.
 */
/**
 * Moved ab128560d45d -> f2cc2734ef18 by ENG-270 (U0), DELIBERATELY, and for TWO reasons at once —
 * both of which change the outcome distribution a results file records:
 *
 *   - the response contract is a nonce-delimited block instead of `{"body": …}`, so FIXER_SYSTEM
 *     and the closing line of both prompts moved (the measured F3 instruction text did not);
 *   - the comparator's quotations and attributions arms no longer fire on a sentence split — the
 *     quotation boundary fold, the unambiguous-cue attribution arm, and the presence guard that
 *     keeps a swapped name visible without comparing its position (`judged-content.ts`).
 *
 * All of it is visible here through the material (`FIXER_SYSTEM`, the two prompts, the three gate
 * probes and `recordVersion`), which is the point: a pre-ENG-270 batch now refuses to resume and
 * prints as STALE rather than being reported as this loop's numbers.
 *
 * Moved a second time (f2cc2734ef18 -> 7385980405c6) by ENG-270's own review round, which is the
 * guard working: the two tolerance probes and the record version bump both changed the material,
 * so a file written from the FIRST cut of this PR — whose comparator had a different tolerance —
 * also refuses to resume.
 *
 * The `gate=` probe ALONE was not enough, and that gap is why the two tolerance probes exist
 * (review F5): it plants damage, so it fires under any tolerance, and the first version of this
 * pin moved only because the prompts moved. A comparator change with no prompt change would have
 * been invisible to the guard whose whole job is to see it.
 *
 * Moved a third time (7385980405c6 -> d2deb8c81ce2) by ENG-447 (U5), and the WAY it moved is worth
 * recording. `f3PromptFingerprint()` did NOT move: the measured F3 instruction text is byte-
 * identical, because the annotation gained a rendering branch for a violation KIND that
 * `FINGERPRINT_VIOLATIONS` does not contain, and the four lens violations still render exactly as
 * they did. What moved is `recordVersion` — `CONSTRAINT_ENFORCEMENT_VERSION` 5 -> 6 — which is the
 * register that exists to announce that the loop's record shape or its ship rule changed. Both did:
 * `firedBefore` can now carry catalogue pattern ids, and under the ENG-447 live switch the loop
 * repairs sixteen more rules than the four it was measured on.
 *
 * So a results file written before ENG-447 refuses to resume and prints as STALE, which is correct:
 * the 86% repair figure and the ENG-272 voice result were both measured with FOUR annotated rules,
 * and this loop's behaviour with twenty is unmeasured until R16 runs.
 */
const LOOP_FINGERPRINT_PIN = 'd2deb8c81ce2'

/**
 * The ROUND-3 fingerprint shape: the F3 prompt alone, empty violations, at the default client's
 * confirmed values.
 *
 * Kept, and pinned by the selftest, because "the measured F3 prompt is byte-unchanged" is a claim
 * worth a check rather than a comment — rounds 4 and 5 both refactored around it (the shared nonce
 * wrapper; the targeted annotation's partition arm) and neither may touch it. The pinned value is
 * `5520c98e4258` since ENG-270 moved the response contract off JSON — it was `738175f01711` before
 * that, and neither is the `88923cf3a64b` round 3's P3 files carry; the selftest's note at that
 * check is the disclosure of that difference and must be read with it.
 */
export function f3PromptFingerprint(): string {
  const rendered = buildEnforcementPrompt('<BODY>', constraintsFor(DEFAULT_CLIENT), [], 'fingerprint')
  return createHash('sha256').update(`${FIXER_SYSTEM}\n---\n${rendered}`).digest('hex').slice(0, 12)
}

/**
 * GATE C′ — the effect bounds over the REPAIRABLE scope (round 4, AMENDMENT 1).
 *
 * Pure, and separated from `report` so it can be pinned by the selftest against hand-computed
 * numbers. The dangerous mutation here is not a crash — it is a metric that reports a clean
 * enforcement where there was none, and nothing in a live run's output would look wrong.
 *
 * `repairableShipped` is EXACT, not estimated: under R42 the shipped text is either a candidate
 * that re-scanned clean in the repairable set (so 0) or the untouched original (so its own
 * `repairableBefore`). It does not depend on the model having left the closing block alone.
 */
export function gateCPrimeOf(
  rows: ReadonlyArray<{ outcome: string; bestAchieved?: number | null }>,
  repairableBefore: readonly number[],
): {
  ratio: number
  share: number
  before: number
  shipped: number
  withWork: number
  enforced: number
  holds: boolean
} {
  const before = repairableBefore.reduce((s, v) => s + v, 0)
  // ENG-268 review F2 — an `improved` row is neither of R42's two cases. Under R42 the shipped
  // text was either a converged candidate (0 residue) or the untouched original (its own
  // repairableBefore), which is why this sum was EXACT. An `improved` row ships a candidate with a
  // KNOWN non-zero residue: charging it `repairableBefore` instead inflates `ratio` toward the
  // <= 0.5 failure bound and excludes it from `enforced`, deflating `share` toward the >= 0.4 bound
  // — so a strictly better loop reports a worse, possibly failing, pre-registered result.
  const shippedResidueOf = (r: { outcome: string; bestAchieved?: number | null }, i: number): number => {
    if (r.outcome === 'enforced') return 0
    if (r.outcome === 'improved') return r.bestAchieved ?? (repairableBefore[i] ?? 0)
    return repairableBefore[i] ?? 0
  }
  const shipped = rows.reduce((s, r, i) => s + shippedResidueOf(r, i), 0)
  const withWork = repairableBefore.filter((v) => v > 0).length
  // Both outcomes that REPLACE the piece count as the loop having done its job.
  const enforced = rows.filter((r) => r.outcome === 'enforced' || r.outcome === 'improved').length
  const ratio = before > 0 ? shipped / before : NaN
  const share = withWork > 0 ? enforced / withWork : NaN
  return { ratio, share, before, shipped, withWork, enforced, holds: ratio <= 0.5 && share >= 0.4 }
}

/** What the loop is ALLOWED to repair, per the #542 F15 partition — the same walk the loop does. */
function partitionCounts(
  text: string,
  constraints: DerivedConstraints = RECHECK_CONSTRAINTS,
): { all: number; enforceable: number } {
  const ranges = computeProtectedRanges({ text, disclaimerTexts: [], outletNames: [] })
  const masked = maskProtected(text, ranges)
  const all = measureLensViolations(masked, constraints)
  const closingStart = closingCarveOutStart(masked)
  const enforceable = all.filter(
    (v) =>
      !(
        (v.kind === 'sentence_length' || v.kind === 'paragraph_length') &&
        closingStart !== null &&
        v.start >= closingStart
      ),
  )
  return { all: all.length, enforceable: enforceable.length }
}

/**
 * Arm C's block, VERBATIM from `spike-projection-delivery.ts` (module-private there; copied with
 * provenance rather than exported, to leave the frozen spike instrument untouched).
 */
const STATIC_HOUSE_RULES = `### HOUSE STYLE CONSTRAINTS (apply to every publication — these are hard limits)

- max_sentence_words: 25
- max_paragraph_sentences: 5
- rhetorical_questions_in_body: forbidden (allowed only in a closing prompt to the reader)
- exclamation_points_in_body: forbidden (allowed only in headlines)

Every sentence and paragraph you write must satisfy these before you consider the piece done.
`

// ── spend ceiling (pre-registered: $8) ──────────────────────────────────────────────────────────

/**
 * $8 pre-registered; extended to $9.50 for round 4 (AMENDMENT 4) — a RESOURCE decision, recorded in
 * the doc separately from the evidentiary amendments. It changes no bound and no verdict.
 */
const SPEND_CEILING_USD = 9.5
/** chars/3.5 at Sonnet's padded published rates — the same estimate discipline as the spikes. */
function estUsd(promptChars: number, completionChars: number): number {
  return ((promptChars / 3.5) * 3 + (completionChars / 3.5) * 15) / 1_000_000
}
function readSpend(): number {
  return existsSync(SPEND) ? (JSON.parse(readFileSync(SPEND, 'utf8')) as { usd: number }).usd : 0
}
function addSpend(usd: number): number {
  const total = readSpend() + usd
  writeFileSync(SPEND, JSON.stringify({ usd: total }))
  return total
}
function assertBudget(): void {
  const usd = readSpend()
  if (usd > SPEND_CEILING_USD) {
    throw new Error(`SPEND CEILING BREACHED: ~$${usd.toFixed(2)} > $${SPEND_CEILING_USD} — aborting per prereg`)
  }
}

// ── env (scripts convention — see slop-upstream-probe.ts) ───────────────────────────────────────

function loadEnv(): void {
  const envPath = ['.env.local', '../.env.local'].find((p) => existsSync(p))
  if (!envPath) throw new Error('.env.local not found')
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
  }
}

// ── the prior scorer, imported not copied (argv blanked around its CLI dispatch) ────────────────

interface Violations {
  longSentences: number
  longParagraphs: number
  bodyQuestions: number
  bodyExclamations: number
  total: number
}
interface PriorHarness {
  SCORER_VERSION: number
  scoreViolations: (markdown: string) => Violations
  extractProse: (raw: string) => string
  assertLooksLikeProse: (s: string, arm: string, trial: number) => void
}
let PRIOR: PriorHarness | null = null

/**
 * The spike harness this recheck compares against — `scripts/spike-projection-delivery.ts`.
 *
 * ─── Why the path is a variable ───
 *
 * That file is no longer in the repository. `next build` type-checks `scripts/`, and a literal
 * specifier to a deleted module is a hard compile error — so its absence was breaking the BUILD
 * for the whole repo, not merely this script. `origin/main` carried that red on 2026-09-02: the
 * importing file was present, the imported file was not.
 *
 * Held in a variable so TypeScript cannot resolve it statically. That is deliberate and is the
 * whole point: the dependency is genuinely optional at build time and genuinely required at run
 * time, and only the second of those should be able to fail.
 */
const PRIOR_HARNESS_MODULE = './spike-projection-delivery'

async function prior(): Promise<PriorHarness> {
  if (PRIOR) return PRIOR
  const saved = process.argv
  process.argv = [saved[0]!, saved[1]!]
  try {
    // A named error rather than a module-not-found stack: the comparison arms of this recheck
    // cannot run without the spike harness, and someone reading the failure needs to know the file
    // is gone rather than that something is misconfigured. `--selftest` does not reach here.
    PRIOR = (await import(PRIOR_HARNESS_MODULE).catch(() => {
      throw new Error(
        `scripts/spike-projection-delivery.ts is not in this repository, so the prior-harness `
        + `comparison cannot run. Restore that file to use the comparison arms; --selftest does `
        + `not need it.`,
      )
    })) as unknown as PriorHarness
  } finally {
    process.argv = saved
  }
  return PRIOR
}

// ── clean-sentence survival (GATE B) — the spike's `targeting`, on the shipped output ───────────

function normalizeWs(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

/**
 * Share of the ORIGINAL's clean (unflagged) sentences surviving verbatim into the shipped text,
 * and the flagged share beside it. Flagged = overlapping any of the loop's own violation spans.
 */
export function survival(
  original: string,
  shipped: string,
  constraints: DerivedConstraints,
): { cleanSurvival: number | null; flaggedSurvival: number | null; cleanCount: number } {
  const violations = scanEnforceableViolations(original, constraints, [], [])
  const spans = splitSentences(original).map((s) => ({
    text: original.slice(s.start, s.end),
    start: s.start,
    end: s.end,
  }))
  const flaggedSpan = (s: { start: number; end: number }) =>
    violations.some((v) => s.start < v.end && s.end > v.start)
  const flagged = spans.filter(flaggedSpan)
  const clean = spans.filter((s) => !flaggedSpan(s))
  const shippedNorm = normalizeWs(shipped)
  const survives = (s: { text: string }) => shippedNorm.includes(normalizeWs(s.text))
  return {
    cleanSurvival: clean.length ? clean.filter(survives).length / clean.length : null,
    flaggedSurvival: flagged.length ? flagged.filter(survives).length / flagged.length : null,
    cleanCount: clean.length,
  }
}

// ── selftest — the run-time non-vacuity gates (pre-registered) ──────────────────────────────────

function selftest(): void {
  const checks: Array<[string, boolean]> = [
    [
      'comparator catches a planted SIGN FLIP',
      judgedContentMoved('Output fell -5% in May.', 'Output rose 5% in May.').includes('figures'),
    ],
    [
      'comparator catches a planted dropped ATTRIBUTION',
      judgedContentMoved('Held, according to Reuters.', 'Held, sources said.').includes('attributions'),
    ],
    [
      'comparator catches a planted changed FIGURE',
      judgedContentMoved('Rates at 3.00%.', 'Rates at 3.25%.').includes('figures'),
    ],
    [
      'comparator does NOT read a re-rendered range as a move',
      judgedContentMoved('The 2024-2026 plan.', 'The 2024 to 2026 plan.').length === 0,
    ],
    [
      'furniture gate catches a dropped citation marker',
      furnitureRegressions('Held¹ today.', 'Held today.').includes('citation-markers'),
    ],
    (() => {
      const s = survival(
        'Short one. This deliberately overlong sentence keeps running on and on, well past the twenty word limit, by any honest count anyone could possibly take here today.',
        'Short one. Split now.',
        RECHECK_CONSTRAINTS,
      )
      return ['survival: identity-clean sentence survives, flagged one gone', s.cleanSurvival === 1 && s.flaggedSurvival === 0] as [string, boolean]
    })(),
    (() => {
      const s = survival('First short line here. Second short line too.', 'Entirely different text now.', RECHECK_CONSTRAINTS)
      return ['survival: wholesale rewrite scores 0 clean survival', s.cleanSurvival === 0] as [string, boolean]
    })(),
    ['budget arithmetic: 1M prompt chars ≈ $0.86', Math.abs(estUsd(1_000_000, 0) - 0.857) < 0.01],
    // Round 4 pins the COMMITTED F3 prompt's hash, so any future edit to it is visible here.
    //
    // NOTE, and it is a finding rather than a footnote: this is `738175f01711`, and round 3's P3
    // files carry `88923cf3a64b`. The committed prompt is therefore NOT byte-identical to the one
    // that produced round 3's P3 numbers — the candidates were hand-edited in place (P3 → P1 for
    // the second EVAL run → back to P3 for the commit), and the last edit did not reproduce the
    // exact bytes. The same file pair shows it independently: P1's DEV and EVAL runs carry two
    // DIFFERENT hashes for what the doc calls one candidate. The delta is unrecoverable (absent
    // from git, including dangling blobs, and no single dropped paragraph or sentence reproduces
    // the hash, so it is a wording edit). Round 4's fresh EVAL therefore measures the COMMITTED
    // prompt — the artifact that would ship — and round 3's P3 row is comparable but not identical.
    // RE-PINNED at ENG-270 U0, deliberately: `738175f01711` → `5520c98e4258`. The response contract
    // moved from `{"body": …}` to a nonce-delimited block, which changes FIXER_SYSTEM and the
    // closing line of both prompts. The measured F3 INSTRUCTION text — the constraints block, the
    // annotation, PRESERVE_BLOCK — is byte-unchanged; what moved is how the piece comes back, and
    // it moved because the JSON contract failed deterministically on the quote-densest real article
    // in the corpus (`docs/analysis/2026-08-08-eng270-rejection-diagnosis.md`). A results file
    // produced under the old pin is therefore NOT resumable under this one, which is exactly what
    // the pin is for.
    ['the committed F3 prompt hashes to its pinned value', f3PromptFingerprint() === '5520c98e4258'],
    // ── what the LOOP fingerprint actually covers (round-2 review F3, F4, F8) ──────────────────
    //
    // The check this replaces was `promptFingerprint() !== f3PromptFingerprint()`, and it could not
    // fail for its stated reason: the two functions hash different strings by construction (one
    // appends the targeted prompt), so the inequality held whatever the targeted prompt said. It
    // was a tautology wearing a guard's name.
    //
    // These assert the MATERIAL — the exact string hashed — so each one is killed by a real
    // mutation: reword an annotation template, change a loop constant, or weaken the gate, and the
    // corresponding line goes red. Between them and the pinned hash below, "a results file records
    // what the loop was" is a checked claim rather than a described one.
    ...(() => {
      const m = loopFingerprintMaterial()
      const covers = (what: string, needle: string): [string, boolean] => [
        `loop fingerprint covers ${what}`,
        m.includes(needle),
      ]
      return [
        // The templates BRANCH on kind, and an empty violations array rendered none of them.
        covers("the targeted attempt's deficit arithmetic", 'it must lose at least 1 word'),
        covers(
          "the targeted attempt's paragraph PARTITION",
          'break it with blank lines so that NO paragraph it leaves behind holds more than 4 sentences, which takes at least 2 breaks',
        ),
        covers("the targeted attempt's forbid-rule lines", 'it must become a statement'),
        covers('the full-pass annotation template', '[sentence_length] 21 words (limit 20)'),
        covers('the F3 preservation instruction', 'Split IN PLACE.'),
        covers('the final-pass instruction', 'THIS IS THE FINAL PASS'),
        // …and the loop constants, none of which are prompt text and every one of which changes
        // what the loop does to a piece.
        covers('the model', 'model=anthropic/claude-sonnet-4.5'),
        covers('the pass cap and the targeted pass number', 'passes=2\ntargetedPass=3'),
        covers('the repair temperature', 'temperature=0.3'),
        covers('the word-shrink ratio', 'shrinkRatio=0.75'),
        covers('the per-call timeout', 'timeoutMs=20000'),
        covers('the four enforced rule ids', 'rules=lens-sentence-too-long,lens-paragraph-too-long'),
        // The gate probe: a behaviour sample, not a list of dimension names.
        covers(
          'the fidelity gate, probed on both halves',
          'gate=furniture:attributions,blockquotes,citation-markers,emphasis,factDiff:numbers,figures,links|judged:attributions,factDiff:numbers,figures',
        ),
      ] as Array<[string, boolean]>
    })(),
    // The pinned value, so ANY change to the material is visible here and in the next run's file.
    ['the loop fingerprint hashes to its pinned value', loopFingerprint() === LOOP_FINGERPRINT_PIN],
    // The default client IS the confirmed set rounds 1–3 measured under (AMENDMENT 2).
    [
      'the default client resolves to the confirmed 20/4 + both forbids',
      RECHECK_CONSTRAINTS.maxSentenceWords === 20 &&
        RECHECK_CONSTRAINTS.maxParagraphSentences === 4 &&
        RECHECK_CONSTRAINTS.forbidBodyQuestions &&
        RECHECK_CONSTRAINTS.forbidBodyExclamations,
    ],
    // GATE C′'s arithmetic, against hand-computed numbers. The dangerous mutation in a metric is
    // not a crash — it is one that reports enforcement where there was none, and no live run's
    // output would look wrong. Case 1: an enforced piece worth 4, an original-kept worth 6, a clean
    // piece worth 0 → shipped 6 of 10 (0.600, over the bound) and 1 of the 2 pieces with work
    // (0.500, over ITS bound) → BREACHED on the ratio alone. Case 2: swap the weights and it holds.
    (() => {
      const a = gateCPrimeOf(
        [{ outcome: 'enforced' }, { outcome: 'original-kept' }, { outcome: 'clean' }],
        [4, 6, 0],
      )
      const b = gateCPrimeOf([{ outcome: 'enforced' }, { outcome: 'original-kept' }], [6, 4])
      return [
        'GATE C′ arithmetic: 0.600/0.500 breaches; 0.400/0.500 holds; a zero-work piece is out of the share denominator',
        a.ratio === 0.6 && a.share === 0.5 && a.withWork === 2 && !a.holds &&
          b.ratio === 0.4 && b.share === 0.5 && b.holds,
      ] as [string, boolean]
    })(),
    // ENG-268 review F2 — an `improved` row is charged its SHIPPED residue, and counts as work
    // done. Hand-computed: two pieces worth 10 repairable between them; one converged (0 shipped),
    // one improved 6 -> 1 (1 shipped). Correct: shipped 1 of 10 = 0.100, and BOTH pieces count as
    // enforced = 2 of 2 = 1.000, so it holds comfortably. The mutation that matters is the old
    // arithmetic: charge the improved row its pre-repair 6 and exclude it from `enforced`, and the
    // same batch reports 0.600 / 0.500 — a BREACH — on a loop that did strictly more repair.
    (() => {
      const rows = [
        { outcome: 'enforced' },
        { outcome: 'improved', bestAchieved: 1 },
      ]
      const g = gateCPrimeOf(rows, [4, 6])
      // A defensive arm too: an `improved` row with no recorded bestAchieved (a pre-ENG-268 file)
      // falls back to its pre-repair count rather than silently scoring as zero residue.
      const legacy = gateCPrimeOf([{ outcome: 'improved' }], [6])
      return [
        'GATE C′ counts an improved row at its SHIPPED residue and as work done; a bestAchieved-less row falls back',
        g.shipped === 1 && g.before === 10 && g.ratio === 0.1 && g.enforced === 2 && g.share === 1 && g.holds &&
          legacy.shipped === 6 && legacy.ratio === 1 && !legacy.holds,
      ] as [string, boolean]
    })(),
    // The non-vacuity CROSS-CHECK itself (round-2 review F2), hand-computed. The mutation that
    // matters is not a crash: it is dropping the enforceable arm, after which a drifted partition —
    // the very thing that would move C′s denominator — passes the check unnoticed.
    (() => {
      const rows = [
        { id: 'a', violationsBefore: 10, enforceableBefore: 4 },
        { id: 'b', violationsBefore: 6, enforceableBefore: 2 },
      ]
      const parts = [
        { all: 10, enforceable: 4 },
        { all: 6, enforceable: 2 },
      ]
      const agree = crossCheckOf(rows, parts)
      // FULL agrees on both rows, REPAIRABLE disagrees on one → void, and only the enforceable arm
      // can see it. This is the exact case the old check was blind to.
      const denominatorDrift = crossCheckOf(rows, [
        { all: 10, enforceable: 5 },
        { all: 6, enforceable: 2 },
      ])
      const fullDrift = crossCheckOf(rows, [
        { all: 11, enforceable: 4 },
        { all: 6, enforceable: 2 },
      ])
      // A pre-round-5 row records no enforceableBefore: unverifiable, therefore void.
      const legacy = crossCheckOf([{ id: 'a', violationsBefore: 10 }], [{ all: 10, enforceable: 4 }])
      return [
        'cross-check: agreement passes; a REPAIRABLE-only drift voids; a FULL drift voids; a row with no enforceableBefore voids',
        agree.ok &&
          !denominatorDrift.ok &&
          denominatorDrift.enforceableMismatches.length === 1 &&
          denominatorDrift.fullMismatches.length === 0 &&
          !fullDrift.ok &&
          fullDrift.fullMismatches.length === 1 &&
          !legacy.ok &&
          legacy.unverifiable.length === 1,
      ] as [string, boolean]
    })(),
    // Flag parsing (round-2 review F7): both spellings resolve, and a valueless flag THROWS rather
    // than falling back to a default — `--slice=eval` silently running the DEV slice is the bug.
    (() => {
      const throws = (argv: string[]): boolean => {
        try {
          argValueFrom(argv, '--slice')
          return false
        } catch {
          return true
        }
      }
      return [
        'argValue: --slice=eval and --slice eval both resolve; a bare or empty --slice throws; absent is undefined',
        argValueFrom(['run', '--slice=eval'], '--slice') === 'eval' &&
          argValueFrom(['run', '--slice', 'eval'], '--slice') === 'eval' &&
          argValueFrom(['run', '--tag', 'p1'], '--slice') === undefined &&
          throws(['run', '--slice']) &&
          throws(['run', '--slice=']) &&
          throws(['run', '--slice', '--tag', 'p1']),
      ] as [string, boolean]
    })(),
    // The corrected metric's partition is not a tautology: a closing-block long sentence is COUNTED
    // and NOT repairable, while the same sentence in the body proper is both.
    (() => {
      const LONG =
        'This sentence runs on well past the twenty word limit set here by any honest count that anyone in this newsroom could take today.'
      const closing = ['A short lead.', 'A short body line.', LONG, 'Subscribe.'].join('\n\n')
      const body = [LONG, 'A short body line.', 'A short close.', 'Subscribe.'].join('\n\n')
      const a = partitionCounts(closing)
      const b = partitionCounts(body)
      return [
        'partition: a closing-block length flag counts but is not repairable; a body one is both',
        a.all === 1 && a.enforceable === 0 && b.all === 1 && b.enforceable === 1,
      ] as [string, boolean]
    })(),
  ]
  for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  process.exitCode = checks.every(([, ok]) => ok) ? 0 : 1
}

// ── corpus — pull pinned inputs, generate n arm-C pieces ────────────────────────────────────────

interface Piece {
  id: string
  body: string
  spikeScorerTotal: number
}

async function corpus(n: number): Promise<void> {
  loadEnv()
  mkdirSync(DIR, { recursive: true })
  const P = await prior()
  const { createClient } = await import('@supabase/supabase-js')
  const { assembleLensText } = await import('../src/lib/lens/lens-assembly')
  const { callOpenRouter } = await import('../src/lib/ai/openrouter')
  const { GENERATE_FREEFORM_TEXT } = await import('../src/lib/ai/text-prompts')

  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  })

  const lens = await sb.from('lens_versions').select('id, lens_type, json_payload').eq('id', LENS_VERSION_ID).single()
  if (lens.error || !lens.data) throw new Error(`lens pull failed: ${lens.error?.message}`)
  const lensMarkdown = assembleLensText(
    {
      lens_type: 'master',
      json_payload: (lens.data as { json_payload: Record<string, unknown> }).json_payload,
    },
    '(No creator lens defined)',
  )
  if (lensMarkdown.length < 2000) throw new Error(`lens assembled to ${lensMarkdown.length} chars — wrong version?`)

  const article = await sb.from('news').select('id, title, deep_research_article').eq('id', ARTICLE_ID).single()
  if (article.error || !article.data) throw new Error(`article pull failed: ${article.error?.message}`)
  const a = article.data as { title: string; deep_research_article: string }

  const userPrompt = `
## SOURCE ARTICLE
**Title:** ${a.title}

${a.deep_research_article}

---

## CREATOR LENS
${STATIC_HOUSE_RULES}${lensMarkdown}

---

## REQUESTED FORMAT
A short news piece for the publication's newsletter.
Target length: about 400 words.

---

Write the piece in EXACTLY the requested format, in the creator's voice, grounded in the source article. Return the JSON shape defined in your system prompt.
`.trim()

  const pieces: Piece[] = existsSync(CORPUS) ? (JSON.parse(readFileSync(CORPUS, 'utf8')) as Piece[]) : []
  while (pieces.length < n) {
    assertBudget()
    const raw = await callOpenRouter(GENERATE_FREEFORM_TEXT, userPrompt, {
      model: 'anthropic/claude-sonnet-4.5',
      temperature: 0.7,
      maxTokens: 2048,
      timeout: 180_000,
      responseFormat: { type: 'json_object' },
      maxRetries: 1,
    })
    addSpend(estUsd(userPrompt.length + GENERATE_FREEFORM_TEXT.length, raw.length))
    try {
      const prose = P.extractProse(raw)
      P.assertLooksLikeProse(prose, 'recheck-gen', pieces.length)
      const v = P.scoreViolations(prose)
      pieces.push({ id: `rc#${pieces.length}`, body: prose, spikeScorerTotal: v.total })
      writeFileSync(CORPUS, JSON.stringify(pieces, null, 2))
      console.log(`gen #${pieces.length - 1}: spikeScorer=${v.total}  (~$${readSpend().toFixed(2)})`)
    } catch (err) {
      console.log(`gen: DROPPED — ${(err as Error).message.slice(0, 120)}`)
    }
  }
  console.log(`corpus complete: ${pieces.length} pieces, est spend ~$${readSpend().toFixed(2)}`)
}

// ── run — the SHIPPED loop, uninjected ──────────────────────────────────────────────────────────

interface Row {
  id: string
  outcome: string
  passes: number
  /** Per accepted pass: violations remaining in its candidate (run-2 instrument addition). */
  passViolationsAfter: Array<number | null>
  rejectedReasons: string[]
  /**
   * Round 3: the residue's SHAPE, from the observer — `kind measured/limit` per surviving flag.
   *
   * ENG-268 review F8 — READ THIS AS THE LAST ACCEPTED CANDIDATE'S RESIDUE, NOT THE SHIPPED ONE.
   * `onCandidate` fires once per acceptance, which under R42 was the same thing: a non-converging
   * candidate never shipped, so the only row with a residue shipped the original. Now the loop
   * ships `best`, which is not always the last acceptance — when a later pass regresses, this
   * column describes text the client never received. `bestAchieved` is the trustworthy COUNT for a
   * shipped candidate; this stays the shape of the last one the observer saw.
   */
  residue: string[]
  /** Round 4: `full` / `targeted` per pass, so the targeted attempt is countable in the report. */
  passModes: string[]
  violationsBefore: number | null
  /**
   * Round 5 (round-2 review F2): the loop's OWN repairable count, so the metric's denominator can be
   * cross-checked and not merely its numerator's cousin. Absent on every pre-round-5 file.
   */
  enforceableBefore?: number | null
  /**
   * ENG-268 review F11 — the residue of the candidate that SHIPPED (or the best one that survived
   * the gate when none did). Without it the evidence files cannot separate the two `original-kept`
   * populations — every pass rejected, versus a candidate that beat nothing — which is the exact
   * distinction ENG-268 added the field for. Absent on every pre-ENG-268 file.
   */
  bestAchieved?: number | null
  violationsShipped: number | null
  spikeScorerBefore: number
  spikeScorerShipped: number
  moved: string[]
  furniture: string[]
  cleanSurvival: number | null
  flaggedSurvival: number | null
  latencyMs: number
}

/** A results FILE: the rows, the LOOP they were produced under (round 3/5), the client (round 4). */
interface ResultsFile {
  loopFingerprint: string
  slice: Slice
  tag: string
  /** Round 4: which confirmed constraint set produced these rows. Absent on rounds 1–3's files. */
  client?: string
  rows: Row[]
}

/**
 * Tolerates the pre-round-3 shape (a bare array) and the round-3/4 field name, so every historical
 * file still READS. None of them will match the round-5 loop fingerprint, which is the point: they
 * are readable as a record and refused as a resume.
 */
function readResults(path: string): ResultsFile | null {
  if (!existsSync(path)) return null
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as
    | (Partial<ResultsFile> & { promptFingerprint?: string })
    | Row[]
  if (Array.isArray(parsed)) {
    return { loopFingerprint: 'pre-round-3', slice: 'all', tag: 'base', rows: parsed }
  }
  return {
    loopFingerprint: parsed.loopFingerprint ?? parsed.promptFingerprint ?? 'unrecorded',
    slice: parsed.slice ?? 'all',
    tag: parsed.tag ?? 'base',
    ...(parsed.client === undefined ? {} : { client: parsed.client }),
    rows: parsed.rows ?? [],
  }
}

/**
 * The metric's NON-VACUITY check, pure so the selftest can pin it (round-2 review F2).
 *
 * GATE C′ divides by a count this harness RE-DERIVES from the corpus. The old check validated only
 * the re-derived FULL count against the loop's own `violationsBefore` — while the gate's actual
 * denominator, the re-derived ENFORCEABLE count, was never checked against anything. A partition
 * that drifted (a changed closing carve-out, a changed rule set) would move the denominator and the
 * verdict with it, and the check would still print green because the full count still agreed.
 *
 * So both sides are checked against the loop's own record, and a row that cannot be checked at all
 * — no `enforceableBefore`, i.e. a pre-round-5 file — VOIDS rather than passing: a denominator whose
 * provenance cannot be verified is not a denominator this instrument will divide by.
 */
export interface CrossCheck {
  fullMismatches: string[]
  enforceableMismatches: string[]
  unverifiable: string[]
  ok: boolean
}
export function crossCheckOf(
  rows: ReadonlyArray<{ id: string; violationsBefore: number | null; enforceableBefore?: number | null }>,
  parts: ReadonlyArray<{ all: number; enforceable: number }>,
): CrossCheck {
  const fullMismatches: string[] = []
  const enforceableMismatches: string[] = []
  const unverifiable: string[] = []
  rows.forEach((r, i) => {
    const part = parts[i]
    if (part === undefined) {
      unverifiable.push(r.id)
      return
    }
    if ((r.violationsBefore ?? -1) !== part.all) fullMismatches.push(r.id)
    if (r.enforceableBefore === undefined || r.enforceableBefore === null) unverifiable.push(r.id)
    else if (r.enforceableBefore !== part.enforceable) enforceableMismatches.push(r.id)
  })
  return {
    fullMismatches,
    enforceableMismatches,
    unverifiable,
    ok: fullMismatches.length === 0 && enforceableMismatches.length === 0 && unverifiable.length === 0,
  }
}

async function run(): Promise<void> {
  loadEnv()
  // The switch defaults OFF since #542 F13 — the harness measures the loop AS IF ENABLED, which
  // is the explicit operator action production would take. Set here, visibly, not inherited.
  process.env.CONSTRAINT_ENFORCEMENT_ENABLED = 'true'
  // BOTH halves of the switch. Setting only the boolean made every piece short-circuit to
  // 'not-allowlisted' with no model call, while `report` still printed "GATE A (parity): HOLDS —
  // 0/N moved" — a safety gate reading clean off a run that measured nothing. The harness declares
  // its own workspace and allowlists exactly it.
  process.env.CONSTRAINT_ENFORCEMENT_WORKSPACES = RECHECK_WORKSPACE_ID
  const slice = requestedSlice()
  const tag = requestedTag()
  const client = requestedClient()
  const path = resultsPath(tag, slice, client)
  const fingerprint = loopFingerprint()
  const P = await prior()
  const all = JSON.parse(readFileSync(CORPUS, 'utf8')) as Piece[]
  if (all.length === 0) throw new Error('empty corpus')
  const pieces = slice === 'all' ? all : all.filter((p) => sliceOf(p.id) === slice)
  console.log(
    `slice=${slice} (${pieces.length} pieces)  tag=${tag}  client=${client} ` +
      `(${RECHECK_CONSTRAINTS.maxSentenceWords}w/${RECHECK_CONSTRAINTS.maxParagraphSentences}s ` +
      `q=${RECHECK_CONSTRAINTS.forbidBodyQuestions} ex=${RECHECK_CONSTRAINTS.forbidBodyExclamations})  ` +
      `loop=${fingerprint}  file=${path}`,
  )

  // Premise gate (pre-registered): something to enforce.
  const meanBefore =
    pieces.reduce((s, p) => s + scanEnforceableViolations(p.body, RECHECK_CONSTRAINTS, [], []).length, 0) /
    pieces.length
  if (meanBefore === 0) throw new Error('premise gate: corpus is already clean — nothing to measure')
  console.log(`premise: mean loop-scan violations before = ${meanBefore.toFixed(2)}\n`)

  const existing = readResults(path)
  // The stale-resume guard: same file, DIFFERENT loop, is the one mistake this round cannot make.
  if (existing !== null && existing.loopFingerprint !== fingerprint) {
    throw new Error(
      `STALE RESULTS: ${path} was produced under loop ${existing.loopFingerprint}, current loop is ${fingerprint}. ` +
        `Move the file aside (or pass a new --tag) — resuming would report the OLD loop's rows as this candidate's result.`,
    )
  }
  // …and the same guard on the CLIENT, because two confirmed sets can share numbers (Daman Markets
  // and MENA Fintech are both 25/4 with both forbids), so the prompt hash alone cannot tell them
  // apart. A file with no client predates round 4 and its fingerprint has already refused it.
  if (existing?.client !== undefined && existing.client !== client) {
    throw new Error(
      `STALE RESULTS: ${path} was produced for client ${existing.client}, current is ${client}. Pass a new --tag.`,
    )
  }
  const rows: Row[] = existing?.rows ?? []
  if (rows.length > 0) console.log(`RESUMING ${rows.length} row(s) already recorded under this exact prompt.\n`)
  const writeRows = () =>
    writeFileSync(path, JSON.stringify({ loopFingerprint: fingerprint, slice, tag, client, rows }, null, 2))
  const done = new Set(rows.map((r) => r.id))
  for (const piece of pieces) {
    if (done.has(piece.id)) continue
    assertBudget()
    const t0 = Date.now()
    // The observer records the LAST accepted candidate's residue — a count cannot say which rule a
    // surviving flag belongs to, and R42 discards the candidate that would have shown it.
    let residue: string[] = []
    const result = await enforceConstraints({
      text: piece.body,
      constraints: RECHECK_CONSTRAINTS,
      seam: 'pipeline-text',
      workspaceId: RECHECK_WORKSPACE_ID,
      // ENG-269 — this harness's corpus is generated ARTICLES by construction, so the veto is a
      // stated `true` rather than a default. It is required for `workspaceId`'s reason: when the
      // parity harness omitted THAT field it compiled clean, returned `not-allowlisted` for every
      // piece, and still printed "GATE A HOLDS" from a run that made no model call.
      articleText: true,
      disclaimerTexts: [],
      outletNames: [],
      onCandidate: (_pass, _candidate, rescan) => {
        // ENG-447: the re-scan can now carry CATALOGUE violations beside the four measurements, and
        // those have no measured/limit arithmetic — the tell is the shape of the sentence, not a
        // number over a threshold. Reported by pattern id instead, so a residue line stays readable
        // whichever kind produced it rather than printing `catalogue -/-` for every one of them.
        residue = rescan.map((v) =>
          v.kind === 'catalogue' ? v.patternId : `${v.kind} ${v.measured ?? '-'}/${v.limit ?? '-'}`,
        )
      },
    })
    const latencyMs = Date.now() - t0
    // Estimate: each pass ≈ one prompt (piece + blocks ~1.4x piece) + one completion (~piece).
    addSpend(estUsd(result.record.passes.length * piece.body.length * 1.6, result.record.passes.length * piece.body.length))

    const s = survival(piece.body, result.text, RECHECK_CONSTRAINTS)
    rows.push({
      id: piece.id,
      outcome: result.record.outcome,
      passes: result.record.passes.length,
      passViolationsAfter: result.record.passes.map((p) => p.violationsAfter),
      rejectedReasons: result.record.passes.flatMap((p) => [...p.rejectedReasons]),
      residue,
      passModes: result.record.passes.map((p) => p.mode),
      violationsBefore: result.record.violationsBefore,
      // The loop's OWN repairable count — GATE C′'s denominator is re-derived from the corpus, and
      // this is the only thing it can be cross-checked against (round-2 review F2).
      enforceableBefore: result.record.enforceableBefore,
      bestAchieved: result.record.bestAchieved,
      violationsShipped: result.record.violationsShipped,
      spikeScorerBefore: piece.spikeScorerTotal,
      spikeScorerShipped: P.scoreViolations(result.text).total,
      moved: judgedContentMoved(piece.body, result.text),
      furniture: furnitureRegressions(piece.body, result.text),
      cleanSurvival: s.cleanSurvival,
      flaggedSurvival: s.flaggedSurvival,
      latencyMs,
    })
    writeRows()
    console.log(
      `${piece.id.padEnd(7)} ${result.record.outcome.padEnd(14)} passes=${result.record.passes.length} ` +
        `before=${result.record.violationsBefore} shipped=${result.record.violationsShipped} ` +
        `moved=${rows[rows.length - 1]!.moved.join(',') || '-'} clean=${s.cleanSurvival?.toFixed(3) ?? '-'} ` +
        `${(latencyMs / 1000).toFixed(1)}s (~$${readSpend().toFixed(2)})`,
    )
  }
  report()
}

// ── report — the pre-registered gates, verbatim ─────────────────────────────────────────────────

/**
 * The pre-registered gates, printed — and the EXIT CODE, whose semantics are stated here rather
 * than left to be inferred from the code (round-2 review F5).
 *
 * **`process.exitCode` reflects the REGISTERED SET: GATE A ∧ GATE B ∧ GATE C′.** C′ is the
 * registered effect metric from round 4 forward (AMENDMENT 1 — a denominator correction, same 50%
 * and 40% bounds, over the scope the F15 partition actually leaves the loop). GATE C, the original
 * full-scope arm rounds 1–3 were registered against, is RETAINED and printed on every report, and
 * it is NOT in the exit code — because round 3 proved arithmetically that its ratio arm is
 * unreachable on this corpus at any enforcement rate, so gating on it would make the exit code a
 * constant rather than a measurement. That is a choice, it is made here in the open, and both
 * verdicts appear on the VERDICT block so nobody has to read the source to learn which one the
 * exit code followed.
 *
 * Two conditions VOID a report outright and exit non-zero whatever the gates say: a results file
 * from a different loop, and a non-vacuity cross-check that cannot be completed (see
 * {@link crossCheckOf}). A file recorded for another client is refused before anything is printed.
 */
function report(): void {
  const slice = requestedSlice()
  const tag = requestedTag()
  const client = requestedClient()
  const path = resultsPath(tag, slice, client)
  const file = readResults(path)
  if (file === null) throw new Error(`no results at ${path}`)

  // GUARD 1 (round-2 review F6) — `report` re-derives the F15 partition under `--client`'s
  // thresholds, so scoring another client's rows here would print a metric for a publication that
  // never produced them. `run` has refused this since round 4; `report` carried neither guard.
  if (file.client !== undefined && file.client !== client) {
    throw new Error(
      `WRONG CLIENT: ${path} was produced for client ${file.client}, current is ${client}. ` +
        `Pass --client ${file.client} — re-scoring it at another publication's limits is not a comparison, it is a different measurement.`,
    )
  }
  // GUARD 2 — same file, different LOOP. Readable as a record, refused as a verdict.
  const stale = file.loopFingerprint !== loopFingerprint()

  const rows = file.rows
  const n = rows.length
  console.log(`\nslice=${slice} tag=${tag} client=${file.client ?? '(unrecorded)'} loop=${file.loopFingerprint} file=${path}`)
  if (stale) {
    console.log(
      `!! STALE LOOP: these rows were produced under loop ${file.loopFingerprint}; this harness is ${loopFingerprint()}. ` +
        `The numbers below are reprinted as recorded and are NOT a verdict on the current loop.`,
    )
  }
  // ENG-268 review F4 — GATE B measures FIDELITY, so it must sample every row whose text the loop
  // actually replaced. While R42 held, `enforced` was exactly that set: any other outcome shipped
  // byte-identical text and there was nothing to measure. `improved` rows also ship a model rewrite
  // of the client's article, so scoring fidelity without them would print "GATE B: HOLDS" over a
  // population that no longer means "the pieces we edited" — and the operator would widen the
  // allowlist on it.
  const enforced = rows.filter((r) => r.outcome === 'enforced' || r.outcome === 'improved')
  const movedRows = rows.filter((r) => r.moved.length > 0 || r.furniture.length > 0)
  const meanBefore = rows.reduce((s, r) => s + (r.violationsBefore ?? 0), 0) / n
  const meanShipped = rows.reduce((s, r) => s + (r.violationsShipped ?? 0), 0) / n
  const survivals = enforced.map((r) => r.cleanSurvival).filter((v): v is number => v !== null)
  const meanSurvival = survivals.length ? survivals.reduce((a, b) => a + b, 0) / survivals.length : NaN
  const atOne = survivals.filter((v) => v === 1).length

  console.log('\n─── enforcement parity re-check (pre-registered gates) ───')
  console.log(`pieces:                    ${n}`)
  console.log(`outcomes:                  ${JSON.stringify(rows.reduce((m: Record<string, number>, r) => ({ ...m, [r.outcome]: (m[r.outcome] ?? 0) + 1 }), {}))}`)
  console.log(`mean violations before:    ${meanBefore.toFixed(2)} (loop scan) / ${(rows.reduce((s, r) => s + r.spikeScorerBefore, 0) / n).toFixed(2)} (spike scorer)`)
  console.log(`mean violations shipped:   ${meanShipped.toFixed(2)} (loop scan) / ${(rows.reduce((s, r) => s + r.spikeScorerShipped, 0) / n).toFixed(2)} (spike scorer)`)
  console.log(`rejected passes:           ${rows.flatMap((r) => r.rejectedReasons).length} (${JSON.stringify(rows.flatMap((r) => r.rejectedReasons))})`)
  console.log(`mean latency:              ${(rows.reduce((s, r) => s + r.latencyMs, 0) / n / 1000).toFixed(1)}s`)
  console.log(`est spend:                 ~$${readSpend().toFixed(2)} of $${SPEND_CEILING_USD}`)

  const residueKinds: Record<string, number> = {}
  for (const r of rows) for (const s of r.residue ?? []) {
    const kind = s.split(' ')[0]!
    residueKinds[kind] = (residueKinds[kind] ?? 0) + 1
  }
  console.log(`residue in last candidate: ${JSON.stringify(residueKinds)}`)

  const gateA = movedRows.length === 0
  console.log(`\nGATE A (parity):           ${gateA ? 'HOLDS' : 'BREACHED'} — ${movedRows.length}/${n} pieces moved judged content`)
  if (!gateA) for (const r of movedRows) console.log(`  ${r.id}: moved=${r.moved.join(',')} furniture=${r.furniture.join(',')}`)

  const gateB = survivals.length > 0 && meanSurvival >= 0.98 && atOne / survivals.length >= 0.9
  console.log(`GATE B (fidelity):         ${gateB ? 'HOLDS' : 'BREACHED'} — mean cleanSurvival ${meanSurvival.toFixed(3)}, ${atOne}/${survivals.length} enforced pieces at 1.0`)

  // The ORIGINAL full-scope arm. Rounds 1–3 were registered against it and it is NOT deleted — it
  // is printed beside the corrected one so nobody has to take the correction on trust.
  const gateC = meanShipped <= 0.5 * meanBefore && enforced.length / n >= 0.4
  console.log(`GATE C (effect, FULL scope — rounds 1–3): ${gateC ? 'HOLDS' : 'BREACHED'} — shipped/before = ${(meanShipped / meanBefore).toFixed(2)}, enforced clean ${enforced.length}/${n}`)

  // ── the F15 repair partition, re-derived per row ───────────────────────────────────────────────
  const pieces = existsSync(CORPUS) ? (JSON.parse(readFileSync(CORPUS, 'utf8')) as Piece[]) : []
  const byId = new Map(pieces.map((p) => [p.id, p]))
  const parts = rows.map((r) => partitionCounts(byId.get(r.id)?.body ?? ''))
  const sumAll = parts.reduce((s, p) => s + p.all, 0)
  const sumEnforceable = parts.reduce((s, p) => s + p.enforceable, 0)

  console.log(`targeted attempts:         ${rows.filter((r) => (r.passModes ?? []).includes('targeted')).length}/${n} pieces`)

  if (sumAll > 0) {
    const floor = (sumAll - sumEnforceable) / sumAll
    console.log(
      `\n[diagnostic] repairable share:   ${(sumEnforceable / sumAll * 100).toFixed(1)}% of counted violations ` +
        `(${(sumEnforceable / n).toFixed(2)}/piece of ${(sumAll / n).toFixed(2)}); the rest are closing-block flags F15 locks.`,
    )
    console.log(
      `[diagnostic] FULL-scope FLOOR:   ${floor.toFixed(3)} — the full-scope ratio a 100%-enforced run would print. ` +
        `${floor > 0.5 ? 'ABOVE the 0.50 bound: that arm is unreachable on this corpus.' : 'Below the bound.'}`,
    )
  }

  // ── GATE C′ — effect over the REPAIRABLE scope (round 4, AMENDMENT 1) ──────────────────────────
  //
  // Same 50% / 40% demanded of rounds 1–3, over the denominator the F15 partition actually leaves
  // the loop. `repairableShipped` is exact rather than estimated: under R42 the shipped text is
  // either a candidate that re-scanned CLEAN in the repairable set (so 0) or the untouched original
  // (so its own repairableBefore). Nothing here depends on the model leaving the closing block alone.
  //
  // The non-vacuity check first, on BOTH sides (round-2 review F2): the re-derived FULL count must
  // equal the loop's own `violationsBefore`, AND the re-derived ENFORCEABLE count — the gate's
  // actual denominator — must equal the loop's own `enforceableBefore`. Either disagreement means
  // this metric is measuring a different corpus, different thresholds or a different partition than
  // the run did, and the numbers below are void rather than merely wrong.
  const cc = crossCheckOf(rows, parts)
  if (!cc.ok) {
    const say = (label: string, ids: string[]) =>
      ids.length === 0 ? '' : `\n   ${label}: ${ids.length}/${n} rows (${ids.slice(0, 5).join(', ')})`
    console.log(
      `\n!! METRIC VOID: the re-derived counts cannot be reconciled with the run's own record.` +
        say('FULL count disagrees', cc.fullMismatches) +
        say('REPAIRABLE count disagrees (this is C′s denominator)', cc.enforceableMismatches) +
        say('unverifiable — the row records no enforceableBefore (pre-round-5 file)', cc.unverifiable) +
        `\n   Wrong --client for this file, a changed scan or partition, or a corpus that no longer matches. GATE C′ is not reported.`,
    )
  }
  const cp = gateCPrimeOf(rows, parts.map((p) => p.enforceable))
  const gateCPrime = cc.ok && cp.holds
  console.log(`\nGATE C′ (effect, REPAIRABLE scope — round 4): ${!cc.ok ? 'VOID' : cp.holds ? 'HOLDS' : 'BREACHED'}`)
  console.log(
    `  ratio arm:  ${cp.ratio.toFixed(3)} (bound ≤ 0.50) — repairable shipped ${cp.shipped} of ${cp.before} ` +
      `(${(cp.before / n).toFixed(2)}/piece before, ${(cp.shipped / n).toFixed(2)}/piece after)`,
  )
  console.log(
    `  share arm:  ${cp.enforced}/${cp.withWork} = ${(cp.share * 100).toFixed(1)}% (bound ≥ 40%) — ` +
      `pieces with repairable work: ${cp.withWork} of ${n}`,
  )

  // Corroboration only (round 3's floor claim): for an ENFORCED row the FULL shipped count should be
  // exactly the closing-locked remainder. Not an assumption of the metric above — a check on it.
  const lockedIdentity = enforced.map((r) => {
    const p = partitionCounts(byId.get(r.id)?.body ?? '')
    return { id: r.id, expected: p.all - p.enforceable, actual: r.violationsShipped ?? -1 }
  })
  if (lockedIdentity.length > 0) {
    const agree = lockedIdentity.filter((x) => x.expected === x.actual).length
    console.log(
      `  [check] enforced pieces shipping exactly their closing-locked violations: ${agree}/${lockedIdentity.length} ` +
        `(${lockedIdentity.map((x) => `${x.id}:${x.actual}/${x.expected}`).join(' ')})`,
    )
  }

  // ── the verdict block: the registered set decides the exit code, and GATE C is stated beside it ──
  //
  // Round-2 review F5: GATE C was dropped from both the VERDICT line and the exit code when C′
  // arrived, so a run breaching the ORIGINALLY registered gate exited 0 with nothing saying so. It
  // is back on the line. It is deliberately not back in the exit code — see this function's
  // docblock for why, and for what "the registered set" means.
  const registered = gateA && gateB && gateCPrime && !stale
  console.log(`\nVERDICT — registered set (A + B + C′): ${registered ? 'ALL GATES HOLD' : 'STOP — see prereg'}`)
  console.log(
    `        continuity metric (GATE C, FULL scope, rounds 1–3): ${gateC ? 'HOLDS' : 'BREACHED'}` +
      `${gateC ? '' : ' — unreachable on this corpus by arithmetic (AMENDMENT 1); reported, not gated'}`,
  )
  if (stale) console.log(`        VOID: stale loop fingerprint — no verdict is claimed for the current loop.`)
  if (!cc.ok) console.log(`        VOID: the non-vacuity cross-check could not be completed.`)
  process.exitCode = registered ? 0 : 1
}

/**
 * SENSITIVITY, not a measurement (round 4, AMENDMENT 2): the same corpus re-scored under each live
 * publication's confirmed constraints. Free — no model call.
 *
 * It is `xyz` prose at other clients' limits, so it says nothing about what those publications would
 * produce. What it does say is how the repairable share and the full-scope ratio floor move with the
 * threshold, which is the fleet-wide context an enablement decision needs.
 */
function sensitivity(): void {
  const pieces = JSON.parse(readFileSync(CORPUS, 'utf8')) as Piece[]
  console.log(`\nsame ${pieces.length} pieces, scored under each live publication's CONFIRMED constraints\n`)
  console.log('client              limits      full/piece  repairable/piece  repairable%  full-scope floor')
  for (const [client, set] of Object.entries(CONFIRMED_CONSTRAINT_SETS)) {
    const c = constraintsFor(client)
    const parts = pieces.map((p) => partitionCounts(p.body, c))
    const all = parts.reduce((s, x) => s + x.all, 0)
    const enf = parts.reduce((s, x) => s + x.enforceable, 0)
    const floor = all > 0 ? (all - enf) / all : NaN
    console.log(
      `${client.padEnd(20)}${`${set.words}w/${set.sentences}s${set.forbidQ ? ' q' : ''}${set.forbidEx ? ' !' : ''}`.padEnd(12)}` +
        `${(all / pieces.length).toFixed(2).padStart(10)}${(enf / pieces.length).toFixed(2).padStart(18)}` +
        `${(all > 0 ? (enf / all) * 100 : 0).toFixed(1).padStart(12)}%${floor.toFixed(3).padStart(18)}`,
    )
  }
}

const cmd = process.argv[2]
if (cmd === 'selftest') selftest()
else if (cmd === 'corpus') void corpus(Number(process.argv[3] ?? DEFAULT_N))
else if (cmd === 'run') void run()
else if (cmd === 'report') report()
else if (cmd === 'sensitivity') sensitivity()
else console.log('usage: selftest | corpus [n] | run | report | sensitivity')
