/**
 * ENG-1186: a47media.com lists only the landing and its four kept pages, and the content
 * pages' footer links only to pages that exist (no "#" placeholders, no hidden B2B pages).
 */
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import sitemap from '@/app/sitemap'
import { SiteFooter } from '@/components/site/SiteFooter'

describe('sitemap', () => {
  it('lists exactly the landing, About us, Showcase, Contact, Video ads for e-commerce, A47 for Claude and ChatGPT, Developers, Privacy, Terms and Pricing', () => {
    expect(sitemap().map((e) => e.url)).toEqual([
      'https://a47media.com/',
      'https://a47media.com/about-us',
      'https://a47media.com/showcase',
      'https://a47media.com/contact',
      'https://a47media.com/ads', // ENG-1811: the ad-testing studio's lead page
      'https://a47media.com/mcp', // ENG-2143: A47 inside Claude and ChatGPT
      'https://a47media.com/developers', // ENG-2298: the MCP server for developers and agents
      'https://a47media.com/privacy-policy',
      'https://a47media.com/terms-of-service',
      'https://a47media.com/pricing',
    ])
  })
})

describe('SiteFooter', () => {
  it('links only to real pages', () => {
    render(<SiteFooter />)
    // The social icons are the landing's "coming soon" placeholders (data-soon): they toast, not navigate.
    const hrefs = screen.getAllByRole('link').filter((a) => !a.hasAttribute('data-soon')).map((a) => a.getAttribute('href'))
    expect(hrefs.length).toBeGreaterThan(0)
    for (const href of hrefs) {
      expect(href).not.toBe('#')
      expect(href).not.toMatch(/^\/(for-business|how-it-works|solutions|customers|investors)/)
    }
    expect(screen.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy-policy')
    expect(screen.getByRole('link', { name: 'Contact' })).toHaveAttribute('href', '/contact')
    expect(screen.getByRole('link', { name: 'Showcase' })).toHaveAttribute('href', '/showcase')
    expect(screen.getByRole('link', { name: 'Video ads for e-commerce' })).toHaveAttribute('href', '/ads')
    expect(screen.getByRole('link', { name: 'A47 for Claude and ChatGPT' })).toHaveAttribute('href', '/mcp')
    expect(screen.getByRole('link', { name: 'Developers' })).toHaveAttribute('href', '/developers')
  })

  it('grounds on the landing clip, silent and not loaded on render', () => {
    const { container } = render(<SiteFooter />)
    const video = container.querySelector('.foot-media video') as HTMLVideoElement
    expect(video).not.toBeNull()
    expect(video.muted).toBe(true)
    expect(video.loop).toBe(true)
    expect(video.playsInline).toBe(true)
    expect(video).toHaveAttribute('poster', '/landing/footer.jpg')
    expect(video).toHaveAttribute('data-src', '/landing/footer.mp4')
    expect(video).toHaveAttribute('preload', 'none')
    expect(video).not.toHaveAttribute('src')
  })

  it('matches the landing footer: social icons with LinkedIn, no newsletter', () => {
    const { container } = render(<SiteFooter />)
    expect(screen.getByRole('link', { name: 'A47 on Instagram' })).toHaveAttribute('data-soon', 'Instagram')
    expect(screen.getByRole('link', { name: 'A47 on TikTok' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'A47 on X' })).toBeInTheDocument()
    const linkedin = screen.getByRole('link', { name: 'A47 Media on LinkedIn (opens in a new tab)' })
    expect(linkedin).toHaveAttribute('href', 'https://www.linkedin.com/company/a47media')
    expect(linkedin).toHaveAttribute('target', '_blank')
    expect(linkedin).toHaveAttribute('rel', 'noopener noreferrer')
    expect(linkedin).not.toHaveAttribute('data-soon')
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Subscribe' })).not.toBeInTheDocument()
    expect(container.querySelector('.foot-base')).toBeInTheDocument()
  })
})
