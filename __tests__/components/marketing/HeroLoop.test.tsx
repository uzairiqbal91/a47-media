import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { HeroLoop } from '@/components/marketing/HeroLoop'

// HeroLoop reveals the looping <video> only for motion-OK, non-data-saver users
// (after mount); under reduced motion it stays on the static poster image.
function mockReducedMotion(reduced: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: query.includes('prefers-reduced-motion') ? reduced : false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}

describe('HeroLoop', () => {
  beforeEach(() => {
    cleanup()
    mockReducedMotion(false)
  })
  afterEach(() => mockReducedMotion(false))

  it('reveals the looping video for motion-OK users after mount', () => {
    mockReducedMotion(false)
    const { container } = render(<HeroLoop />)
    const video = container.querySelector('video')
    expect(video).not.toBeNull()
    expect(video?.getAttribute('src')).toMatch(/hero-loop\.mp4$/)
  })

  it('falls back to the static poster (no video) under reduced motion', () => {
    mockReducedMotion(true)
    const { container } = render(<HeroLoop />)
    expect(container.querySelector('video')).toBeNull()
    const img = container.querySelector('img')
    expect(img?.getAttribute('src')).toMatch(/hero-poster\.jpg$/)
  })

  it('is decorative — the wrapper is aria-hidden', () => {
    const { container } = render(<HeroLoop />)
    expect(container.querySelector('[aria-hidden="true"]')).not.toBeNull()
  })
})
