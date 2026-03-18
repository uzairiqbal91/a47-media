'use client'

import { usePathname } from 'next/navigation'
import { ChatPanel } from './ChatPanel'

/**
 * Wrapper that keeps ChatPanel mounted across tab navigation.
 * Hidden via CSS when on non-chat tabs (Library, Brand, etc.)
 * to prevent losing conversation state and aborting SSE streams.
 */
export function ChatPanelWrapper({ workspaceId }: { workspaceId: string }) {
  const pathname = usePathname()
  const isOnChatTab = pathname === `/w/${workspaceId}`

  return (
    <div className={isOnChatTab ? 'w-[38%] flex-shrink-0' : 'hidden'}>
      <ChatPanel />
    </div>
  )
}
