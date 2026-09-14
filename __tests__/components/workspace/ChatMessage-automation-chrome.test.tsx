import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { ChatMessage, type ChatMessageData } from '@/components/workspace/ChatMessage'
import { STARTED_BY_AUTOMATION_LABEL } from '@/lib/automation/client-visible-instruction'

const userBubble = (over: Partial<ChatMessageData> = {}): ChatMessageData => ({
  id: 'm-user',
  role: 'user',
  messageType: 'text',
  content: 'Write a carousel about rates.',
  senderName: 'Hana',
  ...over,
})

describe('ChatMessage automation chrome (ENG-492)', () => {
  it('shows "Started by automation" and the brief only', () => {
    render(<ChatMessage message={userBubble({ fromAutomation: true })} />)
    expect(screen.getByText(STARTED_BY_AUTOMATION_LABEL)).toBeInTheDocument()
    expect(screen.getByText('Write a carousel about rates.')).toBeInTheDocument()
    expect(screen.queryByText('Hana')).not.toBeInTheDocument()
    expect(screen.queryByText(/no human is watching/)).not.toBeInTheDocument()
    expect(screen.queryByText(/complete_task/)).not.toBeInTheDocument()
  })

  it('keeps the human sender name on a typed message', () => {
    render(<ChatMessage message={userBubble()} />)
    expect(screen.getByText('Hana')).toBeInTheDocument()
    expect(screen.queryByText(STARTED_BY_AUTOMATION_LABEL)).not.toBeInTheDocument()
  })
})
