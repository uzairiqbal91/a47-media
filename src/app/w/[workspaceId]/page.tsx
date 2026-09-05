'use client'

import { useState } from 'react'
import { useViewport } from '@/hooks/useIsPhoneViewport'
import { ContentFeed } from '@/components/workspace/ContentFeed'
import { ContentFeedFilters } from '@/components/workspace/ContentFeedFilters'
import { WORKSPACE_SPLIT_HEADER_CLASS } from '@/components/workspace/panel-chrome'
import { useWorkspace } from '@/components/workspace/WorkspaceProvider'

export default function WorkspaceChatFeedPage() {
  const { activeConversationId } = useWorkspace()
  const { isPhone, isResolved } = useViewport()
  const [statusFilter, setStatusFilter] = useState('all')
  const [formatFilter, setFormatFilter] = useState('all')

  // On a phone this route is the CHAT, and the chat fills it (KTD11). The feed is the pill's other
  // segment — `/w/[workspaceId]/library`. Both surfaces read the workspace's whole content feed.
  // Rendering nothing here is what lets `<main>` collapse (`empty:hidden` in the layout) so the
  // chat gets the full width instead of half of it.
  // Two returns, not one condition. `isPhone` reads false until the effect resolves, so
  // `isResolved && isPhone` let the DESKTOP feed mount on a phone for that frame — firing its
  // /api/content-feed fetch and its active-runs poll on every phone visit before throwing it away.
  //
  // The unresolved branch renders a desktop-only spacer rather than `null`: `<main>` carries
  // `empty:hidden`, so returning nothing here would collapse the column on DESKTOP too and snap the
  // chat from full width to its 38% split on every navigation.
  if (!isResolved) return <div className="hidden lg:block h-full" aria-hidden />
  if (isPhone) return null

  return (
    <div className="h-full flex flex-col overflow-hidden">
      <div className={`${WORKSPACE_SPLIT_HEADER_CLASS} gap-3 bg-card`}>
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
        // ENG-497 — the feed stays workspace-wide (that is the fix); the open chat's pieces are
        // marked and sorted to the top so switching chats no longer reads as content vanishing.
        pinConversationId={activeConversationId}
      />
    </div>
  )
}
