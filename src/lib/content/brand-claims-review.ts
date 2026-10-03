import { readOwnCopyArticle, withoutBrandExemptions, type BrandClaimsResult } from '@/lib/content/own-copy'
import { brandClaimKind } from '@/lib/content/brand-claims'
import { claimsCarriedExactly } from '@/lib/brand/brand-kit-claims'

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
  /** ENG-980 fix-up — an always-checked brand: labels saved before the switch show as checked. */
  alwaysChecked = false,
): PieceBrandClaims | null {
  const article = withoutBrandExemptions(readOwnCopyArticle(news), alwaysChecked)
  if (!article) return null
  const labelled = (article.brandClaims ?? []).map((claim) => ({
    text: claim.text,
    label: claim.kind === 'product_claim' ? 'Brand claim' as const : 'Opinion' as const,
    origin: claim.origin,
  }))
  const checked = (article.checkedBrandSentences ?? []).map((sentence) => ({ text: sentence.text, why: CHECKED_WHY[sentence.reason] }))
  return labelled.length + checked.length > 0 ? { labelled, checked } : null
}

/**
 * ENG-980 PR 3 — adds the Brand Kit claims (already filtered by `labelledKitClaims`) that the piece's
 * own text carries word for word, as "from the Brand Kit list". Null when there is nothing to show.
 */
export function withKitClaims(
  review: PieceBrandClaims | null,
  kitClaims: readonly string[],
  pieceText: string,
  brandNames: readonly string[],
): PieceBrandClaims | null {
  const carried = claimsCarriedExactly(pieceText, kitClaims)
    .filter((text) => !(review?.labelled ?? []).some((claim) => claim.text === text))
    .map((text) => ({
      text,
      label: brandClaimKind(text, brandNames) === 'product_claim' ? 'Brand claim' as const : 'Opinion' as const,
      origin: 'brand_kit' as const,
    }))
  if (carried.length === 0) return review
  return { labelled: [...(review?.labelled ?? []), ...carried], checked: review?.checked ?? [] }
}

/** Every string inside a stored value, a few levels deep (a text piece's body fields). */
function stringsIn(value: unknown, depth = 0): string[] {
  if (typeof value === 'string') return [value]
  if (depth > 3 || !value || typeof value !== 'object') return []
  return Object.values(value as Record<string, unknown>).flatMap((inner) => stringsIn(inner, depth + 1))
}

/** The words a reader sees on a piece: its slides and caption, or its text body. */
export function pieceReaderText(carouselCopy: unknown, content: unknown): string {
  const copy = carouselCopy && typeof carouselCopy === 'object' ? carouselCopy as { slides?: unknown; caption?: unknown } : {}
  const slides = Array.isArray(copy.slides) ? copy.slides : []
  const slideText = slides.flatMap((slide) => {
    const fields = slide && typeof slide === 'object' ? (slide as { content?: Record<string, unknown> }).content ?? {} : {}
    return [fields.headline, fields.body, fields.secondary_body].filter((value): value is string => typeof value === 'string')
  })
  return [...slideText, typeof copy.caption === 'string' ? copy.caption : '', ...stringsIn(content)].join('\n')
}
