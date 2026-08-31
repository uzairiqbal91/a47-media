/**
 * ENG-126 — injectable filter configuration (KTD11).
 *
 * Shaped like `src/lib/content/claim-check-config.ts`: a named config object where every variant is
 * reproducible from its recorded name alone, and production passes NOTHING and gets the shipped
 * set. A sweep whose configurations come from hand-editing the rule module is unrepeatable —
 * nothing ties a printed rate back to the text that produced it, and a variant that silently failed
 * to apply is indistinguishable from one that applied and did not help.
 */

import {
  LENS_CONSTRAINT_PATTERN_IDS,
  PATTERN_IDS,
  patternIdsForSurface,
  type PatternId,
  type Surface,
} from './catalogue'
import { FALSE_POSITIVE_THRESHOLD_PER_1000 } from './human-corpus'
import type { SeamId } from './seam-ceilings'

export { FALSE_POSITIVE_THRESHOLD_PER_1000 }

export interface SlopFilterConfig {
  /** The recorded name. A baseline row is reproducible from this alone. */
  readonly name: string
  /** The patterns this configuration scans with, before per-surface and per-lens narrowing. */
  readonly patternIds: readonly PatternId[]
  /**
   * R28 — rules that DETECT AND RECORD ONLY, never auto-fix.
   *
   * Populated from the false-positive arm: a rule firing above `FALSE_POSITIVE_THRESHOLD_PER_1000`
   * on human-written client copy is measuring register rather than machine authorship, and an edit
   * driven by it would rewrite a masthead's own voice. Below the corpus floor the arm reports no
   * rate at all and EVERY rule lands here.
   */
  readonly detectOnly: readonly PatternId[]
  /**
   * ENG-457 — may this configuration invoke the MODEL sentence rewriter?
   *
   * Stated as data on the config rather than decided at each call site, for the reason this module
   * exists: a variant has to be reproducible from its recorded name alone. A run that says
   * `configName: 'live'` must imply exactly one answer to "did a model rewrite a sentence here".
   *
   * `false` on the live config since the R16 voice measurement (2026-08-30). See the note there.
   */
  readonly structuralStage: boolean
}

/**
 * The shipped configuration.
 *
 * `detectOnly` is the output of R28's false-positive arm, transcribed here so the shipped behaviour
 * is reviewable in a diff rather than computed at boot from a fixture the runtime would have to
 * trust. The guard is `human-corpus.test.ts` → "with no committed corpus, every rule ships
 * detect-and-record only", which re-derives this list through `detectOnlyPatterns` and proves the
 * derivation is not vacuous. (This docstring used to name a `config.test.ts`; no such file has ever
 * existed, which is a worse failure than an admitted gap — it reads as a guard someone checked.)
 *
 * IT IS CURRENTLY EVERY PATTERN, AND THAT IS A MEASURED OUTCOME, NOT A PLACEHOLDER.
 * ------------------------------------------------------------------------------
 * R28's corpus is client-published articles from a workspace's connected WordPress site or its
 * verified website URL, floored at 40 pieces across 5 workspaces. Production carries ONE connected
 * WordPress site and ZERO completed website-evidence runs — below the floor on both halves. R28
 * says what happens then, in as many words: "Below the floor the arm reports no rate and every rule
 * ships detect-and-record only."
 *
 * THERE IS NO COMMITTED CORPUS AT ALL, WHICH IS STRICTER THAN A SMALL ONE.
 * The 24-piece fixture that used to sit here was DELETED. It came from a single WordPress TEST blog
 * and was admitted by `isBeforeFirstGenerated`'s old fail-open null branch, and the pieces carried
 * this pipeline's own fingerprints — the structural Sources footnote, a stray mid-article dateline,
 * the verification-aware writer voice. A false-positive control measured against our own output
 * scores the rules that correctly catch AI tells as high-false-positive and switches them off, so a
 * contaminated corpus is worse than none.
 *
 * So the filter detects and records at every seam and edits nothing, until a real corpus exists.
 * Rebuilding it needs BOTH gates to hold: `isBeforeFirstGenerated` (now fail-closed on an unknown
 * generation history) and `looksPlatformGenerated`. Re-run
 * `scripts/corpus/build-human-reference.ts` when more clients connect a site — it now refuses to
 * overwrite an existing fixture without `--rebuild`.
 */
export const SHIPPED_SLOP_CONFIG: SlopFilterConfig = {
  name: 'shipped',
  patternIds: PATTERN_IDS,
  // Moot under this config — every pattern is detect-only, so nothing reaches either stage — but
  // stated `true` so "off is today's behaviour byte for byte" stays literally true of the field.
  structuralStage: true,
  /**
   * EVERY pattern, including ENG-245's four lens-derived constraints — STILL, after ENG-250
   * turned enforcement on. That is not an oversight; it is the design.
   *
   * ENG-245 added the four measuring rules and proposed exempting them here, on the argument that
   * the corpus contamination which switched the 27 classifying patterns off is an argument about
   * LEARNED CLASSIFICATION, and that a rule which COUNTS — words in a sentence, sentences in a
   * paragraph — has no corpus and so no false-positive rate to inherit. That argument stood, and
   * these four became the enforcement candidate.
   *
   * ⚠ THAT ARGUMENT WAS FALSIFIED ON 2026-08-21 (ENG-377). A counting rule has no LEARNED corpus,
   * but it inherits the false-positive rate of the primitive it counts over. `splitSentences` used
   * to end a sentence only where the terminator was followed by whitespace, so a house style that
   * puts a citation marker after the full stop had several compliant sentences measured as one long
   * violation — and the live rewriter edited real client prose on that measurement.
   *
   * THAT PARTICULAR DEFECT IS FIXED (ENG-377, 2026-08-22): the splitter now consumes a superscript
   * marker run as part of its closing-delimiter run, measured across production first
   * (`docs/analysis/2026-08-22-eng377-splitter-before-after.md`). THE GENERAL POINT STANDS AND IS
   * WHY THIS NOTE REMAINS — what was falsified is the CLASS of argument, not one splitter bug. A
   * counting rule is exactly as trustworthy as the unit it counts, and the next wrong boundary buys
   * the same wrong edits. The withdrawal below still stands on its own reasoning; this records that
   * the argument FOR the exemption does not hold either. See
   * `docs/solutions/conventions/an-instrument-and-the-actor-it-triggers-must-not-share-the-primitive-that-can-be-wrong.md`.
   *
   * The exemption was withdrawn because THIS list controls routing into the span-rewriter, and
   * that path could not deliver: `lens-paragraph-too-long` is not containable in one sentence
   * span, the forbid rules are inert at house defaults, and the rewriter had no limit in its
   * prompt, no re-score, and a budget spent from the end of the piece backwards. ENG-250 (U14)
   * built the mechanism that CAN deliver — the whole-piece annotation loop
   * (`enforce-constraints.ts`, per the measured spike) — and it runs BESIDE the filter, licensed
   * by `SEAM_EDITABLE_PATTERN_IDS` below, not by this list. Emptying `detectOnly` for the four
   * would ADD the broken span-rewriter path on top of the loop; keeping them here is what keeps
   * that path closed (KD15: "`detectOnly` semantics are not overloaded").
   */
  detectOnly: PATTERN_IDS,
}

/**
 * ENG-447 (KTD1) — the LIVE configuration: the 27 catalogue tells EDIT; the four lens measuring
 * rules keep the route they already have.
 *
 * WHY A SECOND CONFIG RATHER THAN AN EDIT TO THE SHIPPED ONE.
 * ----------------------------------------------------------
 * `SHIPPED_SLOP_CONFIG` is pinned by name in two independent test files, and one of them
 * (`claim-check-parity.test.ts`) frames that pin as the boundary of its own validity argument: its
 * conclusion is "the claim check's calibration survives because the filter moves no text", and that
 * conclusion is true of the shipped config and must go on being provable about it. Editing the
 * shipped literal would not have moved that argument — it would have made it quietly false while
 * every assertion still passed. Two named configs keep both facts checkable at once: the shipped
 * one still edits nothing, and the live one is what production actually runs behind
 * `live-switch.ts`.
 *
 * `detectOnly` IS A HAND-SET LITERAL HERE, NOT A RE-RUN OF R28's DERIVATION.
 * ------------------------------------------------------------------------
 * R28's false-positive arm still returns EVERY pattern, because there is still no human-reference
 * corpus and `detectOnlyPatterns` is honest about that. ENG-447's Key Decision is not that the
 * derivation changed its answer — it is that the corpus stops being a PRECONDITION for switching
 * on, with "loosen per client on complaint" as the accepted mitigation. Keeping the derivation
 * untouched and setting this list by hand is what keeps those two facts distinguishable to the next
 * reader. Pinned by `config.test.ts`.
 *
 * THE FOUR LENS IDS STAY IN `detectOnly`, AND THAT IS NOT AN OVERSIGHT (R2, KD15).
 * -------------------------------------------------------------------------------
 * `detectOnly` controls routing into the SPAN REWRITER. The four measuring rules are edited by the
 * whole-piece annotation loop instead, licensed by `SEAM_EDITABLE_PATTERN_IDS` below. Emptying
 * `detectOnly` for them would ADD the span-rewriter path on top of the loop — the path that cannot
 * contain `lens-paragraph-too-long` in one sentence span at all. They are exempted here for exactly
 * that reason, not because they are trusted less.
 */
/**
 * ENG-457 — the swaps that change WORDS, withheld from the live configuration (2026-08-31).
 *
 * The first swaps-only voice measurement passed its no-harm bar and did so uncomfortably: q = 0.641
 * with a 95% interval of roughly 0.49–0.79, which contains the 0.70 failure line. It also came out
 * WORSE than the combined run it was meant to improve on (0.566), so the split that motivated
 * narrowing to swaps — swaps 0.500, model rewrites 0.667, over 18 pairs — did not replicate.
 *
 * Three of four measurements now lean the same way: the judge mildly prefers the writer's own text.
 * The only remaining mechanism by which a deterministic swap could cost voice is the one that
 * substitutes a WORD, so that half is withheld and the punctuation/formatting half stays.
 *
 *     withheld (changes vocabulary)   banned-vocabulary, copula-avoidance, filler-phrases,
 *                                     often-empty-adverbs, excessive-hedging, sycophantic-tone,
 *                                     false-ranges, chatbot-artifacts
 *     kept (punctuation, casing,      em-dash, curly-quotes, emoji-in-heading, emoji-anywhere,
 *      emoji, formatting markers)     title-case-heading, mid-sentence-bold
 *
 * The line is drawn on the REPAIR, not on how much anyone dislikes the pattern: does the shipped
 * text end up with a different word in it? `chatbot-artifacts` is withheld under that rule even
 * though no masthead wants "As an AI language model" in its copy — it is deleted prose, and the
 * point of this round is to isolate word-level change as a variable rather than to relitigate which
 * tells are worst. It is a one-line move if the next measurement clears.
 *
 * These ids remain in `detectOnly`, so they are still SCANNED and still counted on the Mission
 * Control tile. Withheld means unrepaired and visible, not unmeasured.
 */
export const WORD_CHANGING_PATTERN_IDS = [
  'banned-vocabulary',
  'copula-avoidance',
  'filler-phrases',
  'often-empty-adverbs',
  'excessive-hedging',
  'sycophantic-tone',
  'false-ranges',
  'chatbot-artifacts',
] as const satisfies readonly PatternId[]

export const LIVE_SLOP_CONFIG: SlopFilterConfig = {
  name: 'live',
  patternIds: PATTERN_IDS,
  detectOnly: [...LENS_CONSTRAINT_PATTERN_IDS, ...WORD_CHANGING_PATTERN_IDS],
  /**
   * ENG-457 — NO MODEL REWRITING. The swaps act; nothing else does.
   *
   * ENG-447 shipped this config with the sentence rewriter on and the enforcement loop widened to
   * twenty rules, and the R16 voice measurement on 30 post-flip article pairs returned
   * NO-DIRECTION: q = 0.566 against a bar of 0.30, with the judge preferring the writer's own text
   * on 30 of 53 decisive reads. The instrument was sound — the foreign-piece anchor caught all four
   * of its reads and the two rounds agreed at kappa 0.831 — so that is a real result, and the
   * switch was reverted the same day.
   *
   * Splitting those same pairs by mechanism is what licenses this configuration:
   *
   *     swaps only, no model rewrite   18 pairs, 32 decisive reads   q = 0.500
   *     the loop rewrote the piece     12 pairs, 21 decisive reads   q = 0.667
   *
   * A q of 0.500 is a coin flip: the judge could not tell a swapped piece from the writer's. The
   * gap between the two is suggestive rather than established at those counts (z ≈ 1.2), and the
   * doc says so — but it agrees with the mechanism (a swap changes no meaning; a rewrite decides
   * what a sentence was for) and with a much stronger internal comparison: the SAME loop code under
   * the SAME gates scored 0.118 with four rules in August and 0.667 with twenty.
   *
   * `docs/analysis/2026-08-30-slop-live-voice-fidelity.md`.
   */
  structuralStage: false,
}

/** Every rule auto-fixes. Used by unit tests that are about the transform, not about R28. */
export const FULL_AGGRESSION_CONFIG: SlopFilterConfig = {
  name: 'full-aggression',
  patternIds: PATTERN_IDS,
  detectOnly: [],
  // Tests about the TRANSFORM need both stages; nothing in production selects this config.
  structuralStage: true,
}

/**
 * ENG-250 (U14 · R44) — the per-seam narrowing of "detect-only", WITHOUT overloading `detectOnly`.
 *
 * The four lens constraints now ACT on the writer text seam — but not through `filterText`'s
 * structural stage (KD15 forbids routing them to the span-rewriter: the measured mechanism is the
 * whole-piece annotation loop in `enforce-constraints.ts`, and the paragraph rule is not even
 * routable through `sentenceFor` containment). So `SHIPPED_SLOP_CONFIG.detectOnly` deliberately
 * keeps ALL 31 patterns — `filterText` edits nothing anywhere, exactly as before — and THIS map is
 * the one place that says which ids the enforcement loop may edit, per seam.
 *
 * `pipeline-text` and the four measuring ids are the whole map, and R44 is why: spoken, graphic
 * and carousel seams stay detect-only until an explicit later decision (the audience-class
 * question of the rules' GAP 9 is decided then, not silently). `enforceConstraints` refuses any
 * seam absent here, so widening enforcement is a reviewed edit to this literal, never a side
 * effect. Pinned by `claim-check-parity.test.ts` (the expiry tripwire now watches this map too)
 * and `enforce-constraints.test.ts` (a planted violation on a narration seam is not edited).
 */
export const SEAM_EDITABLE_PATTERN_IDS: Partial<Record<SeamId, readonly PatternId[]>> = {
  'pipeline-text': LENS_CONSTRAINT_PATTERN_IDS,
}

/**
 * ENG-457 — THE LOOP IS BACK TO ITS FOUR MEASURED RULES, and the catalogue widening is gone.
 *
 * ENG-447 licensed the enforcement loop to repair sixteen catalogue tells beside the four lens
 * measurements. The R16 voice measurement rejected it: on the 12 pairs the loop actually rewrote,
 * the judge preferred the writer's own text on 14 of 21 decisive reads (q = 0.667). The four-rule
 * loop's own August evidence (q = 0.118, IMPROVING) is untouched by that and stands.
 *
 * The list of sixteen ids is NOT kept here as an unwired constant. A literal nothing reads is a
 * feature that looks shipped and is not, and this repo has paid for that before. It lives in
 * `docs/analysis/2026-08-30-slop-live-voice-fidelity.md`, beside the measurement that retired it,
 * which is where a future narrower attempt should start reading.
 */
export function enforceableIdsAt(seam: SeamId): readonly PatternId[] {
  return SEAM_EDITABLE_PATTERN_IDS[seam] ?? []
}

/**
 * The rule set for one surface under one configuration (R15, R16).
 *
 * A `reader_only` pattern is ABSENT from a spoken set, not present-and-skipped: a rule that is not
 * in the set cannot fire, cannot be re-enabled by a declaration, and cannot be re-added by a caller
 * that forgets to pass the surface.
 */
export function patternIdsFor(config: SlopFilterConfig, surface: Surface): readonly PatternId[] {
  const allowed = new Set(patternIdsForSurface(surface))
  return config.patternIds.filter((id) => allowed.has(id))
}

/** R28 — may this pattern edit, or only record? */
export function isDetectOnly(config: SlopFilterConfig, id: PatternId): boolean {
  return config.detectOnly.includes(id)
}
