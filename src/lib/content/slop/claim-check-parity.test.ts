/**
 * ENG-126 R22 — "wiring a seam must not move the claim check off its calibrated 6% false-flag /
 * 100% detection figures."
 *
 * WHY THIS IS THE RIGHT EVIDENCE FOR THE SHIPPED CONFIGURATION, AND WHERE IT STOPS BEING SO
 * -----------------------------------------------------------------------------------------
 * The claim check is a judge over a BODY. Its calibration can only move if the body it judges
 * moves. Under `SHIPPED_SLOP_CONFIG` every rule is detect-and-record only (R28, corpus below its
 * floor), so the filter returns its input byte-identical at every seam — and a re-run of the
 * ENG-171 calibration corpus would be feeding the judge the same 218 bodies it was calibrated on,
 * at Opus prices, to observe that identical inputs produce the same distribution.
 *
 * So the honest evidence here is the STRONGER claim: not "we re-measured and it did not move", but
 * "the input cannot have moved". That is what this file asserts, over a corpus of the shapes the
 * claim check actually sees — figures, quotations, attributions, a Sources footnote.
 *
 * THIS ARGUMENT EXPIRES THE MOMENT `detectOnly` IS EMPTIED — AND AT THE TEXT SEAM, IT HAS (U14).
 * ----------------------------------------------------------------------------------------------
 * ENG-250 turned the four lens constraints ON at `pipeline-text` — NOT through `filterText`
 * (whose `detectOnly` still holds all 32; every assertion below still proves the FILTER cannot
 * move a body) but through the enforcement annotation loop (`enforce-constraints.ts`), which runs
 * beside it at that one seam. So the structural claim narrows: the filter's input-invariance holds
 * everywhere, and at the text seam the claim check's input CAN now move — bounded by the loop's
 * own furniture gate (sign-correct figure/quotation/attribution comparator, links, citation
 * markers, headings) and re-measured over the loop's output in
 * `scripts/evidence/2026-08-07-enforcement-parity-recheck.md`. The tripwire below now watches BOTH
 * switches: `SHIPPED_SLOP_CONFIG.detectOnly` and `SEAM_EDITABLE_PATTERN_IDS`.
 */
import { describe, expect, it } from 'vitest'

import { PATTERN_IDS, patternById } from './catalogue'
import {
  CONSTRAINT_ENFORCEMENT_VERSION,
  type EnforcementOutcome,
} from './enforce-constraints'
import { judgedFigures } from './judged-content'
import { LENS_CONSTRAINT_PATTERN_IDS } from './lens-constraints-rules'
import { readRecord } from './record'
import { FULL_AGGRESSION_CONFIG, LIVE_SLOP_CONFIG, SEAM_EDITABLE_PATTERN_IDS, SHIPPED_SLOP_CONFIG } from './config'
import { resolveSlopFilterConfig } from './live-switch'
import { filterText } from './filter'
import { scanText } from './rules'
import { filterAtSeam, filterFieldsAtSeam } from './seam'
import { SEAM_CEILINGS } from './seam-ceilings'

/** Bodies shaped like what the claim check judges: figures, quotes, outlets, a footnote. */
const CALIBRATION_SHAPES = [
  'Bank Negara held the overnight policy rate at 3.00% on Thursday, the sixth straight meeting without a move. "We remain data-dependent," the governor said — a signal analysts read as neutral.',
  'The RM10bn allocation covers everything from flood mitigation to rural broadband, according to Reuters. It is not just a spending line, it is a signal about the 2027 cycle.',
  'Pakistan\'s May 2026 review unlocked an additional $1.32 billion — $1.1 billion from the EFF and $220 million from the RSF component. Analysts say the milestone was never in doubt.\n\n---\nSources:\n1. Reuters — https://reuters.com/a\n2. Bloomberg — https://bloomberg.com/b',
  '## Strategic Negotiations And Global Partnerships\n\nThe strategic negotiations continue. Experts say the outcome utilized a robust framework that could potentially possibly work.',
  'Spain conceded just one goal across all matches in the 2026 World Cup, the lowest by any World Cup-winning team in history. That’s it. That’s the whole story.',
  // ENG-245 — a shape the four MEASURING rules actually flag: four paragraphs, a 34-word opening
  // sentence, and a six-sentence paragraph. Without it every shape here is one or two paragraphs,
  // the lens rules produce nothing, and the byte-identity assertions below pass because nothing was
  // scanned rather than because detect-only held. A guard whose corpus cannot trigger it is a
  // control that cannot fail; `the lens rules DO fire` below pins that this shape triggers them.
  'The central bank said on Tuesday that the revised capital framework would require every licensed institution operating in the domestic market to hold substantially more capital against its riskiest exposures beginning in the first quarter of next year.\n\nOne. Two. Three. Four. Five. Six.\n\nWhat does this mean for your portfolio?\n\nSubscribe to the newsletter for more.',
  // ENG-250/KTD16 — a NEGATIVE-figure shape. Without it no fixture here carries a signed figure,
  // so a sign-blind extractor and a sign-correct one agree on the whole corpus and the
  // figure-preservation test cannot distinguish them.
  'The fund booked -RM3.1bn for the year, a swing from the prior period. Output fell -5% over the same window, according to Reuters.',
]

const shipped = (text: string) =>
  filterText({
    text,
    surface: 'written',
    language: 'en',
    config: SHIPPED_SLOP_CONFIG,
    disclaimerTexts: [],
    outletNames: ['Reuters', 'Bloomberg', 'Bank Negara'],
    // A rewriter that would corrupt the body if it were ever reached. Under the shipped config it
    // must not be: detect-only means nothing routes to the structural stage's splice.
    rewrite: (async () => ({ outcome: { status: 'rewritten' as const, sentence: 'CORRUPTED' }, recorded: [] })) as never,
  })

/**
 * THE SAME BODIES THROUGH THE PATH PRODUCTION TAKES — no `config:` argument at all.
 *
 * Everything above passes `config: SHIPPED_SLOP_CONFIG` explicitly, so it proves a property of a
 * config OBJECT and says nothing about whether production RESOLVES to that object. Proved vacuous by
 * mutation: pointing `filterAtSeam` at `FULL_AGGRESSION_CONFIG`, and separately flipping
 * `filter.ts`'s `input.config ?? SHIPPED_SLOP_CONFIG` default to `FULL_AGGRESSION_CONFIG`, each left
 * all 363 tests green — i.e. every seam could begin auto-editing published client copy with a fully
 * green suite. The gate was tested; the SELECTION was not.
 */
const throughDefault = (text: string) =>
  filterText({
    text,
    surface: 'written',
    language: 'en',
    disclaimerTexts: [],
    outletNames: ['Reuters', 'Bloomberg', 'Bank Negara'],
    rewrite: (async () => ({ outcome: { status: 'rewritten' as const, sentence: 'CORRUPTED' }, recorded: [] })) as never,
  })

describe('R22 — the DEFAULT config path is the shipped one', () => {
  it.each(CALIBRATION_SHAPES)('no config argument still returns byte-identical output: %s', async (text) => {
    const result = await throughDefault(text)
    expect(result.text).toBe(text)
    expect(result.changed).toBe(false)
  })

  it('names the config it actually resolved, so a swapped default is visible in the record', async () => {
    const result = await throughDefault(CALIBRATION_SHAPES[3]!)
    expect(result.record.configName).toBe(SHIPPED_SLOP_CONFIG.name)
    expect(result.record.configName).not.toBe(FULL_AGGRESSION_CONFIG.name)
  })

  it('the two config objects are genuinely different — otherwise the assertion above is vacuous', () => {
    expect(SHIPPED_SLOP_CONFIG.name).not.toBe(FULL_AGGRESSION_CONFIG.name)
    expect([...SHIPPED_SLOP_CONFIG.detectOnly].sort()).not.toEqual([...FULL_AGGRESSION_CONFIG.detectOnly].sort())
  })
})

/**
 * AND THROUGH `filterAtSeam` — the function every seam actually calls, with the REAL filter.
 *
 * The block above pins `filterText`'s default. This pins the layer above it: a seam that constructs
 * or threads its own config would edit bytes while every `filterText` test still showed a no-op.
 */
describe('R22 — every seam’s own entry point is byte-identical under the shipped config', () => {
  const seams = SEAM_CEILINGS.map((c) => c.seam)

  it('covers every seam in the table — a new seam cannot skip this', () => {
    // `seams` is `SEAM_CEILINGS.map(...)`, so the coverage guarantee comes from the DERIVATION, not
    // from an assertion: a row added to the table appears in `it.each` by construction.
    //
    // This used to also assert `seams.length === SEAM_CEILINGS.length`, which is a tautology — the
    // two lengths cannot differ, so it could not fail under any mutation and credited the derivation
    // with a check it never performed. Exactly the shape the domain contract in code's `Vacuous guard` names.
    //
    // What CAN fail is the table being empty, which would make every `it.each` below silently
    // vacuous by generating zero cases. That is the assertion worth keeping. Completeness against
    // the `SeamId` union — the genuinely independent check — lives in `seam-ceilings.test.ts`,
    // which compares the table against a hand-maintained list rather than against itself.
    expect(seams.length).toBeGreaterThan(0)
  })

  it.each(seams)('%s returns the body unchanged and records the shipped config', async (seam) => {
    const text = CALIBRATION_SHAPES[3]!
    const result = await filterAtSeam(text, {
      seam,
      surface: 'written',
      language: 'en',
      // null: no declaration read, so this exercises the filter path rather than Supabase.
      workspaceId: null,
      client: null as never,
      metadata: null,
      disclaimerTexts: [],
      outletNames: ['Reuters', 'Bloomberg', 'Bank Negara'],
    })
    expect(result.text).toBe(text)
    expect(result.changed).toBe(false)
    expect(result.record?.configName).toBe(SHIPPED_SLOP_CONFIG.name)
    expect(result.record?.rewrites.attempted).toBe(0)
  })

  it('the seam still SCANS — parity is because nothing may edit, not because nothing ran', async () => {
    const result = await filterAtSeam(CALIBRATION_SHAPES[3]!, {
      seam: 'pipeline-text',
      surface: 'written',
      language: 'en',
      workspaceId: null,
      client: null as never,
      metadata: null,
      disclaimerTexts: [],
      outletNames: [],
    })
    expect(result.record?.fired.length ?? 0).toBeGreaterThan(0)
  })
})

/**
 * AND THROUGH `filterFieldsAtSeam` — the entry point for FOUR of the seven seams.
 *
 * The block above pins `filterAtSeam`. It is not "the function every seam actually calls": carousel,
 * graphic-storyboard, pipeline-audio's spoken fields, agent-video-script all enter
 * here instead. Proved by mutation that this gap was real — threading
 * `config: FULL_AGGRESSION_CONFIG` through `filterFieldsAtSeam` left 373 slop tests AND 27
 * pipeline/storyboard/reel tests green while every carousel slide, storyboard field, audio segment,
 * narration and dialogue turn was being auto-edited.
 */
describe('R22 — the MULTI-FIELD entry point is byte-identical under the shipped config', () => {
  const seams = SEAM_CEILINGS.map((c) => c.seam)

  it.each(seams)('%s: filterFieldsAtSeam edits nothing and records the shipped config', async (seam) => {
    // Several fields plus an EMPTY one — the empty final field is what used to erase the marker.
    const fields = [
      { value: CALIBRATION_SHAPES[3]! },
      { value: CALIBRATION_SHAPES[1]! },
      { value: '' },
    ]
    const result = await filterFieldsAtSeam(fields, {
      seam,
      surface: 'written',
      language: 'en',
      workspaceId: null,
      client: null as never,
      metadata: null,
      disclaimerTexts: [],
      outletNames: ['Reuters', 'Bloomberg', 'Bank Negara'],
    })
    expect(result.values).toEqual(fields.map((f) => f.value))
    expect(result.records.length).toBeGreaterThan(0)
    expect(result.records.every((r) => r.configName === SHIPPED_SLOP_CONFIG.name)).toBe(true)
    expect(result.records.every((r) => r.rewrites.attempted === 0)).toBe(true)
    // The MERGED record is what actually persists, so assert on it too.
    expect(readRecord(result.metadata, seam)?.configName).toBe(SHIPPED_SLOP_CONFIG.name)
  })

  it('still SCANS across fields — the merged record carries every field’s fires', async () => {
    const result = await filterFieldsAtSeam(
      [{ value: CALIBRATION_SHAPES[3]! }, { value: CALIBRATION_SHAPES[1]! }],
      {
        seam: 'carousel',
        surface: 'written',
        language: 'en',
        workspaceId: null,
        client: null as never,
        metadata: null,
        disclaimerTexts: [],
        outletNames: [],
      },
    )
    expect(readRecord(result.metadata, 'carousel')?.fired.length ?? 0).toBeGreaterThan(0)
  })
})

describe('R22 — the shipped configuration cannot move the claim check’s input', () => {
  it.each(CALIBRATION_SHAPES)('returns byte-identical output: %s', async (text) => {
    const result = await shipped(text)
    expect(result.text).toBe(text)
    expect(result.changed).toBe(false)
  })

  it('still SCANS — the parity is because nothing may edit, not because nothing fires', async () => {
    // If the filter were silently doing nothing at all, this parity proof would be vacuous.
    const noisy = CALIBRATION_SHAPES[3]!
    expect(scanText(noisy).length).toBeGreaterThan(0)
    const result = await shipped(noisy)
    expect(result.record.fired.length).toBeGreaterThan(0)
    expect(result.record.edits).toEqual([])
    expect(result.text).toBe(noisy)
  })

  it('never reaches the rewriter, so no model call can alter a calibrated body', async () => {
    for (const text of CALIBRATION_SHAPES) {
      const result = await shipped(text)
      expect(result.text).not.toContain('CORRUPTED')
      expect(result.record.rewrites.attempted).toBe(0)
    }
  })

  it('leaves the Sources footnote the claim check reads exactly as it found it', async () => {
    const withFootnote = CALIBRATION_SHAPES[2]!
    const result = await shipped(withFootnote)
    expect(result.text).toContain('---\nSources:\n1. Reuters — https://reuters.com/a')
  })

  it('preserves every figure, which is the property the claim check is calibrated against', async () => {
    // SIGN-AWARE since ENG-250/KTD16. The old local regex here — `/\d[\d,.]*%?|\$[\d.]+|RM\d+…/`
    // — was one of the four sign-blind extractor sites the #532 merge record names: it folded
    // `-5%` onto `5%`, so THIS test, the guard that certifies preservation, would have certified a
    // filter that flips a loss into a gain. It now reads through the shared sign-correct extractor
    // (`judged-content.ts`), the same instrument the enforcement fidelity gate uses.
    for (const text of CALIBRATION_SHAPES) {
      const before = judgedFigures(text)
      const after = judgedFigures((await shipped(text)).text)
      expect(after).toEqual(before)
    }
  })

  it('the figure extractor can SEE a sign flip — the preservation check above is not sign-blind', () => {
    // The negative-figure fixture KTD16 requires: this FAILS against the old local regex, under
    // which both sides extracted ['5%'] and compared equal. The negative calibration shape below
    // (CALIBRATION_SHAPES[6]) is what threads a signed figure through the byte-identity tests.
    expect(judgedFigures('Output fell -5% on the quarter.')).toContain('-5%')
    expect(judgedFigures('Output fell -5% on the quarter.')).not.toContain('5%')
    expect(judgedFigures('The unit booked −RM3.1bn.')).toContain('-rm3.1bn')
  })
})

describe('the parity argument, and the two ways it can go quietly false', () => {
  /**
   * ENG-245 added four MEASURING rules and proposed exempting them from `detectOnly` so they could
   * reach the rewriter; the exemption was withdrawn before merge. ENG-250 (U14) then built the
   * mechanism the withdrawal asked for: the four act at `pipeline-text` through the annotation
   * loop — NOT through `filterText`, whose `detectOnly` still holds all 32 everywhere. So this
   * file's filter-half claim survives intact (the FILTER cannot move a body), and the loop's
   * exposure is bounded separately: its furniture gate rejects any pass that moves judged content,
   * and `scripts/evidence/2026-08-07-enforcement-parity-recheck.md` re-measures the shipped loop's
   * output with the corrected comparator.
   */
  it('keeps EVERY pattern detect-only in the FILTER, including the four measuring rules', () => {
    const editing = PATTERN_IDS.filter((id) => !SHIPPED_SLOP_CONFIG.detectOnly.includes(id))
    expect(editing).toEqual([])
  })

  it('red-flags ANY rule being switched on in the FILTER without re-measuring', () => {
    // The expiry tripwire, filter half. The moment a rule leaves `detectOnly`, filter output
    // changes at EVERY seam and R22 becomes a real re-measurement against the ENG-171 corpus. The
    // failure mode is silent — the claim check keeps returning verdicts either way — so it has to
    // be a test. Independent literals, not a mirror of the expression `config.ts` uses.
    const editing = new Set(PATTERN_IDS.filter((id) => !SHIPPED_SLOP_CONFIG.detectOnly.includes(id)))
    expect(editing.size).toBe(0)
    // 31 until ENG-447 added `emoji-anywhere`. The number is a tripwire, not a fact about the
    // catalogue: it moves only when someone has read this comment.
    expect(SHIPPED_SLOP_CONFIG.detectOnly.length).toBe(32)
  })

  /**
   * ENG-447 — THE EVENT THIS FILE'S TRIPWIRE WAS BUILT TO CATCH HAS HAPPENED, IN A SECOND CONFIG.
   *
   * `LIVE_SLOP_CONFIG` switches 28 of the 32 patterns ON in the filter. Everything the tripwire
   * above says about that exposure is true of it: filter output changes at every seam, and the
   * claim check's calibration was measured on text the filter did not move.
   *
   * What discharges it is a RE-MEASUREMENT, not this test. Two of them, because there are now two
   * repair paths: `scripts/eng270-claim-check-remeasure.ts` covers the enforcement loop, and
   * `scripts/slop-live-claim-check-remeasure.ts` covers the filter's own edits, which the first
   * script cannot see because it pairs on the loop's record and imports only the loop. Both must
   * hold — false-flag rate within 6 points of the unfiltered arm, detection not falling — before
   * `SLOP_FILTER_LIVE_ENABLED` is set anywhere. Until then the exposure is zero by construction:
   * the switch is fail-closed and unset means every seam resolves the shipped config.
   *
   * This test pins the SIZE of the exposure so that widening it later is a reviewed act.
   */
  it('pins the live config’s exposure: only SIX patterns can move a character', () => {
    // Was 28 under ENG-447. ENG-457 removed the model rewriter (structuralStage: false), so the 14
    // structural ids can no longer edit whatever `detectOnly` says, and then withheld the 8
    // word-changing swaps after the voice measurement came back at q = 0.641 with an interval
    // containing the failure line. What is left can only change punctuation, casing or markers.
    const editingLive = PATTERN_IDS.filter((id) => !LIVE_SLOP_CONFIG.detectOnly.includes(id))
    const canActuallyEdit = editingLive.filter((id) => patternById(id).repair === 'mechanical')
    expect([...canActuallyEdit].sort()).toEqual([
      'curly-quotes',
      'em-dash',
      'emoji-anywhere',
      'emoji-in-heading',
      'mid-sentence-bold',
      'title-case-heading',
    ])
    expect(LIVE_SLOP_CONFIG.structuralStage).toBe(false)
    for (const id of LENS_CONSTRAINT_PATTERN_IDS) expect(LIVE_SLOP_CONFIG.detectOnly).toContain(id)
    // And the switch that selects it is OFF unless an operator sets both halves.
    delete process.env.SLOP_FILTER_LIVE_ENABLED
    delete process.env.SLOP_FILTER_LIVE_WORKSPACES
    expect(resolveSlopFilterConfig('any-workspace-at-all')).toBe(SHIPPED_SLOP_CONFIG)
  })

  it('red-flags the enforcement loop widening past the text seam or the four measuring ids (U14/R44)', () => {
    // The tripwire's second half. The loop's edits are licensed by the furniture gate plus the
    // parity recheck doc — both scoped to the four MEASURING rules at the WRITER TEXT seam. A new
    // seam or a new id here is a new claim-check exposure that must bring its own re-measurement,
    // exactly as narrowing `detectOnly` must. Independent literals again.
    expect(Object.keys(SEAM_EDITABLE_PATTERN_IDS)).toEqual(['pipeline-text'])
    expect([...(SEAM_EDITABLE_PATTERN_IDS['pipeline-text'] ?? [])].sort()).toEqual([
      'lens-body-exclamation',
      'lens-body-question',
      'lens-paragraph-too-long',
      'lens-sentence-too-long',
    ])
  })

  it('red-flags a change to WHEN the loop ships an edit, not just which rules may edit (ENG-268 review F10)', () => {
    // The tripwire's third half, and the gap ENG-268 walked through. Both halves above watch WHICH
    // rules may edit and WHERE — `detectOnly` and `SEAM_EDITABLE_PATTERN_IDS`. Neither watches the
    // SHIP RULE. ENG-268 retired R42 and enlarged the set of pieces the loop actually rewrites
    // (measured: 4 in 30 that previously shipped untouched now ship edited) without touching either
    // switch, so the guard whose stated job is "a new claim-check exposure must bring its own
    // re-measurement" stayed green on exactly the change it exists to catch.
    //
    // `CONSTRAINT_ENFORCEMENT_VERSION` is the one value that moves whenever the record shape or the
    // ship rule does, so pinning it here makes the next such change announce itself. Bumping this
    // literal is not the fix — re-measuring the claim check against the ENG-171 corpus is, and
    // then bumping it.
    // ENG-270 moved this to 3, the tripwire fired exactly as designed, and the debt it named was
    // then PAID rather than argued away:
    // `scripts/evidence/2026-08-09-eng270-claim-check-remeasurement.md` (pre-registered before the
    // first judge call).
    //
    // WHAT CHANGED: the comparator stopped rejecting a rewrite for a sentence split (the quotation
    // boundary fold; the unambiguous-cue attribution arm plus its presence guard), and the response
    // contract moved off JSON. Measured over the same 30 real articles, `original-kept` went 4 → 1
    // — about a tenth more pieces now reach the claim check having been rewritten.
    //
    // WHAT WAS MEASURED: the judge itself, paired, on the 9 real bodies the loop actually changed —
    // NOT this file's structural argument and NOT the parity harness's GATE A, which asks the
    // question through `judgedContentMoved`, the very comparator ENG-270 narrowed, and is circular
    // for this purpose. Result: 0 of 9 pairs moved (no unanimous pass became a majority refusal),
    // 9 of 9 within one trial, 6 of 9 agreeing exactly arm for arm.
    //
    // WHAT IT DOES NOT ESTABLISH, and the next person to move this literal should read it: 9 pairs
    // × 3 trials detects a GROSS move only. It is not a re-run of ENG-171's 218-judgement
    // calibration and does not update the 6% / 100% figures. The rule stands for the next change —
    // bumping this literal is not the fix.
    //
    // ── ENG-272 moved this to 4, and it is the first bump that owes NOTHING ──────────────────────
    //
    // The literal tracks two different triggers with two different obligations, and the paragraphs
    // above run them together. Separating them, because the next person needs the distinction:
    //
    //   THE SHIP RULE moved  → which pieces get rewritten, or which text ships, is different.
    //                          That is a new claim-check exposure and owes a re-measurement.
    //                          ENG-268 and ENG-270 were both this. Both paid.
    //
    //   THE RECORD SHAPE moved → a telemetry field was added or renamed. Consumers that parse the
    //                          record must know, which is why the literal still moves. But not one
    //                          byte of shipped text changes, so there is no new exposure and no
    //                          re-measurement is owed.
    //
    // ENG-272 is the second kind: it adds `originalText`, populated only where the loop already
    // replaced the writer's text, so the pre-edit original stops being destroyed on every edit.
    // `detectOnly`, `SEAM_EDITABLE_PATTERN_IDS`, the ship rule and the three replacing outcomes are
    // all untouched — the assertions immediately below this one still hold unchanged, which is the
    // structural proof of that claim rather than a promise.
    //
    // Incidentally the debt would already be paid: ENG-273 re-measured the CURRENT shipping
    // behaviour at full power on 2026-08-09 — 8 pairs × 3 trials, 48 judgements, ZERO judge
    // outages, 0 pairs moved, both arms refusing 11 of 24
    // (`scripts/evidence/2026-08-09-eng273-claim-check-remeasurement-full-power.md`). That run also
    // retired the caveat the paragraph above records: it is no longer measured through the 35%
    // judge outage of ENG-271.
    //
    // The rule for a SHIP-RULE change stands undiminished: bumping this literal is not the fix.
    //
    // ── ENG-377 moved this to 5, and it is a THIRD kind the taxonomy above does not cover ────────
    //
    // Neither the record shape nor the ship rule's EXPRESSION changed. The INSTRUMENT UNDERNEATH
    // the ship rule did: `splitSentences` now ends a sentence through a superscript citation-marker
    // run, so the violation counts the ship rule reads are measured over different sentences. By
    // the taxonomy's own test — "which pieces get rewritten, or which text ships, is different" —
    // that lands on the SHIP-RULE side, and this tripwire is right to fire.
    //
    // SO THE DEBT WAS ANSWERED WITH A COUNT, NOT AN ARGUMENT. The obligation exists because a
    // change can ENLARGE the population reaching the claim check having been rewritten (ENG-268:
    // 4 more pieces in 30). Measured across all 424 measurable current production outputs before
    // this merged — ENG-377's recorded before/after measurement, §5, on the
    // persisted body as the proxy for a fresh writer output:
    //
    //     rows going CLEAN → non-clean (the loop would newly call the model):   1
    //     rows going non-clean → CLEAN (the loop would no longer call it):      2
    //     NET change in the rewritten population:                              −1
    //
    // The exposed population SHRINKS. One piece is genuinely newly rewritten and that is not
    // nothing — it is recorded here rather than rounded away — but a re-measurement exists to
    // detect a claim check degrading over a larger rewritten corpus, and this corpus is smaller.
    // ENG-273's full-power re-measurement (48 judgements, 0 pairs moved) stands over a population
    // that now strictly contains this one, minus a row.
    //
    // The rule for the NEXT ship-rule change stands undiminished, and so does its sharper form:
    // answer this tripwire with a number over production, not with a paragraph.
    //
    // ENG-447 (U5) moved this to 6, and the tripwire fired again, exactly as designed. The exposure
    // is the largest yet: under the live switch the loop annotates and repairs SIXTEEN catalogue
    // tells beside the four measurements, so more pieces reach the claim check having been
    // rewritten, and each rewritten piece has moved further from the writer's text than any
    // previous version of this loop could move it.
    //
    // THE DEBT IS NAMED HERE AND PAID IN U7, NOT ARGUED AWAY. Two scripts must both hold before
    // `SLOP_FILTER_LIVE_ENABLED` is set anywhere: `scripts/eng270-claim-check-remeasure.ts` for the
    // loop's own edits, and `scripts/slop-live-claim-check-remeasure.ts` for the filter's, which the
    // first cannot see because it pairs on the loop's record and imports only the loop. The bar is
    // R20's: false flags within 6 points of the unfiltered arm, detection not falling.
    //
    // Until then the exposure is ZERO BY CONSTRUCTION rather than by argument — the switch is
    // fail-closed and unset, so every seam resolves the shipped config and this loop's licence is
    // the same four ids it has had since 2026-08-08.
    expect(CONSTRAINT_ENFORCEMENT_VERSION).toBe(6)
    // The outcomes that REPLACE the writer's text. Adding a third is the same exposure as
    // narrowing `detectOnly`: more pieces reach the claim check having been rewritten.
    //
    // ENG-272 REWROTE THIS ASSERTION, because the previous one could not fail. It read:
    //
    //     const shippingOutcomes: EnforcementOutcome[] = ['enforced', 'improved']
    //     expect(shippingOutcomes).toEqual(['enforced', 'improved'])
    //
    // — a locally-declared literal asserted against itself. It read nothing from production, so a
    // third replacing outcome would have sailed straight past the guard whose entire job is to stop
    // exactly that. Found while relying on it: ENG-272 argued that a record-shape bump owes no
    // re-measurement *because* these assertions still pin the ship rule, which was not true of this
    // one.
    //
    // The replacement is a total map over the real union. TypeScript requires every member to be
    // present, so adding an outcome to `EnforcementOutcome` FAILS THE BUILD until someone states
    // whether it replaces the writer's text — and if they say it does, the expectation below goes
    // red and asks for the re-measurement. The guard now lives in the type system, where it cannot
    // be satisfied by restating it.
    const replacesWriterText: Record<EnforcementOutcome, boolean> = {
      clean: false,
      enforced: true,
      improved: true,
      'original-kept': false,
      disabled: false,
      'not-allowlisted': false,
      'workspace-disabled': false,
      'seam-not-enforceable': false,
      'not-article-text': false,
      'declaration-load-failed': false,
    }

    // TWO assertions, and they catch DIFFERENT halves — neither is redundant, and neither alone is
    // enough. `tsc` catches the union gaining a member while this map does not (the map stops
    // being total). The runtime key-set below catches the map gaining a member while this list
    // does not — i.e. the moment someone satisfies `tsc` by pasting an entry in without reading
    // what the guard is for. Primary is `tsc`, which is NOT part of the vitest job, so the runtime
    // half is what keeps a CI that only runs vitest from going green on a half-done edit.
    expect(Object.keys(replacesWriterText).sort()).toEqual([
      'clean',
      'declaration-load-failed',
      'disabled',
      'enforced',
      'improved',
      'not-allowlisted',
      'not-article-text',
      'original-kept',
      'seam-not-enforceable',
      'workspace-disabled',
    ])

    const shipping = Object.entries(replacesWriterText)
      .filter(([, replaces]) => replaces)
      .map(([outcome]) => outcome)
      .sort()
    expect(shipping).toEqual(['enforced', 'improved'])
  })

  it('the lens rules DO fire — so byte-identity above is detect-only holding, not an empty scan', () => {
    // The other way this file goes false. Every original CALIBRATION_SHAPE is one or two
    // paragraphs, which the lens rules skip, so before the ENG-245 shape was added they could not
    // have fired on ANY fixture here — and `result.text === text` would have been true because
    // nothing was scanned. This asserts the corpus can actually trigger the thing detect-only is
    // suppressing, which is what makes the byte-identity assertions evidence.
    const fired = new Set(
      CALIBRATION_SHAPES.flatMap((text) => scanText(text).map((f) => f.patternId)),
    )
    expect(fired.has('lens-sentence-too-long')).toBe(true)
    expect(fired.has('lens-paragraph-too-long')).toBe(true)
  })

  it('and the filter demonstrably DOES edit under a configuration that permits it', async () => {
    // Proves the parity above is a property of the CONFIG, not of a broken transform.
    const result = await filterText({
      text: 'The team utilized a tool.',
      surface: 'written',
      language: 'en',
      config: FULL_AGGRESSION_CONFIG,
      disclaimerTexts: [],
      outletNames: [],
    })
    expect(result.text).toBe('The team used a tool.')
    expect(result.changed).toBe(true)
  })
})
