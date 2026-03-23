'use client'

import { useState } from 'react'
import { ContentFeed } from '@/components/workspace/ContentFeed'
import { ContentFeedFilters } from '@/components/workspace/ContentFeedFilters'

/**
 * Content Library tab — full-width browsable content view.
 * Reuses the same ContentFeed component as Chat + Feed but without the chat panel.
 */
export default function WorkspaceLibraryPage() {
  const [statusFilter, setStatusFilter] = useState('all')
  const [formatFilter, setFormatFilter] = useState('all')

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <div className="px-5 py-4 border-b border-black/10 bg-card flex items-center gap-3 flex-shrink-0">
        <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-sm font-semibold mr-auto">
          Content Library
        </h3>
        <ContentFeedFilters
          statusFilter={statusFilter}
          formatFilter={formatFilter}
          onStatusChange={setStatusFilter}
          onFormatChange={setFormatFilter}
        />
      </div>

      <ContentFeed statusFilter={statusFilter} formatFilter={formatFilter} />
    </div>
  )
}
