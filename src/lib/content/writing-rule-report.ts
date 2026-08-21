/**
 * ENG-371 U5 — how an EXISTING row is classified for the read-only breach report.
 *
 * Pure, and separate from the script that runs it, for two reasons. The script is a thin runner
 * against production and cannot be unit-tested; and the arithmetic it runs must be the SAME
 * arithmetic the live counter runs (`writing-rule-count.ts`), or the report would answer a question
 * about a rule the pipeline does not actually apply.
 *
 * ─── WHY A ROW IS BOUND BY TIMESTAMP (KTD7) ───
 *
 * `recordConfirmedConstraints` UPDATEs the existing `lens_versions` row rather than creating a new
 * version. So resolving constraints for an old row reads the version's CURRENT values, not the ones
 * in force when it was written. Two consequences, both disclosed rather than papered over:
 *
 *   * A row created BEFORE its bound version's `writer_constraints_confirmed_at` was written under
 *     no confirmed rule at all. It lands in `unconfirmed-at-generation` and can never appear in a
 *     breach bucket — counting it would report a client breaching a rule that did not yet exist.
 *   * A row created AFTER that instant is counted against the version's values as they stand TODAY.
 *     If someone re-confirmed a tighter cap in place, the old row is judged by the new number and
 *     nothing on disk can recover the old one. Unrecoverable, and stated in the report header.
 *
 * The §9 source minimum has no per-row history at all — the guideline version is replaced, not
 * versioned per row — so its rate is current-rules-only and says so.
 */
import type { DerivedConstraints } from '@/lib/lens/writer-constraints'
import {
  breachesSourceMinimum,
  countWritingRuleViolations,
} from '@/lib/content/writing-rule-count'
import type { WritingRuleViolation } from '@/lib/content/writing-rule-flag'

/** The rules a row can breach. `source_minimum` is current-rules-only (see the header). */
export type WritingRuleName = 'sentence_length' | 'paragraph_length' | 'source_minimum'

export const WRITING_RULE_NAMES: readonly WritingRuleName[] = [
  'sentence_length',
  'paragraph_length',
  'source_minimum',
]

/**
 * Exactly one bucket per row, and every row in one — the property the sum assertion checks.
 *
 * `unmeasurable-body` is not in the plan's list and is here because the alternative was worse: a
 * stored row whose content carries no resolvable article body cannot be counted, and folding it
 * into `clean` would report a breach rate over pieces nobody measured.
 */
export type WritingRuleBucket =
  | 'breach-sentence_length'
  | 'breach-paragraph_length'
  | 'breach-source_minimum'
  | 'multi-rule-breach'
  | 'clean'
  | 'unconfirmed-at-generation'
  | 'unbindable'
  | 'unmeasurable-body'
  | 'non-text'

export const WRITING_RULE_BUCKETS: readonly WritingRuleBucket[] = [
  'breach-sentence_length',
  'breach-paragraph_length',
  'breach-source_minimum',
  'multi-rule-breach',
  'clean',
  'unconfirmed-at-generation',
  'unbindable',
  'unmeasurable-body',
  'non-text',
]

export const BUCKET_PREDICATE: Record<WritingRuleBucket, string> = {
  'breach-sentence_length': 'exactly one rule breached, and it is the words-per-sentence cap',
  'breach-paragraph_length': 'exactly one rule breached, and it is the sentences-per-paragraph cap',
  'breach-source_minimum': 'exactly one rule breached, and it is the confirmed independent-source minimum',
  'multi-rule-breach': 'more than one rule breached on the same piece',
  clean: 'every rule in force for this row was counted and came back clean',
  'unconfirmed-at-generation':
    'no rule was in force: the bound lens version carried no confirmation at the row\'s created_at, '
    + 'and the workspace has no human-confirmed §9 minimum today',
  unbindable: 'the row cannot be tied to the lens version that generated it (no run, or no lens_version_id)',
  'unmeasurable-body': 'text row whose stored content yields no resolvable article body',
  'non-text': 'the run was not a text-modality generation, so no writing rule applies',
}

export interface WritingRuleRowInput {
  /** The pipeline's own `isTextFormat` decision, re-derived for the row. */
  isText: boolean
  /**
   * The stored body with OUR additions removed — the canonical Sources footnote and the images the
   * pipeline inlines after the insert. Null when no article body resolved.
   */
  body: string | null
  createdAt: string
  /**
   * The lens version this row's run was pinned to, or null when it cannot be bound.
   * `confirmedAt` is the version's `writer_constraints_confirmed_at`, read from the raw row.
   */
  boundVersion: {
    constraints: DerivedConstraints
    provenance: 'confirmed' | 'house'
    confirmedAt: string | null
  } | null
  /** The workspace's HUMAN-CONFIRMED §9 minimum today, or null. Current-rules-only by nature. */
  sourceMinimum: number | null
  /** Distinct registrable domains among the row's stored sources. */
  sourceCount: number
}

export interface WritingRuleRowClassification {
  bucket: WritingRuleBucket
  /** Which rules were actually counted for this row — the denominator each rate belongs to. */
  rulesInForce: WritingRuleName[]
  /** Which of those it breached. A subset of `rulesInForce`, always. */
  rulesBreached: WritingRuleName[]
  violations: WritingRuleViolation[]
}

/**
 * Sort one stored row into exactly one bucket.
 *
 * Order matters and is stated rather than implied: format first (a non-text run has no writing rule
 * to breach), then bindability (without the version there is no cap to count against), then whether
 * any rule was in force, and only then the count itself.
 */
export function classifyWritingRuleRow(input: WritingRuleRowInput): WritingRuleRowClassification {
  const empty = { rulesInForce: [] as WritingRuleName[], rulesBreached: [] as WritingRuleName[], violations: [] }
  if (!input.isText) return { bucket: 'non-text', ...empty }
  if (!input.boundVersion) return { bucket: 'unbindable', ...empty }

  // The timestamp binding. `confirmedAt` null means nobody has ever confirmed for this version;
  // a row created before it was written was generated under no cap at all.
  const capsInForce = input.boundVersion.provenance === 'confirmed'
    && input.boundVersion.confirmedAt !== null
    && new Date(input.createdAt).getTime() >= new Date(input.boundVersion.confirmedAt).getTime()
  const sourceRuleInForce = input.sourceMinimum !== null

  if (!capsInForce && !sourceRuleInForce) return { bucket: 'unconfirmed-at-generation', ...empty }
  if (input.body === null || input.body.trim() === '') {
    return { bucket: 'unmeasurable-body', ...empty }
  }

  const rulesInForce: WritingRuleName[] = []
  if (capsInForce) rulesInForce.push('sentence_length', 'paragraph_length')
  if (sourceRuleInForce) rulesInForce.push('source_minimum')

  const violations = capsInForce
    ? countWritingRuleViolations(input.body, input.boundVersion.constraints)
    : []
  const rulesBreached: WritingRuleName[] = []
  if (violations.some((violation) => violation.rule === 'sentence_length')) rulesBreached.push('sentence_length')
  if (violations.some((violation) => violation.rule === 'paragraph_length')) rulesBreached.push('paragraph_length')
  if (sourceRuleInForce && breachesSourceMinimum(input.sourceCount, input.sourceMinimum)) {
    rulesBreached.push('source_minimum')
  }

  const bucket: WritingRuleBucket = rulesBreached.length === 0
    ? 'clean'
    : rulesBreached.length > 1
      ? 'multi-rule-breach'
      : `breach-${rulesBreached[0]}` as WritingRuleBucket
  return { bucket, rulesInForce, rulesBreached, violations }
}

/**
 * The invariant that makes the table honest: every row landed in exactly one bucket.
 *
 * Throws rather than warns. A coverage table whose parts do not add up to its whole is a table
 * where some rows were silently dropped, and the shape of a silent drop is indistinguishable from
 * a rule that never fires.
 */
export function assertBucketSum(
  counts: ReadonlyMap<WritingRuleBucket, number>,
  total: number,
): void {
  let sum = 0
  for (const bucket of WRITING_RULE_BUCKETS) sum += counts.get(bucket) ?? 0
  if (sum !== total) {
    throw new Error(
      `bucket sum ${sum} does not equal the ${total} rows examined — a row landed in no bucket, or in two`,
    )
  }
}
