import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import WorkspaceChatFeedPage from '../WorkspaceChatFeedPage'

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
  it('loads the whole workspace instead of filtering to the active chat', async () => {
    render(<WorkspaceChatFeedPage />)

    // ENG-1219 — the feed is code-split, so it appears once its chunk has loaded.
    expect(await screen.findByTestId('content-feed')).toBeInTheDocument()
    const props = contentFeedSpy.mock.calls.at(-1)?.[0] as Record<string, unknown>
    // `conversationId` is the FILTERING prop. Passing it is the original bug: the panel promised
    // workspace scope, showed one session, and switching chats read as content disappearing.
    expect(props).not.toHaveProperty('conversationId')
    expect(props).toMatchObject({ statusFilter: 'all', formatFilter: 'all' })
  })

  it('tells the feed which chat is open, so its pieces can be marked without being filtered to', async () => {
    render(<WorkspaceChatFeedPage />)
    await screen.findByTestId('content-feed')

    const props = contentFeedSpy.mock.calls.at(-1)?.[0] as Record<string, unknown>
    expect(props.pinConversationId).toBe('conv-open')
  })

  it('keeps the feed out of the bundle the chat box hydrates with (ENG-1219)', () => {
    // A static import puts the whole feed back in front of the chat box on first load.
    const source = readFileSync(join(__dirname, '..', 'WorkspaceChatFeedPage.tsx'), 'utf8')
    expect(source).not.toMatch(/^import[^\n]*from '@\/components\/workspace\/ContentFeed'/m)
    expect(source).toMatch(/import\('@\/components\/workspace\/ContentFeed'\)/)
  })
})

describe('the Feed is its own labelled side panel (ENG-507)', () => {
  it('is an <aside> named "Content feed", beside the conversation', async () => {
    render(<WorkspaceChatFeedPage />)
    const feed = await screen.findByTestId('content-feed')
    const aside = screen.getByRole('complementary', { name: 'Content feed' })
    expect(aside).toContainElement(feed)
    // Same box as before: only the element changed.
    expect(aside.className).toBe('h-full flex flex-col overflow-hidden')
  })
})
