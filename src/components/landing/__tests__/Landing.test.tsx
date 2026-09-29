/**
 * The signed-out homepage (Fish's landing v38).
 *
 * The page is static markup plus a runtime that fills in the wall, the use-case showcase,
 * the gallery and the FAQ. These checks cover what a stranger relies on: the way into an
 * account, the prompt carried to sign-up, the showcase, and forms that don't pretend to
 * save an email.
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
  // jsdom has no layout, so it doesn't implement scrolling.
  Element.prototype.scrollIntoView = vi.fn()
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo
})

describe('Landing — signed-out homepage', () => {
  it('links to sign-in, sign-up and the B2B page', () => {
    render(<Landing />)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/Create any reel\s*you can imagine/)
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/auth/login')
    expect(screen.getByRole('link', { name: 'Start free' })).toHaveAttribute('href', '/auth/sign-up')
    expect(screen.getByRole('link', { name: 'For business' })).toHaveAttribute('href', '/for-business')
  })

  it('fills the wall, the use-case showcase and the FAQ', () => {
    const { container } = render(<Landing />)
    expect(container.querySelectorAll('#ring .card')).toHaveLength(12)
    const pills = [...container.querySelectorAll('#fsList .fs-pill')]
    expect(pills.map((b) => b.textContent)).toEqual(RAILS.map((r) => r.label))
    expect(pills[0]).toHaveAttribute('aria-current', 'true')
    expect(container.querySelector('#fsCount')).toHaveTextContent('01 / 05')
    expect(container.querySelectorAll('#qs details')).toHaveLength(FAQS.length)
  })

  it('fills the video band with real examples in place of the collage steps', () => {
    const { container } = render(<Landing />)
    const tiles = [...container.querySelectorAll<HTMLElement>('#reelGrid .rt')]
    expect(tiles.map((t) => t.dataset.id)).toEqual(['kitchen', 'flatlay', 'rooftop', 'launch', 'day', 'sprinkler', 'necklace', 'car'])
    expect(tiles.map((t) => t.querySelector('.tag')?.textContent)).toEqual(['Video', 'Image', 'Image', 'Voice', 'Image', 'Video', 'Image', 'Image'])
    expect(within(container.querySelector<HTMLElement>('#reel')!).getByRole('button', { name: 'Pause videos' })).toBeInTheDocument()
    expect(container.querySelector('#how')).toBeNull()
  })

  it("puts a use case's recipe in the prompt box", () => {
    const { container } = render(<Landing />)
    fireEvent.click(container.querySelector('.fs-item.on .fs-cta')!)
    expect(container.querySelector('#sourceText')).toHaveTextContent('From “Dune at sunrise”')
    expect(screen.getByRole('radio', { name: 'Video' })).toHaveAttribute('aria-checked', 'true')
  })

  it('leaves the unbuilt use-case pages out of the footer', () => {
    render(<Landing />)
    const footer = screen.getByRole('contentinfo')
    expect(within(footer).queryByRole('heading', { name: 'Use cases' })).not.toBeInTheDocument()
    expect(within(footer).getByRole('heading', { name: 'Product' })).toBeInTheDocument()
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

  it('moves focus to a visible wall card before hiding the one that leaves', () => {
    const queued: FrameRequestCallback[] = []
    const realFrame = window.requestAnimationFrame
    const realCancel = window.cancelAnimationFrame
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      queued.push(cb)
      return queued.length
    }) as typeof window.requestAnimationFrame
    window.cancelAnimationFrame = (() => {}) as typeof window.cancelAnimationFrame
    const pump = (ms: number) => {
      let t = 0
      const end = ms
      let guard = 0
      while (t < end && guard < 80) {
        const batch = queued.splice(0, queued.length)
        if (batch.length === 0) break
        t += 32
        batch.forEach((cb) => cb(t))
        guard += 1
      }
    }
    try {
      const { container } = render(<Landing />)
      const cards = [...container.querySelectorAll<HTMLButtonElement>('#ring .card')]
      const rotateY = (el: HTMLElement) => {
        const match = el.style.transform.match(/rotateY\(([-\d.]+)deg\)/)
        return match ? Number(match[1]) : 0
      }
      const visible = cards.filter((card) => card.getAttribute('aria-hidden') !== 'true' && card.style.visibility !== 'hidden')
      expect(visible.length).toBeGreaterThan(1)
      const edge = visible.reduce((best, card) => Math.abs(rotateY(card)) > Math.abs(rotateY(best)) ? card : best)
      edge.focus()
      fireEvent.keyDown(container.querySelector('#wall')!, { key: rotateY(edge) < 0 ? 'ArrowLeft' : 'ArrowRight' })
      pump(900)
      expect(document.activeElement).not.toBe(edge)
      expect(edge.getAttribute('aria-hidden')).toBe('true')
      expect(document.activeElement?.getAttribute('aria-hidden')).not.toBe('true')
      expect((document.activeElement as HTMLElement).style.visibility).not.toBe('hidden')
    } finally {
      window.requestAnimationFrame = realFrame
      window.cancelAnimationFrame = realCancel
    }
  })

  it('removes what it added when the page unmounts', () => {
    const { container, unmount } = render(<Landing />)
    const ring = container.querySelector('#ring')!
    unmount()
    expect(ring.children).toHaveLength(0)
  })
})
