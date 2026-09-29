import { OPERATOR_COPY_SOURCE_TYPE } from '@/lib/content/content-class'

/**
 * ENG-893 — the ONE predicate for "may this `news` row be picked from a pool": the automation's
 * article selector, the podcast selector and the agent's `search_articles`. An own-copy grounding row
 * (`source_type = 'operator_copy'`) is the operator's draft, not an article: it is never a candidate.
 *
 * Applied IN THE QUERY, as its own `.or()` group (PostgREST AND-combines separate groups), so an
 * own-copy row never takes a slot in a `.limit()` window; `source_type IS NULL` stays in, exactly as
 * it was before this predicate existed. {@link isArticlePoolRow} is the same test in app code, for the
 * rows a caller already holds.
 */
export const ARTICLE_POOL_SOURCE_FILTER = `source_type.is.null,source_type.neq.${OPERATOR_COPY_SOURCE_TYPE}`

export function isArticlePoolRow(row: { source_type?: string | null }): boolean {
  return row.source_type !== OPERATOR_COPY_SOURCE_TYPE
}
