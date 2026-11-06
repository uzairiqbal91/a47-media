import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}))
vi.mock('@/components/clients/AddClientDialog', () => ({ AddClientDialog: () => null }))

import { ClientTileGrid } from '@/components/mission-control/launchpad/ClientTileGrid'

describe('launchpad "Spending" link (ENG-1242)', () => {
  it('shows next to "Vendor costs" for Andre and Ken', () => {
    render(<ClientTileGrid clients={[]} showSpending />)
    expect(screen.getByRole('link', { name: 'Spending' })).toHaveAttribute('href', '/mission-control/spend')
    expect(screen.getByRole('link', { name: 'Vendor costs' })).toBeInTheDocument()
  })

  it('has no Ad library button: it moved to the sidebar, under Studio (ENG-1883)', () => {
    render(<ClientTileGrid clients={[]} />)
    expect(screen.queryByRole('link', { name: 'Ad library' })).toBeNull()
  })

  it('never renders for other staff', () => {
    render(<ClientTileGrid clients={[]} />)
    expect(screen.queryByRole('link', { name: 'Spending' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Vendor costs' })).toBeInTheDocument()
  })

  it('never renders for an external login, even if flagged', () => {
    render(<ClientTileGrid clients={[]} isExternal showSpending />)
    expect(screen.queryByRole('link', { name: 'Spending' })).toBeNull()
  })
})
