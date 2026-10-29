import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ClientsNav } from '../ClientsNav'

let pathname = '/w/w1/library'
vi.mock('next/navigation', () => ({ usePathname: () => pathname }))

const clients = [
  { id: 'w1', name: 'Pandan Lane', pendingReviewCount: 3 },
  { id: 'w2', name: 'Orum', pendingReviewCount: 0 },
]

function renderNav(props: Partial<React.ComponentProps<typeof ClientsNav>> = {}) {
  return render(
    <TooltipProvider>
      <ClientsNav open clients={clients} studioNewCount={2} {...props} />
    </TooltipProvider>,
  )
}

describe('ClientsNav (ENG-1486)', () => {
  it('lists Dashboard, Studio, every client and Add client for staff, with the active client marked', () => {
    renderNav()
    // Dashboard is the way back to the launchpad from inside a client (Fish, 28 Oct).
    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/mission-control')
    expect(screen.getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('link', { name: 'Studio' })).toHaveAttribute('href', '/mission-control/studio')
    expect(screen.getByRole('link', { name: 'Pandan Lane' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Orum' })).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('link', { name: 'Add client' })).toHaveAttribute('href', '/mission-control?action=create')
  })

  it('shows the pending and Studio counts as badges, and no badge at zero', () => {
    renderNav()
    expect(screen.getByLabelText('3 awaiting review')).toHaveTextContent('3')
    expect(screen.getByLabelText('2 new in Studio')).toHaveTextContent('2')
    expect(screen.queryByLabelText('0 awaiting review')).toBeNull()
  })

  it('marks Dashboard current on the launchpad and its staff pages, not in Studio', () => {
    for (const path of ['/mission-control', '/mission-control/costs']) {
      pathname = path
      const { unmount } = renderNav()
      expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page')
      unmount()
    }
    pathname = '/mission-control/studio'
    renderNav()
    expect(screen.getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current')
    pathname = '/w/w1/library'
  })

  it('hides Studio and Add client for external users, and keeps Dashboard', () => {
    renderNav({ isExternal: true })
    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/mission-control')
    expect(screen.queryByRole('link', { name: 'Studio' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Add client' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Pandan Lane' })).toBeInTheDocument()
  })

  it('renders closed with the names as tooltips (no crash without labels)', () => {
    pathname = '/mission-control'
    renderNav({ open: false })
    expect(screen.getByRole('link', { name: 'Pandan Lane' })).not.toHaveAttribute('aria-current')
    expect(screen.getByRole('list', { name: 'Clients' }).querySelectorAll('li')).toHaveLength(2)
  })
})
