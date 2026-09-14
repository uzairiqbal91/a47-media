'use client'

import { PreviewAgentConversationView } from '@/components/mission-control/preview/PreviewAgentConversationView'

export default function PreviewChatPage() {
  return <PreviewAgentConversationView messages={[]} status="unavailable" remainingTurns={10} onSend={() => {}} />
}
