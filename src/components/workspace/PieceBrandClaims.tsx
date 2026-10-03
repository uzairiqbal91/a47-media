'use client'

/**
 * ENG-980 — near Sources: the lines the operator wrote about their own brand, and how each is
 * treated. A labelled line ("Opinion" / "Brand claim") is the brand's own and is not fact-checked
 * against the news; a line about the brand that stays checked (a competitor, a health, money or legal
 * claim, news reported, a regulated client) needs a source or a person's approval. The label is for
 * the team only: it is never printed on the post.
 *
 * Built on the server from the piece's grounding row (`brand-claims-review.ts`). Type-only imports.
 */
import type { PieceBrandClaims as PieceBrandClaimsData } from '@/lib/content/brand-claims-review'

export function PieceBrandClaims({ claims }: { claims?: PieceBrandClaimsData | null }) {
  if (!claims || (claims.labelled.length === 0 && claims.checked.length === 0)) return null
  return (
    <div className="space-y-2" data-testid="piece-brand-claims">
      <p className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        Brand claims ({claims.labelled.length + claims.checked.length})
      </p>
      {claims.labelled.length > 0 && (
        <ul className="space-y-1.5">
          {claims.labelled.map((claim) => (
            <li key={claim.text} className="flex items-baseline gap-2 text-[13px]">
              <span className="shrink-0 rounded-full border border-black/10 bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
                {claim.label}
              </span>
              <span className="min-w-0">
                {claim.text}
                <span className="block text-[11px] text-muted-foreground">
                  {claim.origin === 'brand_kit' ? 'From the Brand Kit list.' : "The operator's own words."} Not fact-checked against the news.
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {claims.checked.length > 0 && (
        <ul className="space-y-1.5">
          {claims.checked.map((sentence) => (
            <li key={sentence.text} className="flex items-baseline gap-2 text-[13px]">
              <span className="shrink-0 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-950">
                Checked
              </span>
              <span className="min-w-0">
                {sentence.text}
                <span className="block text-[11px] text-muted-foreground">{sentence.why}. It needs a source or your approval.</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-[11px] text-muted-foreground">These labels are for your team. They are not printed on the post.</p>
    </div>
  )
}
