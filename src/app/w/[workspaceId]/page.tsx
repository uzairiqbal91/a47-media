'use client'

import { useState } from 'react'
import { ContentFeed } from '@/components/workspace/ContentFeed'
import { ContentFeedFilters } from '@/components/workspace/ContentFeedFilters'
import { useWorkspace } from '@/components/workspace/WorkspaceProvider'

/**
 * Default workspace view: Content Feed panel, scoped to the OPEN chat conversation.
 * ChatPanel is rendered in the layout (persists across tab navigation) and publishes the active
 * conversation into WorkspaceProvider. The all-content view lives in the Content Library tab.
 */
export default function WorkspaceChatFeedPage() {
  const { activeConversationId } = useWorkspace()
  const [statusFilter, setStatusFilter] = useState('all')
  const [formatFilter, setFormatFilter] = useState('all')

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <div className="px-5 py-4 border-b border-black/10 bg-card flex items-center gap-3 flex-shrink-0">
        <h3 className="font-display text-sm font-semibold mr-auto">
          Content Feed
        </h3>
        <ContentFeedFilters
          statusFilter={statusFilter}
          formatFilter={formatFilter}
          onStatusChange={setStatusFilter}
          onFormatChange={setFormatFilter}
        />
      </div>

      <ContentFeed
        statusFilter={statusFilter}
        formatFilter={formatFilter}
        conversationId={activeConversationId}
      />
    </div>
  )
}
