/**
 * ENG-326 — the article-requirements outcome as a FLAG, and everything that reads it.
 *
 * ─── WHY THIS IS ITS OWN MODULE ───
 *
 * Three callers need this vocabulary and none of them can take the other two's dependencies:
 *
 *  * `src/app/api/content-feed/route.ts` — a Next 16 `route.ts` may export ONLY handlers and route
 *    config, so the feed's flag computation and filter mapping cannot live beside the handler that
 *    uses them and still be unit-testable. (`next build` fails with "… is not a valid Route export
 *    field"; plain `tsc` does not catch it.)
 *  * `src/components/workspace/ContentFeedItem.tsx` — a client component. `article-requirements.ts`
 *    pulls in `marked`, which has no business in the browser bundle for the sake of one predicate.
 *  * `src/lib/automation/pipeline.ts` and the edit route — the missing-column predicate below.
 *
 * The record SHAPE stays in `article-requirements.ts` beside the validator that produces it; this
 * file is the vocabulary the surfaces share.
 */

/**
 * What the requirements arm concluded about the piece it saved (R5, KTD2).
 *
 *  * `passed`        — the body satisfied every confirmed rule first time.
 *  * `repaired`      — one repair attempt fixed it and survived every acceptance arm; the repaired
 *                      body is what shipped.
 *  * `repair_failed` — the repair was refused (or never returned). THE ORIGINAL BODY SHIPPED, with
 *                      its violations intact, and an operator is asked to look.
 *  * `unchecked`     — nothing could be checked: the writer's output had no resolvable article body,
 *                      or the arm itself failed. The piece is saved as parsed.
 *
 * NULL on the row means the arm never ran — an unarmed or legacy client, which is the normal case
 * and is deliberately NOT a sentinel value (KTD1).
 */
export type ArticleRequirementsStatus = 'passed' | 'repaired' | 'repair_failed' | 'unchecked'

/**
 * The two statuses that ask an operator for a look (KD3, R7).
 *
 * ⚠ THIS IS NOT A PUBLISH GATE and must never become one. `repair_failed` means a piece shipped
 * with a known structure violation; that is a request for attention, not a refusal. R8: the flag
 * never feeds any publish gate, current or planned.
 */
export const ARTICLE_REQUIREMENTS_FLAGGED_STATUSES = ['repair_failed', 'unchecked'] as const

/** The feed's status-filter value for the flagged queue. Not a `review_status` value. */
export const REQUIREMENTS_FLAGGED_FILTER = 'requirements_flagged'

/** The two columns, named once so the write, the read and the tolerance retry cannot drift. */
export const ARTICLE_REQUIREMENTS_FLAG_COLUMNS = [
  'article_requirements_status',
  'article_requirements_check',
] as const

/** Does this stored status put the badge on the card? NULL, `passed` and `repaired` do not (AE2). */
export function isArticleRequirementsFlagged(status: string | null | undefined): boolean {
  return status === 'repair_failed' || status === 'unchecked'
}

/**
 * The feed's `status` param → the `article_requirements_status` values to filter on, or null when
 * the param is not this filter (every other value keeps its existing meaning).
 */
export function requirementsFlaggedFilterStatuses(
  status: string | null | undefined,
): readonly ArticleRequirementsStatus[] | null {
  return status === REQUIREMENTS_FLAGGED_FILTER
    ? ARTICLE_REQUIREMENTS_FLAGGED_STATUSES
    : null
}

/**
 * Is this PostgREST error "that column does not exist yet"? (R14, KTD4)
 *
 * The migration is hand-applied by a human, so BOTH orders happen: apply-then-merge (intended) and
 * merge-then-apply (an accident this must survive). `42703` is Postgres's undefined_column;
 * `PGRST204` is PostgREST's schema-cache miss on a write. Same shape as `isMissingStitchColumn`
 * (`src/lib/agent/video/stitch.ts`).
 *
 * The message check keeps this narrow: a 42703 naming a DIFFERENT column is a different bug, and
 * retrying without OUR keys would only hide it behind a second identical failure. An error with no
 * message falls through to the retry, whose own failure then surfaces unchanged.
 */
export function isMissingArticleRequirementsColumn(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!error) return false
  const code = error.code ?? ''
  if (code !== '42703' && code !== 'PGRST204') return false
  const message = error.message ?? ''
  if (message === '') return true
  return ARTICLE_REQUIREMENTS_FLAG_COLUMNS.some((column) => message.includes(column))
}
