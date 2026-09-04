import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import WorkspaceChatFeedPage from '../page'

const contentFeedSpy = vi.fn()

vi.mock('@/hooks/useIsPhoneViewport', () => ({
  useViewport: () => ({ isPhone: false, isResolved: true }),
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
    expect(contentFeedSpy).toHaveBeenCalledWith({
      statusFilter: 'all',
      formatFilter: 'all',
    })
  })
})
