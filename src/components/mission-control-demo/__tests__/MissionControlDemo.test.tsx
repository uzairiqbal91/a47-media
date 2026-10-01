/**
 * The Mission Control client preview (/for-business/mission-control).
 *
 * The page is a static shell plus a runtime that builds the six stage cards and their demos.
 * These checks cover what a prospect relies on: all six stages are there, the way to book a call,
 * the controls work without the scripted cursor, and leaving the page stops everything it started.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'

import { MissionControlDemo } from '../MissionControlDemo'
import { MC_DEMO_THEME_KEY } from '../mission-control-demo-runtime'
import { STORIES } from '../mission-control-demo-data'

const STAGE_HEADINGS = [
  /Start with what you’ve\s*written\./,
  /Then a\s*proper interview\s*to craft your voice\./,
  /It all becomes your\s*brand voice\./,
  /Wake up to a\s*complete brief\s*every morning\./,
  /You\s*pick\s*the story\.\s*We\s*write\s*the posts\./,
  /A month later, it runs on its own\./,
]

beforeEach(() => {
  localStorage.clear()
  // jsdom has no layout or media queries.
  Element.prototype.scrollIntoView = vi.fn()
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia
})

afterEach(() => {
  vi.useRealTimers()
})

describe('MissionControlDemo — client preview', () => {
  it('shows the hero and all six stages, in order, with the rail', () => {
    const { container } = render(<MissionControlDemo />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/Content done for you\s*before you wake\./)
    const headings = [...container.querySelectorAll('.stage h2')].map((h) => h.textContent)
    expect(headings).toHaveLength(6)
    headings.forEach((h, i) => expect(h).toMatch(STAGE_HEADINGS[i]))
    const rail = within(screen.getByRole('navigation', { name: 'The six stages' }))
    expect(rail.getAllByRole('button').map((b) => b.textContent)).toEqual([
      '1Samples', '2Interview', '3Brand voice', '4Morning brief', '5Draft', '6Autopilot',
    ])
  })

  it('sends "Do this with my company" at the end to the booking page', () => {
    render(<MissionControlDemo />)
    const links = screen.getAllByRole('link', { name: 'Do this with my company' })
    expect(links.map((a) => a.getAttribute('href'))).toContain('/contact')
  })

  it('lets a visitor run the morning brief by hand', () => {
    const { container } = render(<MissionControlDemo />)
    const brief = container.querySelector<HTMLElement>('#stage-brief')!
    fireEvent.click(within(brief).getByRole('button', { name: 'Play demo' })) // starts it; a real click takes over
    fireEvent.pointerDown(brief.querySelector('.demo')!)
    // Opening the brief lists the five sourced stories, one by one.
    vi.useFakeTimers()
    fireEvent.click(within(brief).getByRole('button', { name: 'Open this morning’s brief' }))
    vi.advanceTimersByTime(5000)
    expect(brief.querySelectorAll('.bi')).toHaveLength(STORIES.length)
    fireEvent.click(within(brief).getByRole('button', { name: `Approve: ${STORIES[1].hl}` }))
    expect(brief.querySelector(`[data-id="${STORIES[1].id}"] .state`)).toHaveTextContent('Approved')
    expect(brief).toHaveTextContent(`1 of ${STORIES.length} decided`)
  })

  it('switches light and dark on the page only, and remembers it', () => {
    const { container } = render(<MissionControlDemo />)
    const root = container.querySelector<HTMLElement>('.mc-demo')!
    fireEvent.click(screen.getByRole('button', { name: 'Switch light or dark mode' }))
    expect(root.dataset.theme).toBe('dark')
    expect(document.documentElement.dataset.theme).toBeUndefined()
    expect(localStorage.getItem(MC_DEMO_THEME_KEY)).toBe('dark')
  })

  it('removes its stages and window listeners when it unmounts', () => {
    const remove = vi.spyOn(window, 'removeEventListener')
    const { container, unmount } = render(<MissionControlDemo />)
    expect(container.querySelectorAll('.stage')).toHaveLength(6)
    unmount()
    const removed = remove.mock.calls.map(([type]) => type)
    expect(removed).toEqual(expect.arrayContaining(['scroll', 'resize']))
    remove.mockRestore()
  })
})
