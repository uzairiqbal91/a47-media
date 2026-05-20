import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { LiveNewsroom } from '@/components/marketing/LiveNewsroom'
import { A47_NEWS_URL } from '@/components/marketing/editorial/constants'

function setDesktop(isDesktop: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: isDesktop && query.includes('1024'),
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}

describe('LiveNewsroom', () => {
  beforeEach(() => cleanup())

  it('renders the static visit fallback (no iframe) below 1024px', () => {
    setDesktop(false)
    render(<LiveNewsroom />)
    expect(document.querySelector('iframe')).toBeNull()
    expect(
      screen.getByRole('link', { name: /Visit the live A47 News newsroom/i })
    ).toHaveAttribute('href', A47_NEWS_URL)
  })

  it('renders the lazy sandboxed iframe wrapped in an external anchor at >=1024px', () => {
    setDesktop(true)
    render(<LiveNewsroom />)
    const iframe = document.querySelector('iframe')
    expect(iframe).not.toBeNull()
    expect(iframe).toHaveAttribute('src', A47_NEWS_URL)
    expect(iframe).toHaveAttribute('loading', 'lazy')
    expect(iframe).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin')
    expect(
      screen.getByRole('link', { name: /Open the live A47 News newsroom/i })
    ).toBeInTheDocument()
  })

  it('allows a47news.ai in the CSP frame-src', () => {
    const cfg = readFileSync(resolve(process.cwd(), 'next.config.js'), 'utf8')
    const frameSrc = cfg.split('\n').find((line) => line.includes('frame-src')) ?? ''
    expect(frameSrc).toContain('https://a47news.ai')
  })
})
