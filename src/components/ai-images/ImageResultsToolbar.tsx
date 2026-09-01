'use client'

import { Grid2X2, LayoutList } from 'lucide-react'
import { cn } from '@/lib/utils'

export type ImageResultSort = 'newest' | 'oldest'
export type ImageResultView = 'grid' | 'list'

interface Props {
  resultCount: number
  sort?: ImageResultSort
  view?: ImageResultView
  onSortChange?: (sort: ImageResultSort) => void
  onViewChange?: (view: ImageResultView) => void
  compact?: boolean
}

export function ImageResultsToolbar({
  resultCount,
  sort = 'newest',
  view = 'grid',
  onSortChange,
  onViewChange,
  compact = false,
}: Props) {
  return (
    <div className={cn('flex items-center justify-between gap-3 border-b border-border bg-background', compact ? 'px-4 py-2' : 'px-6 py-3')}>
      <div className="min-w-0">
        <h2 className="font-sans text-base font-semibold text-foreground">Creations</h2>
        <p className="text-xs text-muted-foreground">{resultCount} {resultCount === 1 ? 'image' : 'images'}</p>
      </div>
      <div className="flex items-center gap-2">
        <label className="sr-only" htmlFor="image-results-sort">Sort images</label>
        <select
          id="image-results-sort"
          aria-label="Sort images"
          value={sort}
          onChange={(event) => onSortChange?.(event.target.value as ImageResultSort)}
          className="h-9 rounded-md border border-border bg-background px-2 text-xs text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <option value="newest">Newest</option>
          <option value="oldest">Oldest</option>
        </select>
        <div className="flex border border-border" aria-label="Image result layout">
          <button
            type="button"
            aria-label="Grid view"
            aria-pressed={view === 'grid'}
            onClick={() => onViewChange?.('grid')}
            className={cn('flex h-9 w-9 items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', view === 'grid' ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent')}
          >
            <Grid2X2 className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="List view"
            aria-pressed={view === 'list'}
            onClick={() => onViewChange?.('list')}
            className={cn('flex h-9 w-9 items-center justify-center border-l border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', view === 'list' ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent')}
          >
            <LayoutList className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  )
}
