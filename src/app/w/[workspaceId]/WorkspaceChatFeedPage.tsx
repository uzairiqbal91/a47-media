'use client'

import { useState } from 'react'
import dynamic from 'next/dynamic'
import { useViewport } from '@/hooks/useIsPhoneViewport'
import { ContentFeedFilters } from '@/components/workspace/ContentFeedFilters'
import { WORKSPACE_SPLIT_HEADER_CLASS } from '@/components/workspace/panel-chrome'
import { useWorkspace } from '@/components/workspace/WorkspaceProvider'

// ENG-1219 — the feed is never server-rendered (it waits for `isResolved` below), yet its code (about
// as much again as the whole chat panel) was in the bundle the page needs before it can hydrate, so
// the chat box waited for feed code it does not use. It now loads on its own, after hydration, and
// the chat box no longer waits for it. The placeholder holds the column, like the spacer below.
const ContentFeed = dynamic(
  () => import('@/components/workspace/ContentFeed').then((m) => m.ContentFeed),
  { ssr: false, loading: () => <div className="flex-1" aria-busy="true" /> },
)

export default function WorkspaceChatFeedPage() {
  const { activeConversationId } = useWorkspace()
  const { isPhone, isResolved } = useViewport()
  const [statusFilter, setStatusFilter] = useState('all')
  const [formatFilter, setFormatFilter] = useState('all')

  // On a phone this route is the CHAT, and the chat fills it (KTD11). The feed is the pill's other
  // segment — `/w/[workspaceId]/library`. Both surfaces read the workspace's whole content feed.
  // Rendering nothing here is what lets the page column collapse (`empty:hidden` in the layout) so the
  // chat gets the full width instead of half of it.
  // Two returns, not one condition. `isPhone` reads false until the effect resolves, so
  // `isResolved && isPhone` let the DESKTOP feed mount on a phone for that frame — firing its
  // /api/content-feed fetch on every phone visit before throwing it away.
  //
  // The unresolved branch renders a desktop-only spacer rather than `null`: the page column carries
  // `empty:hidden`, so returning nothing here would collapse the column on DESKTOP too and snap the
  // chat from full width to its 38% split on every navigation.
  if (!isResolved) return <div className="hidden lg:block h-full" aria-hidden />
  if (isPhone) return null

  // ENG-507 — the Feed is the page's side panel (the conversation beside it is the main content): its own labelled landmark.
  return (
    <aside aria-label="Content feed" className="h-full flex flex-col overflow-hidden">
      <div className={`${WORKSPACE_SPLIT_HEADER_CLASS} gap-3 bg-card`}>
        <h3 className="text-sm font-semibold mr-auto">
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
        // ENG-497 — workspace-wide, grouped under "From this chat" vs the rest. Not a filter.
        pinConversationId={activeConversationId}
      />
    </aside>
  )
}
