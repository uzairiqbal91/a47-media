import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { createServiceClient } from '@/lib/supabase/server'
import { AdThumb } from '@/components/mission-control/ads/AdBits'
import { RecipeApprovalBadge } from '@/components/mission-control/ads/RecipeBits'
import { ReviewTabs } from '@/components/mission-control/ads/ReviewTabs'
import { signAdFiles } from '@/lib/ads/ad-library-data'
import { loadRecipeList, loadRecipeReviews, type RecipeListItem } from '@/lib/ads/ad-library-recipe-data'
import { approvalOf, latestRecipeReviewByAd, type RecipeApproval, type RecipeReview } from '@/lib/ads/ad-library-recipe-review'
import { AD_SOURCE_LABELS } from '@/lib/ads/ad-library-view'
import { requireStaff } from '../../require-staff'

/**
 * `/mission-control/ads/review/recipes` — ENG-1942, staff only: every competitor ad's recipe
 * (ENG-1881), with its Keep / Fix / Drop verdict. Only kept recipes go to the ad planner.
 */
export const dynamic = 'force-dynamic'

const ORDER: RecipeApproval[] = ['none', 'stale', 'fix', 'kept', 'drop']

function RecipeRow({ item, latest, approval, thumb }: { item: RecipeListItem; latest: RecipeReview | null; approval: RecipeApproval; thumb: string | null }) {
  return (
    <li className="border-b last:border-0">
      <Link
        href={`/mission-control/ads/review/recipes/${item.adItemId}`}
        className="flex gap-3 rounded-sm py-3 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        data-testid={`recipe-row-${item.adItemId}`}
      >
        <div className="aspect-[9/16] w-14 shrink-0 overflow-hidden rounded-sm bg-muted sm:w-16">
          <AdThumb url={thumb} mediaType="IMAGE" label={`${item.advertiser ?? 'Ad'} first shot`} />
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-foreground break-words">{item.advertiser ?? 'Unknown advertiser'}</span>
            <RecipeApprovalBadge approval={approval} />
          </div>
          <p className="text-xs text-muted-foreground tabular-nums">
            {item.category} · {AD_SOURCE_LABELS[item.source] ?? item.source}
            {item.lengthSeconds != null ? ` · ${item.lengthSeconds} s` : item.kind === 'still' ? ' · still' : ''}
            {item.templateName ? ` · ${item.templateName}` : ''}
          </p>
          {latest?.comment && <p className="text-sm text-foreground line-clamp-2 break-words">{latest.comment}</p>}
        </div>
      </Link>
    </li>
  )
}

export default async function MissionControlRecipeListPage() {
  await requireStaff('mission-control/ads/review/recipes')

  const service = await createServiceClient()
  const [{ items, error }, { reviews, available }] = await Promise.all([loadRecipeList(service), loadRecipeReviews(service)])
  const latest = latestRecipeReviewByAd(reviews)
  const rows = items
    .map((item) => {
      const l = latest.get(item.adItemId) ?? null
      return { item, latest: l, approval: approvalOf(l, item.updatedAt) }
    })
    .sort((a, b) => ORDER.indexOf(a.approval) - ORDER.indexOf(b.approval))
  const thumbs = await signAdFiles(service, items.flatMap((i) => (i.thumbPath ? [i.thumbPath] : [])))
  const kept = rows.filter((r) => r.approval === 'kept').length
  const checked = rows.filter((r) => r.approval !== 'none').length

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="space-y-3">
          <Link
            href="/mission-control/ads"
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
            Ad library
          </Link>
          <div>
            <h1 className="type-heading-sm lg:type-heading-md text-foreground">Ad review</h1>
            <p className="text-sm text-muted-foreground mt-1">
              Recipes: how we would remake each competitor ad. Keep, Fix or Drop each one. Only kept recipes go to the ad
              planner. Staff only.
            </p>
          </div>
          <ReviewTabs current="recipes" />
          {!error && (
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {items.length} recipes · {checked} checked · {kept} kept
            </p>
          )}
          {!available && (
            <p className="text-sm text-muted-foreground">Recipe reviews aren&apos;t set up on this database yet, so no recipe is kept.</p>
          )}
        </div>

        {error ? (
          <p className="text-sm text-destructive">{error}</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No recipes yet.</p>
        ) : (
          <ul role="list" aria-label="Recipes">
            {rows.map((r) => (
              <RecipeRow
                key={r.item.adItemId}
                item={r.item}
                latest={r.latest}
                approval={r.approval}
                thumb={r.item.thumbPath ? (thumbs.get(r.item.thumbPath) ?? null) : null}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
