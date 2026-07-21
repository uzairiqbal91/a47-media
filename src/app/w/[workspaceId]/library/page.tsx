'use client'

import { useState } from 'react'
import { List, LayoutGrid } from 'lucide-react'
import { ContentFeed } from '@/components/workspace/ContentFeed'
import { ContentFeedFilters } from '@/components/workspace/ContentFeedFilters'
import { cn } from '@/lib/utils'

/**
 * Content Library tab — full-width browsable content view.
 * Reuses the same ContentFeed component as Chat + Feed but without the chat panel.
 */
export default function WorkspaceLibraryPage() {
  const [statusFilter, setStatusFilter] = useState('all')
  const [formatFilter, setFormatFilter] = useState('all')
  const [sourceFilter, setSourceFilter] = useState('all')
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list')

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <div className="px-5 py-4 border-b border-black/10 bg-card flex items-center gap-3 flex-shrink-0">
        <h3 className="font-display text-sm font-semibold mr-auto">
          Content Library
        </h3>
        <ContentFeedFilters
          statusFilter={statusFilter}
          formatFilter={formatFilter}
          sourceFilter={sourceFilter}
          onStatusChange={setStatusFilter}
          onFormatChange={setFormatFilter}
          onSourceChange={setSourceFilter}
        />
        {/* List / grid view toggle */}
        <div className="flex items-center rounded-md border border-border p-0.5" role="group" aria-label="View mode">
          <button
            type="button"
            onClick={() => setViewMode('list')}
            aria-pressed={viewMode === 'list'}
            aria-label="List view"
            className={cn(
              'flex h-7 w-7 items-center justify-center rounded transition-colors',
              viewMode === 'list' ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <List className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setViewMode('grid')}
            aria-pressed={viewMode === 'grid'}
            aria-label="Grid view"
            className={cn(
              'flex h-7 w-7 items-center justify-center rounded transition-colors',
              viewMode === 'grid' ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <LayoutGrid className="h-4 w-4" />
          </button>
        </div>
      </div>

      <ContentFeed statusFilter={statusFilter} formatFilter={formatFilter} sourceFilter={sourceFilter} viewMode={viewMode} />
    </div>
  )
}
