'use client'

import { useState } from 'react'
import { useWorkspace } from '@/components/workspace/WorkspaceProvider'
import { ChatPanel } from '@/components/workspace/ChatPanel'
import { ContentFeed } from '@/components/workspace/ContentFeed'
import { ContentFeedFilters } from '@/components/workspace/ContentFeedFilters'

/**
 * Default workspace view: Chat + Feed split.
 * Chat panel (Phase 3) + Content Feed (Phase 2).
 */
export default function WorkspaceChatFeedPage() {
  const [statusFilter, setStatusFilter] = useState('all')
  const [formatFilter, setFormatFilter] = useState('all')

  return (
    <div className="flex h-full">
      {/* Chat Panel (left ~38%) */}
      <ChatPanel />

      {/* Content Feed (right ~62%) */}
      <div className="flex-1 flex flex-col">
        <div className="px-5 py-4 border-b border-black/10 bg-white flex items-center gap-3 flex-shrink-0">
          <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-sm font-semibold mr-auto">
            Content Feed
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
    </div>
  )
}
