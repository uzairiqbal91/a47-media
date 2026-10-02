import { readOwnCopyArticle, type BrandClaimsResult } from '@/lib/content/own-copy'

/**
 * ENG-980 (PR 2) — the "Brand claims" box on the review screen, built on the server from the piece's
 * grounding row (the same server-owned labels the claim check masks), never from the browser-editable
 * copy. Null for a piece with none.
 */
export interface PieceBrandClaims {
  labelled: Array<{ text: string; label: 'Opinion' | 'Brand claim'; origin: 'operator' | 'brand_kit' }>
  checked: BrandClaimsResult['checked']
}

const CHECKED_WHY = {
  regulated: 'A regulated client: every claim is checked',
  competitor: 'It names a competitor',
  sensitive: 'A health, money or legal claim',
  reported: 'It reports news',
} as const

export function reviewBrandClaims(
  news: { source_type?: string | null; article_detail_json?: unknown } | null | undefined,
): PieceBrandClaims | null {
  const article = readOwnCopyArticle(news)
  if (!article) return null
  const labelled = (article.brandClaims ?? []).map((claim) => ({
    text: claim.text,
    label: claim.kind === 'product_claim' ? 'Brand claim' as const : 'Opinion' as const,
    origin: claim.origin,
  }))
  const checked = (article.checkedBrandSentences ?? []).map((sentence) => ({ text: sentence.text, why: CHECKED_WHY[sentence.reason] }))
  return labelled.length + checked.length > 0 ? { labelled, checked } : null
}
