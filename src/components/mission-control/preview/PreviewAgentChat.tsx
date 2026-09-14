'use client'

import { useEffect } from 'react'
import { useChat } from '@ai-sdk/react'
import { previewChatMessages, previewSessionUpdates } from '@/lib/mission-control/preview/client-chat'
import type { PreviewClientSlug } from '@/lib/mission-control/preview/types'
import { PreviewAgentConversationView } from './PreviewAgentConversationView'
import { usePreviewSession } from './PreviewSessionProvider'

export function PreviewAgentChat({ clientSlug }: { clientSlug: PreviewClientSlug }) {
  const session = usePreviewSession()
  if (!session.quota) return <PreviewAgentConversationView messages={[]} status="unavailable" error={session.issue === 'expired' ? 'This session expired or changed. Refresh the page to start a new session.' : session.issue ? 'Chat is temporarily unavailable. You can still explore and edit the other tabs.' : null} remainingTurns={0} onSend={() => {}} />
  return <ConnectedPreviewAgentChat key={clientSlug} clientSlug={clientSlug} />
}

function ConnectedPreviewAgentChat({ clientSlug }: { clientSlug: PreviewClientSlug }) {
  const { chatFor, chatEnabled, quota, issue, activeClient, applySessionUpdate } = usePreviewSession()
  const runtime = chatFor(clientSlug)
  const { messages, status } = useChat({ chat: runtime.chat })
  useEffect(() => {
    const updates = previewSessionUpdates(messages)
    const revision = Math.max(-1, ...updates.map(update => update.revision))
    if (revision >= 0) void applySessionUpdate({ revision })
  }, [messages, applySessionUpdate])
  const busy = activeClient !== null
  const remaining = quota?.remaining ?? 0
  const error = issue === 'expired' ? 'This session expired or changed. Refresh the page to start a new session.'
    : !chatEnabled || issue === 'unavailable' ? 'Chat is temporarily unavailable. You can still explore and edit the other tabs.'
      : remaining === 0 ? `Your daily turn limit resets at ${new Date(quota!.resetAt).toLocaleString()}.`
        : issue === 'active' || (busy && activeClient !== clientSlug) ? 'Another turn is already running. Try again when it finishes.'
          : issue === 'interrupted' ? 'The connection was interrupted. Resume this turn to check its result.' : null
  const viewStatus = !chatEnabled ? 'unavailable' : remaining === 0 && !busy ? 'rate-limited'
    : (busy && activeClient !== clientSlug) || issue === 'active' || (runtime.pending && !busy) ? 'blocked' : status
  return <PreviewAgentConversationView
    messages={previewChatMessages(messages)} status={viewStatus} error={error} remainingTurns={remaining}
    onSend={async text => { if (chatEnabled && !busy && remaining > 0) await runtime.send(text) }}
    onResume={chatEnabled && !busy && runtime.pending ? runtime.resume : undefined}
    onStop={busy && activeClient === clientSlug ? runtime.stop : undefined}
  />
}
