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
export const LIVE_SLOP_CONFIG: SlopFilterConfig = {
  name: 'live',
  patternIds: PATTERN_IDS,
  detectOnly: LENS_CONSTRAINT_PATTERN_IDS,
}

/** Every rule auto-fixes. Used by unit tests that are about the transform, not about R28. */
export const FULL_AGGRESSION_CONFIG: SlopFilterConfig = {
  name: 'full-aggression',
  patternIds: PATTERN_IDS,
  detectOnly: [],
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
 * ENG-447 (KTD4) — the CATALOGUE tells the loop may repair once the live switch is on.
 *
 * WHY THESE AND NOT THE OTHER TWELVE.
 * ----------------------------------
 * A pattern belongs here when a model call is the ONLY way its instances reach zero. That is every
 * `repair: 'structural'` catalogue id — a rule-of-three or a colon reveal cannot be repaired by
 * substituting a span, because the tell IS the sentence's shape — plus the two MECHANICAL ids whose
 * individual instances can still turn out unrepairable: an `em-dash` that is not an appositive or a
 * numeric range, and a `title-case-heading` the body's own evidence cannot down-case (KTD6 gives
 * both `disposition: 'structural'` for exactly this reason).
 *
 * Everything else is deliberately absent. `banned-vocabulary`, `curly-quotes`, `emoji-anywhere`,
 * `often-empty-adverbs` and the rest carry context-free replacements, and the deterministic stage
 * applies them before the loop ever sees the text (KTD5's ordering). Annotating a tell that has
 * already been swapped would spend a model call on a span that no longer exists; annotating one
 * that could be swapped would buy with a model call what a lexicon answers for free.
 *
 * A REVIEWED LITERAL, not a filter over `CATALOGUE`. Deriving it would mean a pattern added later
 * silently enters the loop's licence — and every id in this list is an id whose repair a model
 * performs on a real client's prose. Widening it should be an edit somebody reads.
 */
export const LIVE_LOOP_CATALOGUE_PATTERN_IDS = [
  // structural: the tell is the shape of the sentence
  'negative-parallelism',
  'superficial-ing',
  'vague-attribution',
  'generic-conclusion',
  'rhetorical-trope-opener',
  'faux-insight-setup',
  'colon-reveal',
  'dramatic-fragmentation',
  'fake-profound-kicker',
  'rule-of-three',
  'inline-header-vertical-list',
  'synonym-cycling',
  'knowledge-cutoff-disclaimer',
  'challenges-future-prospects',
  // mechanical patterns whose INSTANCES can be unrepairable (KTD6)
  'em-dash',
  'title-case-heading',
] as const satisfies readonly PatternId[]

/**
 * The ids the enforcement loop may edit at this seam.
 *
 * `live` is passed IN rather than read from the environment here, and that is deliberate: this
 * module is the reviewable statement of what each configuration contains, and a module that reads
 * `process.env` cannot be read as one. `live-switch.ts` imports this module, so asking it the
 * question here would also close an import cycle. The loop resolves the switch and tells us.
 */
export function enforceableIdsAt(seam: SeamId, opts?: { live?: boolean }): readonly PatternId[] {
  const base = SEAM_EDITABLE_PATTERN_IDS[seam] ?? []
  // The live switch widens WHICH RULES may be repaired. It does not widen WHICH SEAMS: R44's
  // boundary is evidence about the loop's measured behaviour on article prose, and no environment
  // variable is evidence about a carousel.
  if (!opts?.live || base.length === 0) return base
  return [...base, ...LIVE_LOOP_CATALOGUE_PATTERN_IDS]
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
