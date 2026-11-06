import Link from 'next/link'
import { ArrowLeft, Search } from 'lucide-react'
import { createServiceClient } from '@/lib/supabase/server'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { AdThumb, CopyableBadge, ScoreBadge, fmtCount, fmtRate } from '@/components/mission-control/ads/AdBits'
import { loadAdLibrary, loadBreakdownIds, signAdFiles } from '@/lib/ads/ad-library-data'
import { scoreAdLibrary, type AdScore } from '@/lib/ads/ad-library-score'
import {
  AD_MEDIA_LABELS,
  AD_SORTS,
  AD_SORT_LABELS,
  AD_SOURCE_LABELS,
  adLibraryHref,
  distinctValues,
  parseAdLibraryParams,
  viewAdLibrary,
  type AdLibraryRow,
} from '@/lib/ads/ad-library-view'
import { requireStaff } from './require-staff'

/**
 * `/mission-control/ads` — ENG-1883, staff only and read-only: the competitor ad library (ENG-1875),
 * with the worth-copying score, the "can we make it?" filter, and whether a recipe (ENG-1881) exists.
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

function AdRowItem({ row, score, thumb, hasRecipe }: { row: AdLibraryRow; score: AdScore; thumb: string | null; hasRecipe: boolean }) {
  const hook = (row.labels?.hook as { description?: string } | undefined)?.description
  const format = typeof row.labels?.format === 'string' ? row.labels.format : null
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
            <CopyableBadge result={score.copyable.result} />
            {hasRecipe && <span className="text-xs text-muted-foreground">Recipe</span>}
          </div>
          <p className="text-xs text-muted-foreground">
            {row.category} · {AD_SOURCE_LABELS[row.source] ?? row.source} · {AD_MEDIA_LABELS[row.mediaType ?? ''] ?? 'Unknown'}
            {format ? ` · ${format}` : ''}
          </p>
          {hook && <p className="text-sm text-foreground line-clamp-2">{hook}</p>}
          <p className="text-xs text-muted-foreground tabular-nums">
            Plays {fmtCount(row.plays)} · Eng. {fmtRate(row.engagementRate)} · Days {row.daysRunning ?? '–'} · Versions{' '}
            {row.versions ?? '–'}
          </p>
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
  let recipeIds = new Set<string>()
  let loadError: string | null = null
  try {
    ;[rows, recipeIds] = await Promise.all([loadAdLibrary(service), loadBreakdownIds(service)])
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
              Competitor ads kept for research. Staff only. Sorted by how worth copying they look, with a check on whether we
              could make one like it.
            </p>
          </div>
        </div>

        <form method="get" action="/mission-control/ads" className="space-y-3" aria-label="Filter ads">
          <label className="relative block">
            <span className="sr-only">Search ads</span>
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input name="q" defaultValue={params.q ?? ''} placeholder="Search advertiser, text, hook or trend" className="pl-9" />
          </label>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
            <FilterSelect name="category" label="Category" value={params.category} options={categories} />
            <FilterSelect name="source" label="Source" value={params.source} options={sources} />
            <FilterSelect name="media" label="Media" value={params.media} options={media} />
            <FilterSelect name="advertiser" label="Advertiser" value={params.advertiser} options={advertisers} />
            <FilterSelect
              name="copyable"
              label="Can we make it?"
              value={params.copyable}
              options={[
                ['pass', 'Can make'],
                ['check', 'Check by hand'],
                ['fail', "Can't make"],
              ]}
            />
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Sort by
              <select name="sort" defaultValue={params.sort} className={selectClass}>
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
            <span className="text-sm text-muted-foreground" aria-live="polite">
              {view.total} of {rows.length} ads
            </span>
          </div>
        </form>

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
                hasRecipe={recipeIds.has(row.id)}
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
