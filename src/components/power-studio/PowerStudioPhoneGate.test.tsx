import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import { PowerStudioPhoneGate } from './PowerStudioPhoneGate'
import { setPhone } from '@/components/workspace/__tests__/fixtures/viewport'

vi.mock('next/navigation', () => ({
  usePathname: () => '/dashboard/power-studio/abc',
}))

const canvasMounted = vi.fn()
function CanvasSurface() {
  canvasMounted()
  return <div data-testid="power-studio-surface">canvas</div>
}

beforeEach(() => {
  vi.clearAllMocks()
  setPhone(true)
})
afterEach(() => setPhone(false))

describe('PowerStudioPhoneGate (ENG-902 / Option A)', () => {
  it('shows the hand-off on a phone and does not mount the canvas', () => {
    render(
      <PowerStudioPhoneGate>
        <CanvasSurface />
      </PowerStudioPhoneGate>,
    )
    expect(screen.getByText('Power Studio needs a bigger screen')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Make a video on this phone' })).toHaveAttribute(
      'href',
      '/dashboard/ai-videos',
    )
    expect(screen.getByRole('button', { name: /copy link/i })).toBeInTheDocument()
    expect(screen.queryByTestId('power-studio-surface')).toBeNull()
    expect(canvasMounted).not.toHaveBeenCalled()
  })

  it('renders the canvas on desktop', () => {
    setPhone(false)
    render(
      <PowerStudioPhoneGate>
        <CanvasSurface />
      </PowerStudioPhoneGate>,
    )
    expect(screen.getByTestId('power-studio-surface')).toBeInTheDocument()
    expect(screen.queryByText(/needs a bigger screen/i)).toBeNull()
  })
})
