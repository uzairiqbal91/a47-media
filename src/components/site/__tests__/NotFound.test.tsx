/**
 * The 404 (ENG-1410). Checks what Fish signed: the headline and line word for word, one button home
 * when signed out, Home and Library when signed in, and a header without Sign in / Start free for a
 * signed-in visitor.
 */
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { NotFoundBody } from '../NotFoundBody'
import { SiteHeader } from '../SiteHeader'
import { NOT_FOUND_COPY } from '../not-found-content'

const buttons = () => screen.getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href'), a.className])

describe('404 page', () => {
  it('keeps Fish’s copy word for word', () => {
    expect(NOT_FOUND_COPY).toEqual({ headline: 'We can’t find the page.', body: 'The link may be old or mistyped.' })
    render(<NotFoundBody signedIn={false} />)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('We can’t find the page.')
    expect(screen.getByText('The link may be old or mistyped.')).toBeTruthy()
  })

  it('shows one rust button back home when signed out', () => {
    render(<NotFoundBody signedIn={false} />)
    expect(buttons()).toEqual([['Back to home', '/', 'pill']])
  })

  it('shows Home and Library when signed in', () => {
    render(<NotFoundBody signedIn />)
    expect(buttons()).toEqual([
      ['Go to Home', '/dashboard', 'pill'],
      ['Open Library', '/dashboard/library', 'pill ghost'],
    ])
  })

  it('hides Sign in and Start free from a signed-in visitor', () => {
    const { unmount } = render(<SiteHeader />)
    expect(screen.getByText('Sign in')).toBeTruthy()
    expect(screen.getByText('Start free')).toBeTruthy()
    unmount()
    render(<SiteHeader signedIn />)
    expect(screen.queryByText('Sign in')).toBeNull()
    expect(screen.queryByText('Start free')).toBeNull()
  })
})
