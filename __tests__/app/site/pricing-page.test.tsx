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
  it('is on in dev, off in production builds, and the env var wins', () => {
    expect(isPricingPageEnabled({ NODE_ENV: 'development' })).toBe(true)
    expect(isPricingPageEnabled({ NODE_ENV: 'production' })).toBe(false)
    expect(isPricingPageEnabled({ NODE_ENV: 'production', PRICING_PAGE_ENABLED: 'true' })).toBe(true)
    expect(isPricingPageEnabled({ NODE_ENV: 'development', PRICING_PAGE_ENABLED: 'false' })).toBe(false)
  })
})

describe('pricing copy', () => {
  it('has the five plans at the brief’s prices, matching the About page', () => {
    expect(content.PLANS.map((p) => [p.name, p.price])).toEqual([
      ['Free', 0], ['Creator', 19], ['Editor', 49], ['Producer', 99], ['Publisher', 300],
    ])
    const aboutCost = ABOUT_FAQ.find((f) => f.q === 'How much does A47 Media cost?')!.a
    for (const p of content.PLANS.filter((x) => x.price > 0)) expect(aboutCost).toContain(`$${p.price} (${p.name})`)
    expect(content.PLANS.find((p) => p.highlight)?.name).toBe('Producer')
  })

  it('uses no em or en dashes', () => {
    expect(JSON.stringify(content)).not.toMatch(/[–—]/)
  })
})

describe('PricingExplorer', () => {
  it('puts every plan and both sides in the HTML, Creator Suite first', () => {
    const { container } = render(<PricingExplorer />)
    for (const p of content.PLANS) {
      expect(container.querySelector(`#plan-${p.name.toLowerCase()}`)).not.toBeNull()
    }
    expect(container.textContent).toContain(content.MISSION_CONTROL.priceLine)
    expect(screen.getByRole('button', { name: 'Creator Suite' })).toHaveAttribute('aria-pressed', 'true')
    expect(container.querySelector('#mission-control')).toHaveAttribute('hidden')
    expect(container.querySelector('#studio')).not.toHaveAttribute('hidden')
  })

  it('switches to Business and between plans', () => {
    const { container } = render(<PricingExplorer />)
    expect(container.querySelector('#plan-producer')).not.toHaveAttribute('hidden')
    fireEvent.click(screen.getByRole('button', { name: /^Editor/ }))
    expect(container.querySelector('#plan-editor')).not.toHaveAttribute('hidden')
    expect(container.querySelector('#plan-producer')).toHaveAttribute('hidden')
    expect(within(container.querySelector('#plan-editor') as HTMLElement).getByRole('link', { name: 'Choose Editor' })).toHaveAttribute('href', '/auth/sign-up')

    fireEvent.click(screen.getByRole('button', { name: 'Business' }))
    expect(container.querySelector('#mission-control')).not.toHaveAttribute('hidden')
    expect(container.querySelector('#studio')).toHaveAttribute('hidden')
    expect(screen.getByRole('link', { name: 'Get your first week, done for you' })).toHaveAttribute('href', '/contact')
  })

  it('names every model maker for the logos', () => {
    render(<PricingExplorer />)
    for (const alt of ['ByteDance Seed', 'Kling', 'MiniMax', 'OpenAI']) expect(screen.getAllByAltText(alt).length).toBeGreaterThan(0)
  })
})

describe('footer', () => {
  it('adds Pricing to Company only when the page is on', () => {
    const company = (on: boolean) => footerColumns(on).find((c) => c.heading === 'Company')!.links.map((l) => l.href)
    expect(company(true)).toEqual(['/about-us', '/contact', '/pricing'])
    expect(company(false)).toEqual(['/about-us', '/contact'])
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
})
