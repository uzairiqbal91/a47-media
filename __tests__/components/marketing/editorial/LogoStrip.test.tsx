import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { LogoStrip } from '@/components/marketing/editorial/LogoStrip'
import { AgentMark } from '@/components/marketing/editorial/AgentMark'
import { NAMED_PARTNERS } from '@/components/marketing/editorial/constants'

describe('LogoStrip (U11)', () => {
  beforeEach(() => cleanup())

  it('renders a monochrome logo image for every named partner', () => {
    render(<LogoStrip partners={NAMED_PARTNERS} />)
    expect(screen.getByAltText('Myco')).toHaveAttribute('src', '/marketing/logos/myco.png')
    expect(screen.getByAltText('Daman')).toHaveAttribute('src', '/marketing/logos/daman-markets.png')
    expect(screen.getByAltText('MENA Fintech')).toHaveAttribute('src', '/marketing/logos/mena-fintech.png')
    // Timebeam now ships a (recolored) logo too — image, not a wordmark fallback
    expect(screen.getByAltText('Timebeam')).toHaveAttribute('src', '/marketing/logos/timebeam.svg')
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
