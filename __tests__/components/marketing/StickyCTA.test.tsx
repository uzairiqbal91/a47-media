import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, cleanup, act } from '@testing-library/react'
import { StickyCTA } from '@/components/marketing/StickyCTA'
import { CAL_BOOKING_URL } from '@/components/marketing/editorial/constants'

function setScroll({
  scrollY,
  innerHeight = 800,
  scrollHeight = 5000,
}: {
  scrollY: number
  innerHeight?: number
  scrollHeight?: number
}) {
  Object.defineProperty(window, 'scrollY', { configurable: true, value: scrollY })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: innerHeight })
  Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: scrollHeight })
}

describe('StickyCTA', () => {
  beforeEach(() => cleanup())

  it('links to the Cal booking URL with an aria-label', () => {
    setScroll({ scrollY: 0 })
    render(<StickyCTA />)
    const link = screen.getByRole('link', { hidden: true })
    expect(link).toHaveAttribute('href', CAL_BOOKING_URL)
    expect(link).toHaveAttribute('aria-label', 'Book a paid pilot')
  })

  it('is hidden above hero height, visible after scrolling past it, hidden near footer', () => {
    setScroll({ scrollY: 0 })
    render(<StickyCTA />)
    const link = screen.getByRole('link', { hidden: true })

    // above the hero (one viewport): hidden
    expect(link.dataset.visible).toBe('false')

    // scrolled well past the hero, far from the footer: visible
    act(() => {
      setScroll({ scrollY: 1000 })
      window.dispatchEvent(new Event('scroll'))
    })
    expect(link.dataset.visible).toBe('true')

    // within 200px of the footer: hidden again
    act(() => {
      setScroll({ scrollY: 4500 })
      window.dispatchEvent(new Event('scroll'))
    })
    expect(link.dataset.visible).toBe('false')
  })
})
