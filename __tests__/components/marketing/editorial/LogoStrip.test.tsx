import { describe, it, expect, beforeEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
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

  it('renders the canonical static SVG mark for the agent, lazily loaded', () => {
    render(<AgentMark slug="pulse" name="Pulse" />)
    const img = screen.getByAltText('Pulse agent mark')
    expect(img).toHaveAttribute('src', '/marketing/agents/pulse.svg')
    expect(img).toHaveAttribute('loading', 'lazy')
    // The mark is now a static SVG — the old PNG + hover-video crossfade is gone.
    expect(document.querySelector('video')).toBeNull()
  })
})
