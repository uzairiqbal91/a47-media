import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { LogoStrip } from '@/components/marketing/editorial/LogoStrip'
import { AgentMark } from '@/components/marketing/editorial/AgentMark'
import { NAMED_PARTNERS } from '@/components/marketing/editorial/constants'

describe('LogoStrip (U11)', () => {
  beforeEach(() => cleanup())

  it('renders SVG images for shipped logos and a wordmark for Timebeam', () => {
    render(<LogoStrip partners={NAMED_PARTNERS} />)
    // shipped SVGs render as images
    expect(screen.getByAltText('Myco')).toHaveAttribute('src', '/marketing/logos/myco.svg')
    expect(screen.getByAltText('Daman Markets')).toHaveAttribute('src', '/marketing/logos/daman-markets.svg')
    expect(screen.getByAltText('MENA Fintech')).toHaveAttribute('src', '/marketing/logos/mena-fintech.svg')
    // Timebeam has no SVG -> serif wordmark fallback, not an image
    expect(screen.queryByAltText('Timebeam')).toBeNull()
    expect(screen.getByText('Timebeam')).toBeInTheDocument()
  })
})

describe('AgentMark (U11)', () => {
  beforeEach(() => cleanup())

  it('shows the static mark and does not request the animation until hover', () => {
    render(<AgentMark slug="pulse" name="Pulse" />)
    const img = screen.getByAltText('Pulse agent mark')
    expect(img).toHaveAttribute('src', '/marketing/agentic-newstoom/pulse.png')
    // lazy: no video element before activation
    expect(document.querySelector('video')).toBeNull()

    fireEvent.mouseEnter(img.parentElement as HTMLElement)
    const video = document.querySelector('video')
    expect(video).not.toBeNull()
    expect(video).toHaveAttribute('src', '/marketing/agentic-newstoom/pulse-anim.mp4')
    expect(video).toHaveAttribute('preload', 'none')
  })
})
