'use client'

import { useState } from 'react'
import { useWorkspace } from '@/components/workspace/WorkspaceProvider'
import { ContentFeed } from '@/components/workspace/ContentFeed'
import { ContentFeedFilters } from '@/components/workspace/ContentFeedFilters'
import { Bot, Send } from 'lucide-react'

/**
 * Default workspace view: Chat + Feed split.
 * Chat panel is placeholder (Phase 3). Content Feed is live (Phase 2).
 */
export default function WorkspaceChatFeedPage() {
  const { workspace } = useWorkspace()
  const [statusFilter, setStatusFilter] = useState('all')
  const [formatFilter, setFormatFilter] = useState('all')

  return (
    <div className="flex h-full">
      {/* Chat Panel (left ~38%) */}
      <div className="w-[38%] bg-white border-r border-black/10 flex flex-col">
        <div className="px-5 py-4 border-b border-black/10 flex items-center justify-between">
          <h3 className="font-['Saira_Semi_Condensed',sans-serif] text-sm font-semibold flex items-center gap-2">
            <Bot className="h-4 w-4" />
            {workspace.name} Agent
            <span className="bg-teal-600/10 text-teal-600 text-[10px] font-semibold px-2 py-0.5 rounded">
              Online
            </span>
          </h3>
        </div>

        {/* Chat placeholder */}
        <div className="flex-1 flex items-center justify-center bg-[#F5F6FC] p-8">
          <div className="text-center max-w-[280px]">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-primary to-purple-500 flex items-center justify-center mx-auto mb-4">
              <Bot className="h-7 w-7 text-white" />
            </div>
            <h4 className="font-['Saira_Semi_Condensed',sans-serif] font-semibold text-base mb-2">
              {workspace.name} Agent
            </h4>
            <p className="text-xs text-muted-foreground leading-relaxed">
              Chat with this workspace&apos;s AI agent to generate content,
              research articles, and manage your content pipeline.
            </p>
            <p className="text-[11px] text-muted-foreground mt-3 italic">
              Agent chat coming in Phase 3
            </p>
          </div>
        </div>

        {/* Input bar */}
        <div className="px-5 py-4 border-t border-black/10 flex items-center gap-2.5">
          <input
            type="text"
            placeholder={`Message ${workspace.name} agent...`}
            className="flex-1 border border-black/10 rounded-full px-4 py-2.5 text-[13px] font-['Montserrat',sans-serif] outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all"
            disabled
          />
          <button
            className="w-9 h-9 rounded-full bg-primary text-white flex items-center justify-center opacity-50 cursor-not-allowed"
            disabled
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </div>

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
