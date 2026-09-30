import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { HelpSearch } from '../HelpSearch'
import { FAQ_ENTRIES, HELP_TOPICS } from '@/lib/help/faq-entries'

describe('HelpSearch · Creator New Direction', () => {
  it('filters by topic tile and opens an answer in place, in the A47 look', async () => {
    const user = userEvent.setup()
    render(<HelpSearch appearance="new-direction" />)

    const search = screen.getByRole('searchbox', { name: 'Search guides and answers' })
    expect(search).toHaveClass('type-body-md')

    const credits = HELP_TOPICS.find((topic) => topic.id === 'credits')!
    await user.click(screen.getByRole('button', { name: credits.label }))
    expect(screen.getByRole('heading', { level: 2, name: credits.label })).toHaveClass('type-heading-md')

    const entry = FAQ_ENTRIES.find((item) => item.topic === 'credits')!
    const question = screen.getByRole('button', { name: new RegExp(entry.question.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })
    expect(question).toHaveAttribute('aria-expanded', 'false')
    await user.click(question)
    expect(question).toHaveAttribute('aria-expanded', 'true')
    expect(within(document.getElementById(`help-answer-${entry.id}`)!).getByText(entry.answer)).toBeVisible()
  })
})
