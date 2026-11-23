/**
 * ENG-1301: /pricing (Fish's S2 "Night studio", Andre's 12 Oct brief).
 */
import { describe, it, expect, beforeAll, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }))
import { render, screen, fireEvent, within } from '@testing-library/react'
import { isPricingPageEnabled } from '@/lib/site/pricing-page'
import * as content from '@/components/pricing/pricing-content'
import { FAQ as ABOUT_FAQ } from '@/components/about/about-content'
import { PricingExplorer } from '@/components/pricing/PricingExplorer'
import { footerColumns } from '@/components/site/SiteFooter'
import { Landing } from '@/components/landing/Landing'

beforeAll(() => {
  // jsdom has neither matchMedia nor video playback
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never
  HTMLMediaElement.prototype.play = () => Promise.resolve()
})

describe('isPricingPageEnabled', () => {
  it('is on everywhere unless PRICING_PAGE_ENABLED=false (Fish, 19 Oct)', () => {
    expect(isPricingPageEnabled({ NODE_ENV: 'development' })).toBe(true)
    expect(isPricingPageEnabled({ NODE_ENV: 'production' })).toBe(true)
    expect(isPricingPageEnabled({ NODE_ENV: 'production', PRICING_PAGE_ENABLED: 'true' })).toBe(true)
    expect(isPricingPageEnabled({ NODE_ENV: 'production', PRICING_PAGE_ENABLED: 'false' })).toBe(false)
  })
})

describe('pricing copy', () => {
  it('has the five plans at the brief’s prices, matching the About page', () => {
    expect(content.PLANS.map((p) => [p.name, p.price])).toEqual([
      ['Free', 0], ['Editor', 49], ['Producer', 99], ['Publisher', 300],
    ])
    const aboutCost = ABOUT_FAQ.find((f) => f.q === 'How much does A47 Media cost?')!.a
    for (const p of content.PLANS.filter((x) => x.price > 0)) expect(aboutCost).toContain(`$${p.price} (${p.name})`)
    expect(content.PLANS.find((p) => p.highlight)?.name).toBe('Producer')
  })

  it('has no "How much does A47 Media cost?" question (Fish, 19 Oct)', () => {
    expect(content.FAQ.map((f) => f.q)).not.toContain('How much does A47 Media cost?')
    expect(content.FAQ).toHaveLength(5)
  })

  it('uses no em or en dashes', () => {
    expect(JSON.stringify(content)).not.toMatch(/[–—]/)
  })
})

describe('PricingExplorer', () => {
  it('puts every plan and both sides in the HTML, Individual Plan first', () => {
    const { container } = render(<PricingExplorer />)
    for (const p of content.PLANS) {
      expect(container.querySelector(`#plan-${p.name.toLowerCase()}`)).not.toBeNull()
    }
    expect(container.textContent).toContain(content.MISSION_CONTROL.priceLine)
    expect(screen.getByRole('button', { name: 'Individual Plan' })).toHaveAttribute('aria-pressed', 'true')
    expect(container.querySelector('#mission-control')).toHaveAttribute('hidden')
    expect(container.querySelector('#studio')).not.toHaveAttribute('hidden')
  })

  it('shows the four plans side by side, each opening with All models (Fish, 19 Oct; no Creator since ENG-2258)', () => {
    const { container } = render(<PricingExplorer />)
    const cards = [...container.querySelectorAll('.plans .plan')] as HTMLElement[]
    expect(cards).toHaveLength(4)
    expect(container.querySelector('#plan-creator')).toBeNull()
    for (const card of cards) {
      expect(card).not.toHaveAttribute('hidden')
      expect(card.querySelector('.feats li')).toHaveTextContent('All models')
    }
    expect(within(container.querySelector('#plan-editor') as HTMLElement).getByRole('link', { name: 'Get Started with Editor' })).toHaveTextContent('Get Started')
    expect(within(container.querySelector('#plan-free') as HTMLElement).getByRole('link', { name: 'Start For Free' })).toHaveAttribute('href', '/auth/sign-up')
    expect(within(container.querySelector('#plan-free') as HTMLElement).getByText(/images a week/)).toHaveTextContent('~4 images a week')
    expect(container.textContent).not.toContain('confirmed email')
    expect(within(container.querySelector('#plan-producer') as HTMLElement).getByText(/images a week/)).toHaveTextContent('~79 images a week')
    expect(container.querySelector('.models, .drawer, .tabs')).toBeNull() // the old one-at-a-time drawer and its Every plan includes block
  })

  it('switches to the Business Plan side', () => {
    const { container } = render(<PricingExplorer />)
    fireEvent.click(screen.getByRole('button', { name: 'Business Plan' }))
    expect(container.querySelector('#mission-control')).not.toHaveAttribute('hidden')
    expect(container.querySelector('#studio')).toHaveAttribute('hidden')
    expect(screen.getByRole('link', { name: 'Start your free week' })).toHaveAttribute('href', '/contact')
    expect(screen.getByRole('link', { name: 'View demo' })).toHaveAttribute('href', '/mission-control/demo')
    expect(container.querySelector('.mcband-title')).toHaveTextContent('Mission Control')
  })

  it('names every model maker for the logos', () => {
    render(<PricingExplorer />)
    for (const alt of ['ByteDance Seed', 'Kling', 'MiniMax', 'OpenAI']) expect(screen.getAllByAltText(alt).length).toBeGreaterThan(0)
  })
})

describe('footer', () => {
  it('adds Pricing to Company only when the page is on', () => {
    const company = (on: boolean) => footerColumns(on).find((c) => c.heading === 'Company')!.links.map((l) => l.href)
    expect(company(true)).toEqual(['/about-us', '/showcase', '/contact', '/ads', '/mcp', '/developers', '/pricing'])
    expect(company(false)).toEqual(['/about-us', '/showcase', '/contact', '/ads', '/mcp', '/developers'])
  })
})

describe('landing footer', () => {
  it('links to Pricing only when told the page is on', () => {
    const { unmount } = render(<Landing showPricing />)
    expect(screen.getAllByRole('link', { name: 'Pricing' }).some((a) => a.getAttribute('href') === '/pricing')).toBe(true)
    unmount()
    render(<Landing />)
    expect(screen.queryAllByRole('link', { name: 'Pricing' }).filter((a) => a.getAttribute('href') === '/pricing')).toHaveLength(0)
  })

  it('ENG-2298: links to Developers, like the content pages', () => {
    render(<Landing />)
    expect(screen.getByRole('link', { name: 'Developers' })).toHaveAttribute('href', '/developers')
  })
})
