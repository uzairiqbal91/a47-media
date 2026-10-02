'use client'

/**
 * ENG-1002 — on the piece screen: "Made in chat" (and, when a later request in another chat made the
 * version on screen, "Latest version from chat"), each opening that chat at the request.
 *
 * The links come from the detail route (`piece-chat-link.ts`), which returns none for a piece made by
 * the morning routine or an automation — so a piece made outside chat shows nothing here, never a
 * broken link. Type-only import: that module reads the database.
 */
import Link from 'next/link'
import { MessageSquare } from 'lucide-react'
import { usePathname } from 'next/navigation'

import type { PieceChatLink, PieceChatLinks as PieceChatLinksData } from '@/lib/content/piece-chat-link'

import { useOptionalWorkspace, type ChatOpenTarget } from './WorkspaceProvider'

function ChatLinkRow({
  label,
  link,
  workspaceId,
  confirmLeave,
  requestChatOpen,
  pieceId,
}: {
  pieceId: string
  label: string
  link: PieceChatLink
  workspaceId: string
  confirmLeave?: () => boolean
  requestChatOpen: (target: ChatOpenTarget) => void
}) {
  const pathname = usePathname()
  const chatPath = `/w/${encodeURIComponent(workspaceId)}`
  return (
    <p className="flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">
      <MessageSquare aria-hidden className="h-3.5 w-3.5 shrink-0" />
      <span className="shrink-0">{label}</span>
      <Link
        href={chatPath}
        className="min-w-0 truncate font-medium text-foreground underline decoration-black/20 underline-offset-2 hover:decoration-foreground"
        onClick={(event) => {
          // Already on the chat route (desktop Chat + Feed): the chat beside this piece opens it and
          // the piece stays open. Anywhere else the piece is left behind, so unsaved edits ask first.
          const stays = pathname === chatPath
          if (!stays && confirmLeave && !confirmLeave()) {
            event.preventDefault()
            return
          }
          requestChatOpen({
            // Only where the feed sits beside the chat; a navigation leaves the piece anyway.
            ...(stays ? { fromPieceId: pieceId } : {}),
            conversationId: link.conversationId,
            title: link.title,
            archived: link.archived,
            canReply: link.canReply,
            messageId: link.messageId,
          })
          if (stays) event.preventDefault()
        }}
      >
        {link.title}
      </Link>
      {link.archived && <span className="shrink-0">(archived)</span>}
    </p>
  )
}

export function PieceChatLinks({
  chatLinks,
  workspaceId,
  pieceId,
  confirmLeave,
}: {
  /** The open piece — kept open beside the chat on the desktop chat route. */
  pieceId: string
  /** Absent from a deployment that predates the field — render nothing. */
  chatLinks?: PieceChatLinksData | null
  workspaceId: string
  /** Unsaved edits: ask before leaving the piece. Returns true to go ahead. */
  confirmLeave?: () => boolean
}) {
  const requestChatOpen = useOptionalWorkspace()?.requestChatOpen
  // Without the workspace context (a bare render) there is no chat panel to hand the request to.
  if (!requestChatOpen || (!chatLinks?.madeIn && !chatLinks?.latestIn)) return null
  return (
    <div className="space-y-0.5 px-5 py-2 border-b border-black/10 flex-shrink-0" data-testid="piece-chat-links">
      {chatLinks?.madeIn && (
        <ChatLinkRow label="Made in chat:" link={chatLinks.madeIn} workspaceId={workspaceId} confirmLeave={confirmLeave} requestChatOpen={requestChatOpen} pieceId={pieceId} />
      )}
      {chatLinks?.latestIn && (
        <ChatLinkRow
          label={chatLinks.madeIn ? 'Latest version from chat:' : 'Changed in chat:'}
          link={chatLinks.latestIn}
          workspaceId={workspaceId}
          confirmLeave={confirmLeave}
          requestChatOpen={requestChatOpen}
          pieceId={pieceId}
        />
      )}
    </div>
  )
}
