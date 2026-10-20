'use client'

import { Grid2X2, Heart, LayoutList, Search } from 'lucide-react'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { MediaSort, MediaType, SocialLibraryFilter } from '@/lib/media-library/types'
import { cn } from '@/lib/utils'

export interface LibraryFilters {
  type: MediaType | 'all'
  favorite: boolean
  query: string
  social?: SocialLibraryFilter
  sort: MediaSort
}

const tabs: Array<{ value: LibraryFilters['type']; label: string }> = [
  { value: 'all', label: 'All' }, { value: 'image', label: 'Images' },
  { value: 'video', label: 'Videos' }, { value: 'voice', label: 'Audio' },
]

export function LibraryToolbar({ filters, onChange, view, onViewChange }: { filters: LibraryFilters; onChange: (next: LibraryFilters) => void; view: 'grid' | 'list'; onViewChange: (view: 'grid' | 'list') => void }) {
  return <div className="space-y-4">
    <label className="relative block">
      <Search aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
      <span className="sr-only">Search creations</span>
      <input aria-label="Search creations" type="search" value={filters.query} onChange={(event) => onChange({ ...filters, query: event.target.value })} placeholder="Search your creations" className="h-12 w-full rounded-full border border-border bg-card pl-12 pr-4 text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring" />
    </label>
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1 overflow-x-auto pb-1" role="tablist" aria-label="Media type">
        <div className="flex min-w-max gap-1 px-1">
          {tabs.map((tab) => <button key={tab.value} type="button" role="tab" aria-selected={!filters.favorite && filters.type === tab.value} onClick={() => onChange({ ...filters, type: tab.value, favorite: false })} className={cn('min-h-11 rounded-full px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-4 sm:text-base', !filters.favorite && filters.type === tab.value ? 'bg-primary/10 text-primary' : 'text-foreground hover:bg-muted hover:text-primary')}>
            {tab.label}
          </button>)}
          <button type="button" role="tab" aria-selected={filters.favorite} onClick={() => onChange({ ...filters, type: 'all', favorite: true })} className={cn('inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:gap-2 sm:px-4 sm:text-base', filters.favorite ? 'bg-primary/10 text-primary' : 'text-foreground hover:bg-muted hover:text-primary')}>
            <Heart className="h-4 w-4 sm:h-5 sm:w-5" aria-hidden="true" /> Favourites
          </button>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Select value={filters.sort} onValueChange={(value) => onChange({ ...filters, sort: value as MediaSort })}>
          <SelectTrigger aria-label="Sort library" className="h-9 w-[7.25rem] rounded-lg border-border bg-card px-3 text-xs text-foreground shadow-none">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start" className="theme-creator rounded-lg border-border bg-popover shadow-lg">
            <SelectItem value="newest" className="rounded-md text-xs">Newest</SelectItem>
            <SelectItem value="oldest" className="rounded-md text-xs">Oldest</SelectItem>
          </SelectContent>
        </Select>
        <div className="flex overflow-hidden rounded-lg border border-border" aria-label="Library layout">
          <button type="button" aria-label="Grid view" aria-pressed={view === 'grid'} onClick={() => onViewChange('grid')} className={cn('flex h-9 w-9 items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', view === 'grid' ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent')}>
            <Grid2X2 className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" aria-label="List view" aria-pressed={view === 'list'} onClick={() => onViewChange('list')} className={cn('flex h-9 w-9 items-center justify-center border-l border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', view === 'list' ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent')}>
            <LayoutList className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  </div>
}
