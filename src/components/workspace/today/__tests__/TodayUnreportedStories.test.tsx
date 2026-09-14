/**
 * ENG-606 (U10) — "Breaking on your watch list".
 *
 * The section exists because the pick pipeline could never show these stories: gate G2 refused
 * every social candidate in three production runs, and one client's card said "Nothing worth
 * posting today" over three Deadline exclusives. The stories below are that morning's real ones.
 */
import { describe, expect, it } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'

import {
  TodayUnreportedStories,
  UNREPORTED_STORIES_SHOWN,
  compactCount,
  relativeAge,
} from '../TodayUnreportedStories'
import { readUnreportedStories } from '../today-copy'

const NOW = new Date('2026-09-11T08:30:00.000Z')

const story = (over: Record<string, unknown> = {}) => ({
  title: 'Jenny Slate has been tapped as the female lead opposite Dylan O’Brien',
  accounts: ['@deadline'],
  firstBy: '@deadline',
  topEngagement: 14_200,
  postUrl: 'https://www.instagram.com/p/DAbc123/',
  firstPostedAt: '2026-09-11T06:30:00.000Z',
  ...over,
})

const ctx = (stories: unknown[]) => ({ unreported_social: stories })

describe('TodayUnreportedStories', () => {
  it('⚠ a story the press has, at an outlet the client does not read, says so — and the opening line stops claiming nobody has it (ENG-643)', () => {
    render(<TodayUnreportedStories context={ctx([story({ reportedBy: { publisher: 'Reuters', url: 'https://www.reuters.com/x', publishedAt: null } }), story({ title: 'Another one', postUrl: 'https://www.instagram.com/p/two/' })])} now={NOW} />)

    expect(screen.getByText(/None of the publications you read has these yet/)).toBeInTheDocument()
    expect(screen.queryByText(/Nobody has reported these yet/)).not.toBeInTheDocument()
    const outlet = screen.getByRole('link', { name: 'Reuters' })
    expect(outlet).toHaveAttribute('href', 'https://www.reuters.com/x')
    expect(screen.getByText(/not a publication you read, so I cannot make it from there/)).toBeInTheDocument()
    // Still in the list, still dismissable, still linked to the post: the story did not move.
    expect(screen.getAllByRole('link', { name: /Open the post/ })).toHaveLength(2)
  })

  it('renders the story, who had it, and a link to the post', () => {
    render(<TodayUnreportedStories context={ctx([story()])} now={NOW} />)

    expect(screen.getByText(/Jenny Slate has been tapped/)).toBeInTheDocument()
    expect(screen.getByText(/@deadline · 2h ago · 14\.2k likes/)).toBeInTheDocument()

    const link = screen.getByRole('link', { name: /open the post/i })
    expect(link).toHaveAttribute('href', 'https://www.instagram.com/p/DAbc123/')
    // Third-party link opened in a new tab: both halves, or the new tab can reach back.
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(link).toHaveAttribute('target', '_blank')
  })

  it('⚠ ALWAYS carries the honest subtitle under the header', () => {
    /**
     * Load-bearing, not decoration. Andre chose "BREAKING ON YOUR WATCH LIST" over the more
     * cautious "Nobody has reported this yet", having seen the objection: *breaking* asserts the
     * story is TRUE and some of these are rumours that never stand up.
     *
     * The subtitle is what keeps that honest. A header rendered without it is this section
     * vouching for a rumour it has just said it cannot verify.
     */
    render(<TodayUnreportedStories context={ctx([story()])} now={NOW} />)

    expect(screen.getByText(/Breaking on your watch list/i)).toBeInTheDocument()
    expect(screen.getByText(/Nobody has reported these yet/i)).toBeInTheDocument()
    expect(screen.getByText(/I can’t make them/i)).toBeInTheDocument()
  })

  it('shows five, and the count in the header is the TOTAL', () => {
    const many = Array.from({ length: 8 }, (_, i) => story({ title: `Story number ${i + 1}` }))
    render(<TodayUnreportedStories context={ctx(many)} now={NOW} />)

    expect(screen.getAllByRole('listitem')).toHaveLength(UNREPORTED_STORIES_SHOWN)
    // 8, not 5. A count that shrinks to what is drawn is a different claim from the one the
    // section is making, and the client would have no way to see the other three exist.
    const section = screen.getByRole('region', { name: /breaking on your watch list/i })
    expect(within(section).getByText('8')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /and 3 more/i })).toBeInTheDocument()
  })

  it('opens the rest in place', () => {
    const many = Array.from({ length: 8 }, (_, i) => story({ title: `Story number ${i + 1}` }))
    render(<TodayUnreportedStories context={ctx(many)} now={NOW} />)

    fireEvent.click(screen.getByRole('button', { name: /and 3 more/i }))

    expect(screen.getAllByRole('listitem')).toHaveLength(8)
    expect(screen.queryByRole('button', { name: /more/i })).toBeNull()
  })

  it('says when several accounts have it, and stays quiet when one does', () => {
    // Agreement is why a story ranks where it does, so it is stated. "1 account posted this" reads
    // as a shortfall, so a single account gets no line at all.
    const { rerender } = render(
      <TodayUnreportedStories
        context={ctx([story({ accounts: ['@deadline', '@variety', '@thr'] })])}
        now={NOW}
      />,
    )
    expect(screen.getByText('3 of your accounts have this')).toBeInTheDocument()

    rerender(<TodayUnreportedStories context={ctx([story()])} now={NOW} />)
    expect(screen.queryByText(/of your accounts have this/)).toBeNull()
  })

  it('dismisses one story, and says STORY so nobody thinks it drops the account', async () => {
    const dismissed: unknown[] = []
    render(
      <TodayUnreportedStories
        context={ctx([story(), story({ title: 'Another one', postUrl: 'https://x.example/2' })])}
        now={NOW}
        onDismiss={async (s) => { dismissed.push(s) }}
      />,
    )

    const buttons = screen.getAllByRole('button', { name: /not this story/i })
    expect(buttons).toHaveLength(2)
    fireEvent.click(buttons[0])

    // Gone from the list immediately — a tap that appears to do nothing gets tapped again.
    await screen.findByText('Another one')
    expect(screen.queryByText(/Jenny Slate has been tapped/)).toBeNull()
    expect(dismissed).toHaveLength(1)
  })

  it('⚠ puts the story back when the write fails', async () => {
    /**
     * A story that silently vanished on a failed write is worse than one that reappears: the
     * client would believe a decision was recorded that never was, and would not make it again.
     */
    render(
      <TodayUnreportedStories
        context={ctx([story()])}
        now={NOW}
        onDismiss={async () => { throw new Error('offline') }}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /not this story/i }))
    expect(await screen.findByText(/Jenny Slate has been tapped/)).toBeInTheDocument()
  })

  it('offers no dismiss control when the card cannot take one', () => {
    // A past card is read-only, like every other control on it.
    render(<TodayUnreportedStories context={ctx([story()])} now={NOW} />)
    expect(screen.queryByRole('button', { name: /not this story/i })).toBeNull()
  })

  it('renders nothing at all when there is nothing to report', () => {
    const { container } = render(<TodayUnreportedStories context={ctx([])} now={NOW} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('survives a plan written before this shipped', () => {
    const { container } = render(<TodayUnreportedStories context={{ weekday: 'Friday' }} now={NOW} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('⚠ never draws an anchor for a url that is not http(s)', () => {
    // The url reaches an `href` and the caption it came from is written by a stranger.
    render(
      <TodayUnreportedStories
        context={ctx([story({ postUrl: 'javascript:alert(document.cookie)' })])}
        now={NOW}
      />,
    )

    expect(screen.getByText(/Jenny Slate has been tapped/)).toBeInTheDocument()
    expect(screen.queryByRole('link')).toBeNull()
  })

  it('drops a story with no title rather than drawing a blank bullet', () => {
    render(<TodayUnreportedStories context={ctx([story(), story({ title: '  ' })])} now={NOW} />)
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
  })

  it('omits an engagement number nobody reported, rather than printing a zero', () => {
    render(<TodayUnreportedStories context={ctx([story({ topEngagement: null })])} now={NOW} />)
    expect(screen.getByText(/@deadline · 2h ago$/)).toBeInTheDocument()
  })
})

describe('relativeAge', () => {
  it('is coarse on purpose — minutes, hours, then days', () => {
    expect(relativeAge('2026-09-11T08:00:00.000Z', NOW)).toBe('30m ago')
    expect(relativeAge('2026-09-11T02:30:00.000Z', NOW)).toBe('6h ago')
    expect(relativeAge('2026-09-09T08:30:00.000Z', NOW)).toBe('2d ago')
  })

  it('never rounds a fresh post down to zero', () => {
    expect(relativeAge('2026-09-11T08:29:50.000Z', NOW)).toBe('1m ago')
  })

  it('says nothing rather than guessing', () => {
    // An unknown age is not "just now", and a vendor clock ahead of ours is not tomorrow's post.
    expect(relativeAge(null, NOW)).toBeNull()
    expect(relativeAge('not a date', NOW)).toBeNull()
    expect(relativeAge('2026-09-11T09:30:00.000Z', NOW)).toBeNull()
  })
})

describe('compactCount', () => {
  it('keeps small numbers exact and rounds the rest', () => {
    expect(compactCount(842)).toBe('842')
    expect(compactCount(14_200)).toBe('14.2k')
    expect(compactCount(9_000)).toBe('9k')
    expect(compactCount(1_400_000)).toBe('1.4m')
  })
})

describe('readUnreportedStories', () => {
  it('takes the fields it can trust and drops the rest', () => {
    const parsed = readUnreportedStories(
      ctx([
        story(),
        { title: 'no accounts and no author' },
        { accounts: ['@a'], title: 'author missing, accounts present', postUrl: '', firstPostedAt: null },
      ]),
    )

    expect(parsed).toHaveLength(2)
    expect(parsed[0].accounts).toEqual(['@deadline'])
    // A story whose `firstBy` did not survive still has a name to show.
    expect(parsed[1].firstBy).toBe('@a')
  })

  it('is not fooled by the wrong types in jsonb', () => {
    const parsed = readUnreportedStories(
      ctx([story({ topEngagement: 'lots', accounts: 'deadline', firstPostedAt: 12345 })]),
    )

    expect(parsed[0].topEngagement).toBeNull()
    expect(parsed[0].accounts).toEqual([])
    expect(parsed[0].firstPostedAt).toBeNull()
  })
})
