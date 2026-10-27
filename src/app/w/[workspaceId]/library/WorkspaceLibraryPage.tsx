'use client'

import { useState } from 'react'
import { List, LayoutGrid } from 'lucide-react'
import { ContentFeed } from '@/components/workspace/ContentFeed'
import { ContentFeedFilters } from '@/components/workspace/ContentFeedFilters'
import { PlainButton } from '@/components/ui/plain-button'
import { cn } from '@/lib/utils'

export default function WorkspaceLibraryPage() {
  const [statusFilter, setStatusFilter] = useState('all')
  const [formatFilter, setFormatFilter] = useState('all')
  const [sourceFilter, setSourceFilter] = useState('all')
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list')

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <div className="px-5 py-3 lg:py-4 border-b border-border bg-card flex items-center gap-3 flex-shrink-0">
        {/* The pill directly above already names this screen "Feed" on a phone (KTD11 — Feed and
            Content Library are one destination there), so a second heading would be two names for
            one place, stealing a row from a screen that has none to spare. */}
        <h3 className="hidden lg:block text-sm font-semibold mr-auto">
          Content Library
        </h3>
        {/* Below `lg` the filters get their own scrolling strip instead of sharing the heading's
            row: three selects at the 44px floor do not fit beside a title at 390px, and letting
            the STRIP scroll is what keeps the PAGE from scrolling sideways. */}
        <div className="flex flex-1 items-center gap-2 overflow-x-auto no-scrollbar lg:flex-none lg:overflow-visible">
        <ContentFeedFilters
          statusFilter={statusFilter}
          formatFilter={formatFilter}
          sourceFilter={sourceFilter}
          onStatusChange={setStatusFilter}
          onFormatChange={setFormatFilter}
          onSourceChange={setSourceFilter}
        />
        </div>
        {/* Hidden below `sm`, where `ContentFeed`'s grid (`sm:grid-cols-2`) already renders a single
            column — so the toggle changes nothing there and only costs header room. It stays for
            the 640-1024px tablet band, where two columns genuinely render. */}
        <div className="hidden sm:flex items-center rounded-md border border-border p-0.5 flex-shrink-0" role="group" aria-label="View mode">
          <PlainButton
            onClick={() => setViewMode('list')}
            aria-pressed={viewMode === 'list'}
            aria-label="List view"
            className={cn(
              'flex h-7 w-7 items-center justify-center rounded transition-colors',
              viewMode === 'list' ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <List className="h-4 w-4" />
          </PlainButton>
          <PlainButton
            onClick={() => setViewMode('grid')}
            aria-pressed={viewMode === 'grid'}
            aria-label="Grid view"
            className={cn(
              'flex h-7 w-7 items-center justify-center rounded transition-colors',
              viewMode === 'grid' ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <LayoutGrid className="h-4 w-4" />
          </PlainButton>
        </div>
      </div>

      <ContentFeed statusFilter={statusFilter} formatFilter={formatFilter} sourceFilter={sourceFilter} viewMode={viewMode} />
    </div>
  )
}
