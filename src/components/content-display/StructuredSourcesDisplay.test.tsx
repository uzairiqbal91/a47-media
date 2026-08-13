import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { NewsletterDisplay } from './NewsletterDisplay'
import { TweetThreadDisplay } from './TweetThreadDisplay'

const FOOTER = '\n\n---\nSources:\n1. Reuters — https://reuters.com/a'
const writeText = vi.fn(async (_text: string) => {})

beforeEach(() => {
  writeText.mockClear()
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  })
})

describe('structured text canonical source display', () => {
  it('renders and copies a Newsletter sources footer', async () => {
    render(<NewsletterDisplay data={{
      generation_meta: { format: 'Newsletter' },
      content: {
        subject_line: 'Weekly', preview_text: 'Preview', greeting: 'Hello', introduction: 'Intro',
        sections: [], cta: { text: 'Read', button_text: 'Open' }, sign_off: 'Bye', sources_footer: FOOTER,
      },
      quality_checks: {},
    }} />)

    expect(screen.getByText(/https:\/\/reuters\.com\/a/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /copy newsletter/i }))
    await waitFor(() => expect(writeText).toHaveBeenCalled())
    expect(String(writeText.mock.calls[0][0])).toContain('https://reuters.com/a')
  })

  it('renders and copies a Tweet Thread footer without counting it as a tweet', async () => {
    render(<TweetThreadDisplay data={{
      generation_meta: { format: 'Tweet Thread 5' },
      content: {
        thread_hook: 'Thread',
        tweets: [{ position: 1, text: 'Tweet one', character_count: 9, tweet_type: 'hook', has_media_hook: false }],
        sources_footer: FOOTER,
      },
      quality_checks: {},
    }} />)

    expect(screen.getByText('1 tweets')).toBeInTheDocument()
    expect(screen.getByText(/https:\/\/reuters\.com\/a/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /copy all/i }))
    await waitFor(() => expect(writeText).toHaveBeenCalled())
    expect(String(writeText.mock.calls[0][0])).toContain('https://reuters.com/a')
  })
})
