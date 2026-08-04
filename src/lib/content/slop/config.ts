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
 * trust. `config.test.ts` re-derives it from the committed corpus fixture and fails if the two
 * disagree, so the transcription cannot rot.
 *
 * IT IS CURRENTLY EVERY PATTERN, AND THAT IS A MEASURED OUTCOME, NOT A PLACEHOLDER.
 * ------------------------------------------------------------------------------
 * R28's corpus is client-published articles from a workspace's connected WordPress site or its
 * verified website URL, floored at 40 pieces across 5 workspaces. Production carries ONE connected
 * WordPress site and ZERO completed website-evidence runs, which yields 24 pieces across 1
 * workspace — below the floor on both halves. R28 says what happens then, in as many words: "Below
 * the floor the arm reports no rate and every rule ships detect-and-record only."
 *
 * So the filter detects and records at every seam and edits nothing, until the corpus exists.
 * Re-run `scripts/corpus/build-human-reference.ts` when more clients connect a site; if the floor
 * is met, this list becomes the rules measured above the threshold and the rest begin auto-fixing.
 */
export const SHIPPED_SLOP_CONFIG: SlopFilterConfig = {
  name: 'shipped',
  patternIds: PATTERN_IDS,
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
