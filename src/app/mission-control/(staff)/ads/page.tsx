import Link from 'next/link'
import { ArrowLeft, Search } from 'lucide-react'
import { createServiceClient } from '@/lib/supabase/server'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { AdTagKey, AdTags, AdThumb, ScoreBadge, TrendingSoundTag, fmtCount, fmtRate } from '@/components/mission-control/ads/AdBits'
import { AdFiltersToggle } from '@/components/mission-control/ads/AdFiltersToggle'
import { RecipeApprovalBadge } from '@/components/mission-control/ads/RecipeBits'
import { loadAdLibrary, loadAdSoundStats, loadBreakdownIds, loadRecipeSoundHeard, signAdFiles } from '@/lib/ads/ad-library-data'
import { loadRecipeReviews } from '@/lib/ads/ad-library-recipe-data'
import { approvalOf, latestRecipeReviewByAd, type RecipeApproval, type RecipeReview } from '@/lib/ads/ad-library-recipe-review'
import { AD_TYPES, scoreAdLibrary, type AdScore } from '@/lib/ads/ad-library-score'
import { AD_ANGLES, AD_ANGLE_LABELS, AD_TONES, AD_TONE_LABELS, adAngleToneOf } from '@/lib/ads/ad-angle-tone'
import { AD_SOUND_FILTERS, AD_SOUND_FILTER_LABELS, fmtAdSound } from '@/lib/ads/ad-sound'
import { soundCheckPaused } from '@/lib/ads/ad-sound-check'
import { AD_KINDS, AD_KIND_LABELS } from '@/lib/ads/ad-deep-breakdown'
import { AD_LIBRARY_MONTHLY_CEILING_USD, autoSpendThisMonth } from '../../../../../scripts/ad-research/ad-library-ceiling.mjs'
import {
  AD_MEDIA_LABELS,
  AD_PAID_METRICS_NOTE,
  AD_SORTS,
  AD_SORT_LABELS,
  AD_SOURCE_LABELS,
  AD_TYPE_LABELS,
  adLibraryHref,
  autoAdSort,
  distinctValues,
  parseAdLibraryParams,
  viewAdLibrary,
  withAdSounds,
  type AdLibraryRow,
} from '@/lib/ads/ad-library-view'
import { requireStaff } from './require-staff'

/**
 * `/mission-control/ads` — ENG-1883, staff only and read-only: the competitor ad library (ENG-1875),
 * with the worth-copying score, and whether a recipe (ENG-1881) exists.
 * ENG-1892: each row is tagged paid ad, brand post or trend post (plus "Not an ad" and "Famous /
 * character"), with a Type filter and paid ads first by default.
 * ENG-2008: each row shows its angle and tone, with filters for both and for a minimum engagement
 * rate or days running. Paid ads say which numbers aren't public instead of showing dashes.
 * ENG-2480: each TikTok row shows its sound (song, how many videos use it, trending), with a Sound filter.
 * Staff-gated like `/mission-control/costs`: the `is_staff` RPC, failing closed to `/dashboard`.
 * These are other brands' ads: nothing here is written to any brand's Knowledge or own copy.
 */
export const dynamic = 'force-dynamic'

const selectClass =
  'min-h-11 w-full rounded-sm border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

function FilterSelect({
  name,
  label,
  value,
  options,
}: {
  name: string
  label: string
  value: string | null
  options: Array<[string, string]>
}) {
  return (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      {label}
      <select name={name} defaultValue={value ?? ''} className={selectClass}>
        <option value="">All</option>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </label>
  )
}

function MinInput({ name, label, value, hint }: { name: string; label: string; value: number | null; hint: string }) {
  return (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      {label}
      <Input name={name} type="number" inputMode="decimal" min={0} step="any" defaultValue={value ?? ''} placeholder="Any" />
      <span>{hint}</span>
    </label>
  )
}

/** ENG-2008: the numbers a row has. Paid ads name what isn't public instead of a row of dashes. */
function AdMetrics({ row }: { row: AdLibraryRow }) {
  if (row.source === 'meta_ad_library') {
    return (
      <p className="text-xs text-muted-foreground tabular-nums">
        Days running {row.daysRunning ?? '–'} · Versions {row.versions ?? '–'} · {AD_PAID_METRICS_NOTE.meta_ad_library}
      </p>
    )
  }
  if (row.source === 'tiktok_creative_center') {
    return (
      <p className="text-xs text-muted-foreground tabular-nums">
        Likes {fmtCount(row.likes)} · CTR {fmtRate(row.ctr ?? null)} · {AD_PAID_METRICS_NOTE.tiktok_creative_center}
      </p>
    )
  }
  return (
    <p className="text-xs text-muted-foreground tabular-nums">
      Plays {fmtCount(row.plays)} · Likes {fmtCount(row.likes)} · Eng. {fmtRate(row.engagementRate)} · Days {row.daysRunning ?? '–'}
    </p>
  )
}

/** `recipe`: the recipe's approval (ENG-1942), or null when the ad has no recipe. */
function AdRowItem({ row, score, thumb, recipe }: { row: AdLibraryRow; score: AdScore; thumb: string | null; recipe: RecipeApproval | null }) {
  const hook = (row.labels?.hook as { description?: string } | undefined)?.description
  const format = typeof row.labels?.format === 'string' ? row.labels.format : null
  const { angle, tone } = adAngleToneOf(row.labels)
  const sound = fmtAdSound(row.sound)
  return (
    <li className="border-b last:border-0">
      <Link
        href={`/mission-control/ads/${row.id}`}
        className="flex gap-3 py-3 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
        data-testid={`ad-row-${row.id}`}
      >
        <div className="size-20 shrink-0 overflow-hidden rounded-sm bg-muted sm:size-24">
          <AdThumb url={thumb} mediaType={row.mediaType} label={`${row.advertiser ?? 'Ad'} thumbnail`} />
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-foreground truncate">{row.advertiser ?? 'Unknown advertiser'}</span>
            <AdTags source={row.source} labels={row.labels} />
            {row.sound?.trending && <TrendingSoundTag />}
            {recipe && (
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                Recipe <RecipeApprovalBadge approval={recipe} />
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {row.category} · {AD_SOURCE_LABELS[row.source] ?? row.source} · {AD_MEDIA_LABELS[row.mediaType ?? ''] ?? 'Unknown'}
            {format ? ` · ${format}` : ''}
          </p>
          {(angle || tone) && (
            <p className="text-xs text-foreground" data-testid={`ad-angle-tone-${row.id}`}>
              {angle ? AD_ANGLE_LABELS[angle.value] : 'No angle yet'} · {tone ? AD_TONE_LABELS[tone.value] : 'No tone yet'}
            </p>
          )}
          {sound && (
            <p className="text-xs text-muted-foreground" data-testid={`ad-sound-${row.id}`}>
              Sound: {sound}
            </p>
          )}
          {hook && <p className="text-sm text-foreground line-clamp-2">{hook}</p>}
          <AdMetrics row={row} />
        </div>
        <div className="shrink-0">
          <ScoreBadge score={score.score} />
        </div>
      </Link>
    </li>
  )
}

export default async function MissionControlAdsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  await requireStaff('mission-control/ads')

  const params = parseAdLibraryParams(await searchParams)
  const service = await createServiceClient()
  let rows: AdLibraryRow[] = []
  let recipeIds = new Map<string, string | null>()
  let latestRecipeReview = new Map<string, RecipeReview>()
  let loadError: string | null = null
  let autoSpend: number | null = null
  try {
    let recipeReviews: RecipeReview[]
    let library: AdLibraryRow[]
    let soundStats: Awaited<ReturnType<typeof loadAdSoundStats>>
    let soundHeard: Map<string, string>
    ;[library, recipeIds, { reviews: recipeReviews }, soundStats, soundHeard, autoSpend] = await Promise.all([
      loadAdLibrary(service),
      loadBreakdownIds(service),
      loadRecipeReviews(service),
      loadAdSoundStats(service),
      loadRecipeSoundHeard(service),
      autoSpendThisMonth(service).catch(() => null),
    ])
    rows = withAdSounds(library, soundStats, soundHeard)
    latestRecipeReview = latestRecipeReviewByAd(recipeReviews)
  } catch (error) {
    console.error('[mission-control/ads] library failed:', error)
    loadError = 'The ad library could not be read. Try again in a minute.'
  }

  const scores = scoreAdLibrary(rows)
  const view = viewAdLibrary(rows, scores, params)
  const thumbs = await signAdFiles(
    service,
    view.rows.map((r) => r.storagePaths[0]).filter(Boolean),
  )

  const categories = distinctValues(rows, (r) => r.category).map((v) => [v, v] as [string, string])
  const sources = distinctValues(rows, (r) => r.source).map((v) => [v, AD_SOURCE_LABELS[v] ?? v] as [string, string])
  const media = distinctValues(rows, (r) => r.mediaType).map((v) => [v, AD_MEDIA_LABELS[v] ?? v] as [string, string])
  const advertisers = distinctValues(rows, (r) => r.advertiser).map((v) => [v, v] as [string, string])
  const activeFilters =
    [params.type, params.category, params.source, params.media, params.advertiser, params.angle, params.tone, params.sound, params.kind, params.q].filter(Boolean)
      .length +
    (params.humour ? 1 : 0) +
    (params.refs ? 1 : 0) +
    (params.minEngagement != null ? 1 : 0) +
    (params.minDays != null ? 1 : 0) +
    (params.sort !== autoAdSort(params) ? 1 : 0)

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="space-y-3">
          <Link
            href="/mission-control"
            className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
            Mission Control
          </Link>
          <div>
            <h1 className="type-heading-sm lg:type-heading-md text-foreground">Ad library</h1>
            <p className="text-sm text-muted-foreground mt-1">
              Competitor ads and posts kept for research. Staff only. Paid ads come first, then brand posts, then trend posts,
              each sorted by how worth copying they look. With a minimum engagement or days running set, the best by that
              number come first.
            </p>
            {soundCheckPaused(autoSpend) && (
              <p className="text-sm text-muted-foreground mt-2" data-testid="ad-sound-paused">
                The weekly sound check is paused: monthly limit reached (${AD_LIBRARY_MONTHLY_CEILING_USD} this month). It starts
                again on the 1st.
              </p>
            )}
          </div>
        </div>

        <AdFiltersToggle activeCount={activeFilters}>
          <form method="get" action="/mission-control/ads" className="space-y-3" aria-label="Filter ads">
            <label className="relative block">
              <span className="sr-only">Search ads</span>
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input name="q" defaultValue={params.q ?? ''} placeholder="Search advertiser, text, hook or trend" className="pl-9" />
            </label>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <FilterSelect
                name="type"
                label="Type"
                value={params.type}
                options={AD_TYPES.map((t) => [t, AD_TYPE_LABELS[t]] as [string, string])}
              />
              <FilterSelect name="category" label="Category" value={params.category} options={categories} />
              <FilterSelect name="source" label="Source" value={params.source} options={sources} />
              <FilterSelect name="media" label="Media" value={params.media} options={media} />
              <FilterSelect name="advertiser" label="Advertiser" value={params.advertiser} options={advertisers} />
              <FilterSelect
                name="angle"
                label="Angle"
                value={params.angle}
                options={AD_ANGLES.map((a) => [a, AD_ANGLE_LABELS[a]] as [string, string])}
              />
              <FilterSelect
                name="tone"
                label="Tone"
                value={params.tone}
                options={AD_TONES.map((t) => [t, AD_TONE_LABELS[t]] as [string, string])}
              />
              <FilterSelect
                name="sound"
                label="Sound"
                value={params.sound}
                options={AD_SOUND_FILTERS.map((f) => [f, AD_SOUND_FILTER_LABELS[f]] as [string, string])}
              />
              <FilterSelect
                name="kind"
                label="Ad type (deep breakdown)"
                value={params.kind}
                options={AD_KINDS.map((k) => [k, (AD_KIND_LABELS as Record<string, string>)[k] ?? k] as [string, string])}
              />
              <FilterSelect name="humour" label="Humour" value={params.humour ? '1' : null} options={[['1', 'Has humour']]} />
              <FilterSelect name="refs" label="Cultural reference" value={params.refs ? '1' : null} options={[['1', 'Has a meme, trend or reference']]} />
              <MinInput
                name="minEng"
                label="Min. engagement %"
                value={params.minEngagement}
                hint="TikTok posts only. Paid ads have none."
              />
              <MinInput name="minDays" label="Min. days running" value={params.minDays} hint="Meta ads, and TikTok posts (days since posted)." />
              <label className="col-span-2 flex flex-col gap-1 text-xs text-muted-foreground">
                Sort by
                <select name="sort" defaultValue={params.sort === autoAdSort(params) ? '' : params.sort} className={selectClass}>
                  <option value="">Best first (paid ads first, or by the minimum you set)</option>
                  {AD_SORTS.map((s) => (
                    <option key={s} value={s}>
                      {AD_SORT_LABELS[s]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" size="sm" className="min-h-11 sm:min-h-9">
                Apply
              </Button>
              <Link href="/mission-control/ads" className="text-sm text-muted-foreground hover:text-foreground">
                Clear
              </Link>
            </div>
          </form>
        </AdFiltersToggle>

        <div className="space-y-2">
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {view.total} of {rows.length} rows
          </p>
          <AdTagKey />
        </div>

        {loadError ? (
          <p className="text-sm text-destructive">{loadError}</p>
        ) : view.total === 0 ? (
          <p className="text-sm text-muted-foreground">No ads match these filters.</p>
        ) : (
          <ul role="list" aria-label="Ads">
            {view.rows.map((row) => (
              <AdRowItem
                key={row.id}
                row={row}
                score={scores.get(row.id)!}
                thumb={thumbs.get(row.storagePaths[0]) ?? null}
                recipe={
                  recipeIds.has(row.id)
                    ? approvalOf(latestRecipeReview.get(row.id) ?? null, recipeIds.get(row.id) ?? null)
                    : null
                }
              />
            ))}
          </ul>
        )}

        {view.pageCount > 1 && (
          <nav className="flex items-center justify-between text-sm" aria-label="Pages">
            {view.page > 1 ? (
              <Link href={adLibraryHref(params, { page: view.page - 1 })} className="rounded-md border px-3 py-2 hover:text-foreground">
                Previous
              </Link>
            ) : (
              <span />
            )}
            <span className="text-muted-foreground">
              Page {view.page} of {view.pageCount}
            </span>
            {view.page < view.pageCount ? (
              <Link href={adLibraryHref(params, { page: view.page + 1 })} className="rounded-md border px-3 py-2 hover:text-foreground">
                Next
              </Link>
            ) : (
              <span />
            )}
          </nav>
        )}
      </div>
    </div>
  )
}
