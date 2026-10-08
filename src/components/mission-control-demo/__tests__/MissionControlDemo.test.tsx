/**
 * The Mission Control client preview (/mission-control/demo).
 *
 * The page is a static shell plus a runtime that builds the six stage cards and their demos.
 * These checks cover what a prospect relies on: all six stages are there, the way to book a call,
 * the controls work without the scripted cursor, and leaving the page stops everything it started.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, within, waitFor } from '@testing-library/react'

const submitLead = vi.fn()
const getViewer = vi.fn()
vi.mock('@/app/mission-control/demo/actions', () => ({
  submitMissionControlLead: (fd: FormData) => submitLead(fd),
  getMissionControlViewer: (as?: string) => getViewer(as),
}))
const MEMBER = { signedIn: true, email: 'james@example.com', phone: null }
const track = vi.fn()
vi.mock('@vercel/analytics', () => ({ track: (...args: unknown[]) => track(...args) }))

import { MissionControlDemo } from '../MissionControlDemo'
import { STORIES } from '../mission-control-demo-data'
import { splitE164, toE164 } from '../mission-control-demo-lead'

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
  submitLead.mockReset()
  getViewer.mockReset()
  getViewer.mockResolvedValue(MEMBER)
  track.mockReset()
  window.history.replaceState(null, '', '/mission-control/demo')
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

  it('has a Back link to the homepage and no light/dark switch', () => {
    const { container } = render(<MissionControlDemo />)
    expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', '/')
    expect(screen.queryByRole('button', { name: 'Switch light or dark mode' })).toBeNull()
    expect(container.querySelector<HTMLElement>('.mc-demo')!.dataset.theme).toBeUndefined()
    expect(screen.getByRole('link', { name: 'Back to top' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Watch how it works' })).toHaveAttribute('href', '#s-samples')
  })

  it('asks a signed-out visitor to make an account first, and brings them back to the popup', async () => {
    getViewer.mockResolvedValue({ signedIn: false })
    render(<MissionControlDemo />)
    const buttons = screen.getAllByRole('button', { name: 'Do this with my company' })
    expect(buttons).toHaveLength(3)
    fireEvent.click(buttons[2])
    expect(track).toHaveBeenCalledWith('mc_demo_cta_click', { placement: 'close' })
    const signUp = await screen.findByRole('link', { name: 'Create a free account' })
    expect(signUp).toHaveAttribute('href', '/auth/sign-up?next=%2Fmission-control%2Fdemo%3Flead%3Dclose')
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/auth/login?next=%2Fmission-control%2Fdemo%3Flead%3Dclose')
    expect(screen.queryByLabelText('Phone number')).toBeNull()
  })

  it('reopens the popup when they come back from sign-up, and clears the flag from the address', async () => {
    window.history.replaceState(null, '', '/mission-control/demo?lead=hero')
    render(<MissionControlDemo />)
    expect(await screen.findByLabelText('Phone number')).toBeInTheDocument()
    expect(window.location.search).toBe('')
  })

  it('fills in the number from a signed-in visitor’s profile', async () => {
    getViewer.mockResolvedValue({ signedIn: true, email: 'james@example.com', phone: '+6591234567' })
    render(<MissionControlDemo />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Do this with my company' })[0])
    const input = await screen.findByLabelText('Phone number')
    expect(input).toHaveValue('91234567')
    expect(screen.getByRole('combobox', { name: 'Country code' })).toHaveValue('65')
    expect(screen.getByText(/From your A47 profile/)).toBeInTheDocument()
    expect(screen.getByText(/Signed in as james@example.com/)).toBeInTheDocument()
  })

  it('asks again when the number is too short, without saving', async () => {
    render(<MissionControlDemo />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Do this with my company' })[0])
    fireEvent.change(await screen.findByLabelText('Phone number'), { target: { value: '50 12' } })
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    expect(screen.getByRole('alert')).toHaveTextContent('Check the number. It looks too short.')
    expect(screen.getByLabelText('Phone number')).toHaveAttribute('aria-invalid', 'true')
    expect(submitLead).not.toHaveBeenCalled()
  })

  it('saves the number and says “You’re in!”', async () => {
    submitLead.mockResolvedValue({ ok: true })
    render(<MissionControlDemo />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Do this with my company' })[1])
    fireEvent.change(await screen.findByLabelText('Phone number'), { target: { value: '050 123 4567' } })
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'You’re in!' })).toBeInTheDocument())
    const sent = submitLead.mock.calls[0][0] as FormData
    expect(sent.get('dial')).toBe('971')
    expect(sent.get('phone')).toBe('050 123 4567')
    expect(sent.get('placement')).toBe('hero')
    expect(track).toHaveBeenCalledWith('mc_demo_lead_submitted', { placement: 'hero' })
  })

  it('shows the server’s message when saving fails', async () => {
    submitLead.mockResolvedValue({ ok: false, error: 'That didn’t go through. Try again in a moment.' })
    render(<MissionControlDemo />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Do this with my company' })[0])
    fireEvent.change(await screen.findByLabelText('Phone number'), { target: { value: '501234567' } })
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('That didn’t go through.'))
    expect(screen.queryByRole('dialog', { name: 'You’re in!' })).toBeNull()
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

describe('toE164 / splitE164 — the popup’s phone check', () => {
  it('splits a saved number back into country code and the rest', () => {
    expect(splitE164('+971501234567')).toEqual({ dial: '971', national: '501234567' })
    expect(splitE164('+6591234567')).toEqual({ dial: '65', national: '91234567' })
    expect(splitE164('050 123 4567')).toEqual({ dial: '971', national: '050 123 4567' })
    expect(splitE164(null)).toEqual({ dial: '971', national: '' })
  })
  it('builds E.164 from the country code and a local number', () => {
    expect(toE164('971', '050 123 4567')).toEqual({ ok: true, e164: '+971501234567' })
    expect(toE164('65', '9123-4567')).toEqual({ ok: true, e164: '+6591234567' })
  })
  it('refuses empty, short, letters, long and unknown country codes', () => {
    expect(toE164('971', '  ')).toEqual({ ok: false, error: 'empty' })
    expect(toE164('971', '5012')).toEqual({ ok: false, error: 'short' })
    expect(toE164('971', '50abc4567')).toEqual({ ok: false, error: 'short' })
    expect(toE164('971', '5012345678901234')).toEqual({ ok: false, error: 'long' })
    expect(toE164('999', '501234567')).toEqual({ ok: false, error: 'short' })
  })
})
