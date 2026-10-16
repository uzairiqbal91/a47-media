/**
 * /about-us (ENG-1300). Checks what the page promises: Andre's copy word for word where it must be
 * (the opening sentence and the FAQ, which the schema reuses), no em dashes, the service cards
 * opening the right panel with every service in the HTML, and the whole team as plain portraits.
 */
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'

vi.mock('@/app/(site)/about-us/actions', () => ({ requestTalk: vi.fn(async () => ({ ok: true })) }))

import { WhatWeDoCards, TeamSection } from '../AboutCards'
import { TalkForm } from '../TalkForm'
import * as content from '../about-content'

const allStrings = (value: unknown): string[] =>
  typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(allStrings) : value && typeof value === 'object' ? Object.values(value).flatMap(allStrings) : []

describe('about-us copy', () => {
  it('has no em or en dashes anywhere (About Us SOP)', () => {
    const bad = allStrings(content).filter((s) => /[–—]/.test(s))
    expect(bad).toEqual([])
  })

  it('keeps the approved opening sentence and the six FAQs', () => {
    expect(content.OPENING_SENTENCE.startsWith('A47 Media is an AI content company')).toBe(true)
    expect(content.FAQ).toHaveLength(6)
    expect(content.FAQ[0].a.startsWith(content.OPENING_SENTENCE)).toBe(true)
  })

  it('points the hero buttons at the services section and at sign-up into Video Studio', () => {
    expect(content.HERO_CTAS.primary).toEqual({ label: 'Explore our services', href: '#what-we-do' })
    expect(content.HERO_CTAS.secondary).toEqual({ label: 'Create Video', href: '/auth/sign-up?next=/dashboard/ai-videos' })
  })

  it('lists four Mission Control services and three Studio services', () => {
    expect(content.MISSION_CONTROL_SERVICES).toHaveLength(4)
    expect(content.STUDIO_SERVICES).toHaveLength(3)
    expect(content.MISSION_CONTROL_SHOTS).toHaveLength(content.MISSION_CONTROL_SERVICES.length + 1)
    expect(content.STUDIO_SHOTS).toHaveLength(content.STUDIO_SERVICES.length + 1)
  })
})

describe('WhatWeDoCards', () => {
  it('renders every service in the HTML before anything is picked', () => {
    const { container } = render(<WhatWeDoCards />)
    for (const s of [...content.MISSION_CONTROL_SERVICES, ...content.STUDIO_SERVICES]) {
      expect(container.textContent).toContain(s.delivered)
      expect(container.textContent).toContain(s.outcome)
    }
  })

  it('opens the Mission Control panel in the other slot, with the main button', () => {
    render(<WhatWeDoCards />)
    fireEvent.click(screen.getByRole('button', { name: /^For Business: Mission Control/ }))
    const panel = screen.getByRole('region', { name: 'Mission Control' })
    expect(panel.className).toContain('is-shown')
    expect(within(panel).getByRole('link', { name: content.MAIN_CTA.label })).toHaveAttribute('href', '/contact')
    fireEvent.click(within(panel).getByRole('button', { name: 'Back' }))
    expect(panel.className).not.toContain('is-shown')
  })
})

describe('TeamSection', () => {
  it('shows all 15 people as plain portrait cards, founders first', () => {
    const { container } = render(<TeamSection intro={content.TEAM_INTRO} />)
    const people = [...content.FOUNDERS, ...content.TEAM_LEADS, ...content.TEAMMATES]
    expect(people).toHaveLength(15)
    for (const p of people) {
      expect(screen.getByText(p.name)).toBeInTheDocument()
      expect(screen.getByRole('img', { name: p.name })).toHaveAttribute('src', p.photo)
    }
    const names = [...container.querySelectorAll('.card-title')].map((n) => n.textContent)
    expect(names.slice(0, 3)).toEqual(['Ali Rizvi', 'Andre Teow', 'Saqib Pathan'])
    // No founder notes and nothing to click: every card is the same as the staff cards.
    expect(screen.queryAllByRole('button')).toHaveLength(0)
    expect(screen.queryByText(/Connect with .* on LinkedIn/)).toBeNull()
  })
})

describe('TalkForm', () => {
  it('thanks the visitor after a send', async () => {
    render(<TalkForm />)
    fireEvent.change(screen.getByLabelText('Work email'), { target: { value: 'someone@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Talk to us' }))
    expect(await screen.findByRole('status')).toHaveTextContent('Our team will get back to you soon.')
  })
})
