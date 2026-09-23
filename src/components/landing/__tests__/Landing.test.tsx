/**
 * The signed-out homepage (Fish's landing v38).
 *
 * The page is static markup plus a runtime that fills in the wall, tabs, gallery and FAQ.
 * These checks cover what a stranger relies on: the way into an account, the prompt
 * carried to sign-up, the tabs, and forms that don't pretend to save an email.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))

import { Landing } from '../Landing'
import { LANDING_DRAFT_KEY } from '../landing-runtime'
import { FAQS, RAILS } from '../landing-data'

beforeEach(() => {
  push.mockClear()
  sessionStorage.clear()
})

describe('Landing — signed-out homepage', () => {
  it('links to sign-in, sign-up and the B2B page', () => {
    render(<Landing />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/Create any reel\s*you can imagine/)
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/auth/login')
    expect(screen.getByRole('link', { name: 'Start free' })).toHaveAttribute('href', '/auth/sign-up')
    expect(screen.getByRole('link', { name: 'For business' })).toHaveAttribute('href', '/for-business')
  })

  it('fills the wall, the tabs and the FAQ', () => {
    const { container } = render(<Landing />)
    expect(container.querySelectorAll('#ring .card')).toHaveLength(12)
    const tabs = within(screen.getByRole('tablist', { name: 'Use cases' })).getAllByRole('tab')
    expect(tabs.map((t) => t.textContent)).toEqual(RAILS.map((r) => r.label))
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true')
    expect(container.querySelectorAll('#qs details')).toHaveLength(FAQS.length)
  })

  it('switches the use-case panel from a tab', () => {
    const { container } = render(<Landing />)
    fireEvent.click(screen.getByRole('tab', { name: 'Product hero' }))
    expect(container.querySelector('#panelTitle')).toHaveTextContent(RAILS.find((r) => r.id === 'product')!.title)
    expect(screen.getByRole('tab', { name: 'Product hero' })).toHaveAttribute('aria-selected', 'true')
  })

  it('carries the typed prompt to sign-up', () => {
    const { container } = render(<Landing />)
    const prompt = screen.getByRole('textbox', { name: 'Describe what to make' })
    fireEvent.input(prompt, { target: { value: 'A cat in sunglasses on a lounger' } })
    fireEvent.click(screen.getByRole('radio', { name: 'Image' }))
    fireEvent.submit(container.querySelector('#box')!)
    expect(push).toHaveBeenCalledWith('/auth/sign-up')
    expect(JSON.parse(sessionStorage.getItem(LANDING_DRAFT_KEY)!)).toEqual({
      prompt: 'A cat in sunglasses on a lounger',
      type: 'Image',
      from: null,
    })
  })

  it('does not claim to save a waitlist email', () => {
    const { container } = render(<Landing />)
    fireEvent.input(screen.getByRole('textbox', { name: 'Email for the Mission Control waitlist' }), {
      target: { value: 'maya@example.com' },
    })
    fireEvent.submit(container.querySelector('#wait')!)
    expect(screen.getByRole('status')).toHaveTextContent('The Mission Control waitlist opens soon.')
  })

  it('removes what it added when the page unmounts', () => {
    const { container, unmount } = render(<Landing />)
    const ring = container.querySelector('#ring')!
    unmount()
    expect(ring.children).toHaveLength(0)
  })
})
