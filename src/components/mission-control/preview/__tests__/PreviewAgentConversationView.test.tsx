import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { PreviewAgentConversationView } from '../PreviewAgentConversationView'
import PreviewChatPage from '@/app/mission-control/preview/[clientSlug]/chat/page'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

it('mounts the chat route unavailable with ten turns and never sends a request', () => {
  const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network forbidden'))
  render(<PreviewChatPage />)
  expect(screen.getByRole('heading', { name: 'Agent Chat' })).toBeInTheDocument()
  expect(screen.getByText('10 turns remaining')).toBeInTheDocument()
  expect(screen.getByPlaceholderText('Agent preview is temporarily unavailable.')).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled()
  fireEvent.submit(screen.getByRole('form', { name: 'Message agent' }))
  expect(network).not.toHaveBeenCalled()
})

it.each(['unavailable', 'submitted', 'streaming', 'rate-limited'] as const)('does not send while %s', (status) => {
  const onSend = vi.fn()
  render(<PreviewAgentConversationView messages={[]} status={status} remainingTurns={10} onSend={onSend} />)
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Make a post' } })
  fireEvent.submit(screen.getByRole('form', { name: 'Message agent' }))
  expect(onSend).not.toHaveBeenCalled()
})

it('sends a trimmed message through its controlled callback only when ready', () => {
  const onSend = vi.fn()
  render(<PreviewAgentConversationView messages={[]} status="ready" remainingTurns={10} onSend={onSend} />)
  const input = screen.getByRole('textbox')
  fireEvent.change(input, { target: { value: '   ' } })
  fireEvent.submit(screen.getByRole('form', { name: 'Message agent' }))
  expect(onSend).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: ' A useful post ' } })
  fireEvent.submit(screen.getByRole('form', { name: 'Message agent' }))
  expect(onSend).toHaveBeenCalledExactlyOnceWith('A useful post')
})

it('disables sending after the turn allowance is exhausted and presents errors', () => {
  const onSend = vi.fn()
  render(<PreviewAgentConversationView messages={[]} status="error" error="Please try again later." remainingTurns={0} onSend={onSend} />)
  expect(screen.getByRole('alert')).toHaveTextContent('Please try again later.')
  expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled()
  fireEvent.submit(screen.getByRole('form', { name: 'Message agent' }))
  expect(onSend).not.toHaveBeenCalled()
})

it('renders provided conversation messages and groups adjacent tool activity', () => {
  render(<PreviewAgentConversationView messages={[
    { id: 'user-1', role: 'user', messageType: 'text', content: 'Find an idea' },
    { id: 'tool-1', role: 'agent', messageType: 'tool_call', content: 'research_topic: Done', metadata: { toolName: 'research_topic' } },
    { id: 'tool-2', role: 'agent', messageType: 'tool_call', content: 'draft_article: Done', metadata: { toolName: 'draft_article' } },
    { id: 'agent-1', role: 'agent', messageType: 'text', content: 'Here is an idea.' },
  ]} status="ready" remainingTurns={9} onSend={() => {}} />)
  expect(screen.getByText('Find an idea')).toBeInTheDocument()
  expect(screen.getByText('Here is an idea.')).toBeInTheDocument()
  expect(screen.getAllByRole('list')).toHaveLength(1)
  expect(screen.getAllByRole('listitem')).toHaveLength(2)
})
