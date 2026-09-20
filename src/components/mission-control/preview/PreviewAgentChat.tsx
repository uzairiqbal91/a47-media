'use client'

import { useEffect } from 'react'
import { useChat } from '@ai-sdk/react'
import { previewChatMessages, previewSessionUpdates } from '@/lib/mission-control/preview/client-chat'
import type { PreviewClientSlug } from '@/lib/mission-control/preview/types'
import { PreviewAgentConversationView } from './PreviewAgentConversationView'
import { usePreviewSession } from './PreviewSessionProvider'

export function PreviewAgentChat({ clientSlug }: { clientSlug: PreviewClientSlug }) {
  const session = usePreviewSession()
  if (!session.chatEnabled) return <PreviewAgentConversationView messages={[]} status="unavailable" error={session.issue === 'expired' ? 'This session expired or changed. Refresh the page to start a new session.' : session.issue ? 'Chat is temporarily unavailable. You can still explore and edit the other tabs.' : null} onSend={() => {}} />
  return <ConnectedPreviewAgentChat key={clientSlug} clientSlug={clientSlug} />
}

function ConnectedPreviewAgentChat({ clientSlug }: { clientSlug: PreviewClientSlug }) {
  const { chatFor, chatEnabled, issue, activeClient, applySessionUpdate } = usePreviewSession()
  const runtime = chatFor(clientSlug)
  const { messages, status } = useChat({ chat: runtime.chat })
  useEffect(() => {
    const updates = previewSessionUpdates(messages)
    const revision = Math.max(-1, ...updates.map(update => update.revision))
    if (revision >= 0) void applySessionUpdate({ revision })
  }, [messages, applySessionUpdate])
  const busy = activeClient !== null
  const error = issue === 'expired' ? 'This session expired or changed. Refresh the page to start a new session.'
    : !chatEnabled || issue === 'unavailable' ? 'Chat is temporarily unavailable. You can still explore and edit the other tabs.'
      : issue === 'active' || (busy && activeClient !== clientSlug) ? 'Another turn is already running. Try again when it finishes.'
        : issue === 'interrupted' ? 'The connection was interrupted. Resume this turn to check its result.' : null
  const viewStatus = !chatEnabled ? 'unavailable'
    : (busy && activeClient !== clientSlug) || issue === 'active' || (runtime.pending && !busy) ? 'blocked' : status
  return <PreviewAgentConversationView
    messages={previewChatMessages(messages)} status={viewStatus} error={error}
    onSend={async text => { if (chatEnabled && !busy) await runtime.send(text) }}
    onResume={chatEnabled && !busy && runtime.pending ? runtime.resume : undefined}
    onStop={busy && activeClient === clientSlug ? runtime.stop : undefined}
  />
}
