/**
 * ENG-1186: a47media.com lists only the landing and its four kept pages, and the content
 * pages' footer links only to pages that exist (no "#" placeholders, no hidden B2B pages).
 */
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import sitemap from '@/app/sitemap'
import { SiteFooter } from '@/components/site/SiteFooter'

describe('sitemap', () => {
  it('lists exactly the landing, About us, Contact, Privacy and Terms', () => {
    expect(sitemap().map((e) => e.url)).toEqual([
      'https://a47media.com/',
      'https://a47media.com/about-us',
      'https://a47media.com/contact',
      'https://a47media.com/privacy-policy',
      'https://a47media.com/terms-of-service',
    ])
  })
})

describe('SiteFooter', () => {
  it('links only to real pages', () => {
    render(<SiteFooter />)
    const hrefs = screen.getAllByRole('link').map((a) => a.getAttribute('href'))
    expect(hrefs.length).toBeGreaterThan(0)
    for (const href of hrefs) {
      expect(href).not.toBe('#')
      expect(href).not.toMatch(/^\/(for-business|how-it-works|solutions|customers|investors)/)
    }
    expect(screen.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy-policy')
    expect(screen.getByRole('link', { name: 'Contact' })).toHaveAttribute('href', '/contact')
  })
})
