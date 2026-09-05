import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import WorkspaceChatFeedPage from '../page'

const contentFeedSpy = vi.fn()

vi.mock('@/hooks/useIsPhoneViewport', () => ({
  useViewport: () => ({ isPhone: false, isResolved: true }),
}))

vi.mock('@/components/workspace/WorkspaceProvider', () => ({
  useWorkspace: () => ({ activeConversationId: 'conv-open' }),
}))

vi.mock('@/components/workspace/ContentFeed', () => ({
  ContentFeed: (props: Record<string, unknown>) => {
    contentFeedSpy(props)
    return <div data-testid="content-feed" />
  },
}))

vi.mock('@/components/workspace/ContentFeedFilters', () => ({
  ContentFeedFilters: () => <div data-testid="content-feed-filters" />,
}))

describe('workspace Content Feed scope (ENG-497)', () => {
  it('loads the whole workspace instead of filtering to the active chat', () => {
    render(<WorkspaceChatFeedPage />)

    expect(screen.getByTestId('content-feed')).toBeInTheDocument()
    const props = contentFeedSpy.mock.calls.at(-1)?.[0] as Record<string, unknown>
    // `conversationId` is the FILTERING prop, and passing it is the bug this ticket is about:
    // the panel promised workspace scope and showed one session, so switching chats read as
    // content disappearing. Its absence is the fix, and is what must not regress.
    expect(props).not.toHaveProperty('conversationId')
    expect(props).toMatchObject({ statusFilter: 'all', formatFilter: 'all' })
  })

  it('tells the feed which chat is open, so its pieces can be marked without being filtered to', () => {
    render(<WorkspaceChatFeedPage />)

    const props = contentFeedSpy.mock.calls.at(-1)?.[0] as Record<string, unknown>
    expect(props.pinConversationId).toBe('conv-open')
  })
})
