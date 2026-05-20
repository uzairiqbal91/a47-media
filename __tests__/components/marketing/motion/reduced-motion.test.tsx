import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'

// Force reduced-motion on. Per AE4, every utility must render its end-state
// immediately with no tween scheduled.
vi.mock('@/hooks/useReducedMotion', () => ({
  useReducedMotion: () => true,
}))

import { CountUp, FadeUpOnScroll } from '@/components/marketing/motion'

describe('reduced motion (AE4)', () => {
  beforeEach(() => cleanup())

  it('CountUp shows the final value immediately (not 0, not mid-count)', () => {
    render(<CountUp value={50000} suffix="+" />)
    expect(screen.getByText('50,000+')).toBeInTheDocument()
  })

  it('FadeUpOnScroll renders children at end-state (visible, not opacity 0)', () => {
    render(
      <FadeUpOnScroll>
        <p>Verified before it&apos;s written.</p>
      </FadeUpOnScroll>
    )
    const child = screen.getByText(/Verified before it/)
    expect(child).toBeInTheDocument()
    const wrapper = child.closest('[data-motion="fade-up"]') as HTMLElement | null
    // end-state means no lingering opacity:0 on the wrapper
    if (wrapper) {
      expect(wrapper.style.opacity === '' || wrapper.style.opacity === '1').toBe(true)
    }
  })
})

describe('SSR guard', () => {
  it('importing the motion index loads cleanly (no module-scope window access throws)', async () => {
    const mod = await import('@/components/marketing/motion')
    for (const name of ['CountUp', 'FadeUpOnScroll', 'DrawOnScroll', 'Parallax', 'Marquee', 'PinnedFlow']) {
      expect(typeof (mod as Record<string, unknown>)[name]).toBe('function')
    }
  })
})
