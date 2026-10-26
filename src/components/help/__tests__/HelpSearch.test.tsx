import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { HelpSearch } from '../HelpSearch'
import { FAQ_ENTRIES } from '@/lib/help/faq-entries'

describe('HelpSearch', () => {
  it.each(['live', 'new-direction'] as const)('opens Power Studio and MCP guides in the %s layout', async (appearance) => {
    const user = userEvent.setup()
    render(<HelpSearch appearance={appearance} />)

    await user.click(screen.getByRole('button', { name: 'Power Studio' }))
    await user.click(screen.getByRole('button', { name: /How do I get started in Power Studio/i }))
    expect(screen.getByRole('link', { name: 'Open Power Studio' })).toHaveAttribute('href', '/dashboard/power-studio')

    await user.click(screen.getByRole('button', { name: 'All topics' }))
    await user.click(screen.getByRole('button', { name: 'MCP & integrations' }))
    await user.click(screen.getByRole('button', { name: /How do I connect an AI tool to A47/i }))
    expect(screen.getByRole('link', { name: 'Set up MCP' })).toHaveAttribute('href', '/dashboard/settings?tab=api')
  })

  it('finds the shared MCP tool reference by tool name', async () => {
    const user = userEvent.setup()
    render(<HelpSearch />)

    await user.type(screen.getByRole('searchbox'), 'estimate_video_cost')
    const question = screen.getByRole('button', { name: /Which tools does A47 MCP provide/i })
    await user.click(question)
    expect(within(question.closest('article')!).getByText(/estimate_video_cost:/)).toBeVisible()
  })

  it('finds an entry when its answer or renderer-provided bullet matches', async () => {
    const user = userEvent.setup()
    render(<HelpSearch entries={FAQ_ENTRIES} />)

    await user.type(screen.getByRole('searchbox', { name: 'Search guides and answers' }), 'character billing')
    expect(screen.getByRole('button', { name: /How do I generate audio/i })).toBeInTheDocument()

    await user.clear(screen.getByRole('searchbox', { name: 'Search guides and answers' }))
    await user.type(screen.getByRole('searchbox', { name: 'Search guides and answers' }), 'the usage of Free')  // ENG-1143/1637: a renderPlanPrices() bullet
    expect(screen.getByRole('button', { name: /How do I buy more usage/i })).toBeInTheDocument()
  })

  it('shows a no-results state and lets a topic control limit the visible entries', async () => {
    const user = userEvent.setup()
    render(<HelpSearch entries={FAQ_ENTRIES} />)

    await user.type(screen.getByRole('searchbox', { name: 'Search guides and answers' }), 'not-a-real-answer')
    expect(screen.getByText('No help articles match that search.')).toBeInTheDocument()

    await user.clear(screen.getByRole('searchbox', { name: 'Search guides and answers' }))
    await user.click(screen.getByRole('button', { name: /^Audio$/ }))
    expect(screen.getByRole('heading', { name: 'Audio' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /How do I generate audio/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /How do I generate an AI image/i })).not.toBeInTheDocument()
  })

  it('orders popular help first and supports arrow-key result navigation', async () => {
    const user = userEvent.setup()
    render(<HelpSearch entries={FAQ_ENTRIES} />)

    const rows = screen
      .getAllByRole('button')
      .filter((button) => button.hasAttribute('aria-controls'))
    expect(rows.slice(0, 4).map((row) => row.textContent)).toEqual([
      expect.stringContaining('Why is my generation taking longer?'),
      expect.stringContaining('What happens if my generation fails?'),
      expect.stringContaining('How usage and refunds work'),
      expect.stringContaining('Download or reuse a creation'),
    ])

    const search = screen.getByRole('searchbox', { name: 'Search guides and answers' })
    search.focus()
    await user.keyboard('{ArrowDown}{ArrowDown}')
    const failureButton = screen.getByRole('button', { name: /What happens if my generation fails/i })
    expect(failureButton).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(failureButton).toHaveAttribute('aria-expanded', 'true')
    expect(within(failureButton.closest('article')!).getByText(/^When a generation fails, the app records the outcome/)).toBeInTheDocument()
  })

  it('offers direct paths into the product without presenting a third-party status check', () => {
    render(<HelpSearch entries={FAQ_ENTRIES} />)

    expect(screen.getByRole('link', { name: /Create images/i })).toHaveAttribute(
      'href',
      '/dashboard/ai-images'
    )
    expect(screen.getByRole('link', { name: /Manage usage/i })).toHaveAttribute(
      'href',
      '/dashboard/settings?tab=credits'
    )
    expect(screen.queryByText(/systems operational|system status/i)).not.toBeInTheDocument()
  })

  it('keeps the full answer collapsed, then exposes a relevant in-product action', async () => {
    const user = userEvent.setup()
    render(<HelpSearch entries={FAQ_ENTRIES} />)

    const failureButton = screen.getByRole('button', {
      name: /What happens if my generation fails/i,
    })
    expect(
      screen.queryByText(/^When a generation fails, the app records the outcome/)
    ).not.toBeVisible()

    await user.click(failureButton)

    expect(
      screen.getByText(/^When a generation fails, the app records the outcome/)
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /View usage activity/i })).toHaveAttribute(
      'href',
      '/dashboard/settings?tab=usage'
    )
  })
})
