/**
 * ENG-126 — injectable filter configuration (KTD11).
 *
 * Shaped like `src/lib/content/claim-check-config.ts`: a named config object where every variant is
 * reproducible from its recorded name alone, and production passes NOTHING and gets the shipped
 * set. A sweep whose configurations come from hand-editing the rule module is unrepeatable —
 * nothing ties a printed rate back to the text that produced it, and a variant that silently failed
 * to apply is indistinguishable from one that applied and did not help.
 */

import { PATTERN_IDS, patternIdsForSurface, type PatternId, type Surface } from './catalogue'
import { FALSE_POSITIVE_THRESHOLD_PER_1000 } from './human-corpus'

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
   * EVERY pattern, including ENG-245's four lens-derived constraints.
   *
   * ENG-245 added the four measuring rules and proposed exempting them here, on the argument that
   * the corpus contamination which switched the 27 classifying patterns off is an argument about
   * LEARNED CLASSIFICATION, and that a rule which COUNTS — words in a sentence, sentences in a
   * paragraph — has no corpus and so no false-positive rate to inherit. That argument stands, and
   * it is why these four are the enforcement candidate.
   *
   * The exemption was still withdrawn, because review established that it could not deliver what it
   * claimed. Of the four it would have enabled, exactly ONE could act:
   *   - `lens-paragraph-too-long` emits a whole-paragraph span, which `sentenceFor` can never
   *     contain in a single sentence, so `selectSentencesToRewrite` dropped it every time;
   *   - `lens-body-question` and `lens-body-exclamation` are inert at `HOUSE_DEFAULT_CONSTRAINTS`
   *     (both `forbid*` flags default false) and nothing passes `lensConstraints` yet.
   * Shipping it would have been the failure the exemption was written to prevent — the unit looking
   * done while doing nothing — with the additional cost of paid rewrites on the one rule that did
   * route, whose enforcement path is itself unproven (no limit in the prompt, no re-score, and a
   * budget spent from the end of the piece backwards).
   *
   * `lens-constraints-rules.ts` carries the KNOWN GAPS list that narrowing this must close.
   */
  detectOnly: PATTERN_IDS,
}

/** Every rule auto-fixes. Used by unit tests that are about the transform, not about R28. */
export const FULL_AGGRESSION_CONFIG: SlopFilterConfig = {
  name: 'full-aggression',
  patternIds: PATTERN_IDS,
  detectOnly: [],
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
