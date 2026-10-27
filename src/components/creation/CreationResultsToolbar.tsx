'use client'

import { Grid2X2, LayoutList } from 'lucide-react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { cn } from '@/lib/utils'
import { PlainButton } from '@/components/ui/plain-button'

export type CreationResultSort = 'newest' | 'oldest'
export type CreationResultView = 'grid' | 'list'

interface Props {
  resultCount: number
  itemLabel: 'image' | 'video' | 'voiceover' | 'track'
  sort?: CreationResultSort
  view?: CreationResultView
  onSortChange?: (sort: CreationResultSort) => void
  onViewChange?: (view: CreationResultView) => void
  compact?: boolean
  showViewToggle?: boolean
}

export function CreationResultsToolbar({
  resultCount,
  itemLabel,
  sort = 'newest',
  view = 'grid',
  onSortChange,
  onViewChange,
  compact = false,
  showViewToggle = true,
}: Props) {
  const pluralLabel = `${itemLabel}s`

  return (
    <div className={cn('flex items-center justify-between gap-3 border-b border-border bg-background', compact ? 'px-4 py-2' : 'px-6 py-3')}>
      <div className="min-w-0">
        <h2 className="font-sans text-base font-semibold text-foreground">Creations</h2>
        <p className="text-xs text-muted-foreground">{resultCount} {resultCount === 1 ? itemLabel : pluralLabel}</p>
      </div>
      <div className="flex items-center gap-2">
        <Select value={sort} onValueChange={(value) => onSortChange?.(value as CreationResultSort)}>
          <SelectTrigger
            aria-label={`Sort ${pluralLabel}`}
            className="h-9 w-[7.25rem] rounded-lg border-border bg-card px-3 text-xs text-foreground shadow-none"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end" className="theme-creator rounded-lg border-border bg-popover shadow-lg">
            <SelectItem value="newest" className="rounded-md text-xs">Newest</SelectItem>
            <SelectItem value="oldest" className="rounded-md text-xs">Oldest</SelectItem>
          </SelectContent>
        </Select>
        {showViewToggle && <div className="flex overflow-hidden rounded-lg border border-border" aria-label={`${itemLabel[0].toUpperCase()}${itemLabel.slice(1)} result layout`}>
          <PlainButton
            aria-label="Grid view"
            aria-pressed={view === 'grid'}
            onClick={() => onViewChange?.('grid')}
            className={cn('flex h-9 w-9 items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', view === 'grid' ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent')}
          >
            <Grid2X2 className="h-4 w-4" aria-hidden="true" />
          </PlainButton>
          <PlainButton
            aria-label="List view"
            aria-pressed={view === 'list'}
            onClick={() => onViewChange?.('list')}
            className={cn('flex h-9 w-9 items-center justify-center border-l border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', view === 'list' ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent')}
          >
            <LayoutList className="h-4 w-4" aria-hidden="true" />
          </PlainButton>
        </div>}
      </div>
    </div>
  )
}
