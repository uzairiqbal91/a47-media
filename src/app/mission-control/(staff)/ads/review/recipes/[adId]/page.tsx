import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, ExternalLink } from 'lucide-react'
import { createServiceClient } from '@/lib/supabase/server'
import { VerdictBadge } from '@/components/mission-control/ads/AdBits'
import { RecipeApprovalBadge, RecipeLinesView, RecipeTimeline, ShotStrip } from '@/components/mission-control/ads/RecipeBits'
import { RecipeReviewForm } from '@/components/mission-control/ads/RecipeReviewForm'
import { ReviewTabs } from '@/components/mission-control/ads/ReviewTabs'
import { loadAdBreakdown, loadAdLibraryItem, signAdFiles } from '@/lib/ads/ad-library-data'
import { loadRecipeReviews, signRecipeFrames } from '@/lib/ads/ad-library-recipe-data'
import { approvalOf, currentLines } from '@/lib/ads/ad-library-recipe-review'
import { AD_MEDIA_LABELS, AD_SOURCE_LABELS } from '@/lib/ads/ad-library-view'
import { requireStaff } from '../../../require-staff'
import { saveRecipeReview } from './actions'

/**
 * `/mission-control/ads/review/recipes/[adId]` — ENG-1942, staff only: one competitor ad's recipe to
 * approve. Shows the stored video or images (signed links, an hour at most), one frame per shot
 * with the recipe's shots under it (ENG-2019), the timeline, the recipe's lines as they stand now,
 * the Keep / Fix / Drop form, and every saved review, newest first.
 */
export const dynamic = 'force-dynamic'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dubai' })

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold text-foreground">{title}</h2>
      {children}
    </section>
  )
}

export default async function MissionControlRecipeReviewPage({ params }: { params: Promise<{ adId: string }> }) {
  await requireStaff('mission-control/ads/review/recipes/detail')

  const { adId } = await params
  if (!UUID_RE.test(adId)) notFound()

  const service = await createServiceClient()
  const [row, breakdown, { reviews, available }] = await Promise.all([
    loadAdLibraryItem(service, adId),
    loadAdBreakdown(service, adId),
    loadRecipeReviews(service, adId),
  ])
  if (!row || !breakdown) notFound()

  const recipe = breakdown.recipe
  const latest = reviews[0] ?? null
  const approval = approvalOf(latest, breakdown.updatedAt)
  const lines = currentLines(recipe, latest)
  const [fileUrls, frameUrls] = await Promise.all([signAdFiles(service, row.storagePaths), signRecipeFrames(service, recipe)])
  const isVideo = row.mediaType === 'VIDEO'

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <Link
          href="/mission-control/ads/review/recipes"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          Recipes
        </Link>
        <ReviewTabs current="recipes" />

        <div className="space-y-2">
          <h1 className="type-heading-sm lg:type-heading-md text-foreground break-words">{row.advertiser ?? 'Unknown advertiser'}</h1>
          <p className="text-sm text-muted-foreground">
            {row.category} · {AD_SOURCE_LABELS[row.source] ?? row.source} · {AD_MEDIA_LABELS[row.mediaType ?? ''] ?? 'Unknown'}
            {row.lengthSeconds != null ? ` · ${row.lengthSeconds} s` : ''}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <RecipeApprovalBadge approval={approval} />
            {approval === 'stale' && (
              <span className="text-sm text-muted-foreground">The recipe was rebuilt after it was kept. Check it again.</span>
            )}
          </div>
        </div>

        <div className="grid gap-6 md:grid-cols-[minmax(0,360px)_1fr]">
          <div className="space-y-3">
            {row.storagePaths.length === 0 && <p className="text-sm text-muted-foreground">No stored file for this ad.</p>}
            {row.storagePaths.map((path, i) => {
              const url = fileUrls.get(path) ?? null
              if (!url) {
                return (
                  <p key={path} className="text-sm text-destructive">
                    This file couldn&apos;t be loaded.
                  </p>
                )
              }
              return isVideo && /\.(mp4|mov|webm)$/i.test(path) ? (
                <video
                  key={path}
                  src={url}
                  controls
                  playsInline
                  preload="metadata"
                  className="mx-auto w-full max-h-[70vh] max-w-sm rounded-sm bg-muted"
                  aria-label={`${row.advertiser ?? 'Ad'} video`}
                />
              ) : (
                // Signed links to a private bucket: next/image would cache them past their expiry.
                // eslint-disable-next-line @next/next/no-img-element
                <img key={path} src={url} alt={`${row.advertiser ?? 'Ad'} image ${i + 1}`} className="w-full rounded-sm bg-muted" />
              )
            })}
            <p className="text-xs text-muted-foreground">Links to the files expire within an hour. Reload the page for new ones.</p>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {row.link && (
                <a href={row.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">
                  Open the original <ExternalLink className="size-3.5" aria-hidden="true" />
                </a>
              )}
              <Link href={`/mission-control/ads/${row.id}`} className="text-primary underline-offset-4 hover:underline">
                Full recipe in the Ad library
              </Link>
            </div>
          </div>

          <div className="space-y-6 min-w-0">
            <Section title="Our version (as it stands)">
              <RecipeLinesView lines={lines} />
            </Section>

            <Section title="Your review">
              {available ? (
                <RecipeReviewForm adItemId={row.id} basedOn={latest?.id ?? ''} lines={lines} action={saveRecipeReview} />
              ) : (
                <p className="text-sm text-muted-foreground">Recipe reviews aren&apos;t set up on this database yet.</p>
              )}
            </Section>
          </div>
        </div>

        <Section title={recipe.kind === 'video' ? 'Shots' : 'Images'}>
          <ShotStrip recipe={recipe} urls={frameUrls} />
        </Section>

        <Section title="Timeline">
          <RecipeTimeline recipe={recipe} lines={lines} />
        </Section>

        <Section title="Saved reviews">
          {reviews.length === 0 ? (
            <p className="text-sm text-muted-foreground">No reviews yet.</p>
          ) : (
            <ul role="list" aria-label="Saved reviews" className="space-y-3">
              {reviews.map((r) => (
                <li key={r.id} className="space-y-1 rounded-sm border p-3 text-sm" data-testid={`saved-recipe-review-${r.id}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <VerdictBadge verdict={r.verdict} />
                    <span className="text-muted-foreground">
                      {r.reviewerName ?? 'Staff'} · {dateFmt.format(new Date(r.createdAt))}
                    </span>
                  </div>
                  {r.comment && <p className="whitespace-pre-wrap break-words text-foreground">{r.comment}</p>}
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </div>
  )
}
