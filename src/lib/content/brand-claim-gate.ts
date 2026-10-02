import type { SupabaseClient } from '@supabase/supabase-js'

import { readOwnCopyArticle } from '@/lib/content/own-copy'

/**
 * ENG-980 (PR 2) — the publish-time claim check judges every sentence EXCEPT the brand's own claims.
 *
 * The labels are re-derived on the server from the piece's grounding row — `news.article_detail_json
 * .own_copy.brand_claims`, which only server code writes (`news` has no client write policy) — and
 * never from `carousel_copy.brand_claims` or `copy_policy.brand_claims`, which the browser can edit.
 * A sentence of the shipping body is taken out only when it IS one of those claims (its words, run for
 * run). Every other sentence, a news fact beside the claim included, is judged exactly as before.
 */

/**
 * The brand's own claims for a piece, read from its grounding row: the run's `news` row when it is an
 * `operator_copy` row of the SAME workspace. Empty for every other piece, and on any read failure:
 * nothing is masked, so the check judges the whole body (fail closed).
 */
export async function loadBrandClaimsForOutput(
  client: SupabaseClient,
  contentOutputId: string | null | undefined,
): Promise<string[]> {
  if (!contentOutputId) return []
  try {
    const { data, error } = await client
      .from('content_outputs')
      .select('client_workspace_id, runs!inner ( news ( source_type, client_workspace_id, article_detail_json ) )')
      .eq('id', contentOutputId)
      .maybeSingle()
    if (error || !data) return []
    const row = data as { client_workspace_id?: string | null; runs?: unknown }
    const run = (Array.isArray(row.runs) ? row.runs[0] : row.runs) as { news?: unknown } | null
    const news = (Array.isArray(run?.news) ? run?.news[0] : run?.news) as
      | { source_type?: string | null; client_workspace_id?: string | null; article_detail_json?: unknown }
      | null
    if (!news || !row.client_workspace_id || news.client_workspace_id !== row.client_workspace_id) return []
    return (readOwnCopyArticle(news)?.brandClaims ?? []).map((claim) => claim.text)
  } catch (err) {
    console.error('[brand-claims] could not read the grounding row; judging the whole body', err instanceof Error ? err.message : err)
    return []
  }
}
