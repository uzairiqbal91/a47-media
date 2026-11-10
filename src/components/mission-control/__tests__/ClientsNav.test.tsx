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

  it('shows Ad library under Studio for staff, and marks it (not Dashboard) current on the ads pages (ENG-1883)', () => {
    pathname = '/mission-control'
    const first = renderNav({ isStaff: true })
    const links = screen.getAllByRole('link').map((link) => link.getAttribute('aria-label'))
    expect(links.indexOf('Ad library')).toBe(links.indexOf('Studio') + 1)
    expect(screen.getByRole('link', { name: 'Ad library' })).toHaveAttribute('href', '/mission-control/ads')
    expect(screen.getByRole('link', { name: 'Ad library' })).not.toHaveAttribute('aria-current')
    first.unmount()
    for (const path of ['/mission-control/ads', '/mission-control/ads/0f3c1a52-2b6e-4f1e-9a51-6f1f0c9b1d2a']) {
      pathname = path
      const { unmount } = renderNav({ isStaff: true })
      expect(screen.getByRole('link', { name: 'Ad library' })).toHaveAttribute('aria-current', 'page')
      expect(screen.getByRole('link', { name: 'Dashboard' })).not.toHaveAttribute('aria-current')
      unmount()
    }
    pathname = '/w/w1/library'
  })

  it('hides Ad library from non-staff and external logins (ENG-1883)', () => {
    const { unmount } = renderNav()
    expect(screen.queryByRole('link', { name: 'Ad library' })).toBeNull()
    unmount()
    renderNav({ isStaff: true, isExternal: true })
    expect(screen.queryByRole('link', { name: 'Ad library' })).toBeNull()
  })

  it('shows Ad review directly under Ad library for staff, current only on the review pages (ENG-1891)', () => {
    pathname = '/mission-control/ads'
    const first = renderNav({ isStaff: true })
    const links = screen.getAllByRole('link').map((link) => link.getAttribute('aria-label'))
    expect(links.indexOf('Ad review')).toBe(links.indexOf('Ad library') + 1)
    expect(screen.getByRole('link', { name: 'Ad review' })).toHaveAttribute('href', '/mission-control/ads/review')
    expect(screen.getByRole('link', { name: 'Ad review' })).not.toHaveAttribute('aria-current')
    first.unmount()
    for (const path of ['/mission-control/ads/review', '/mission-control/ads/review/0f3c1a52-2b6e-4f1e-9a51-6f1f0c9b1d2a']) {
      pathname = path
      const { unmount } = renderNav({ isStaff: true })
      expect(screen.getByRole('link', { name: 'Ad review' })).toHaveAttribute('aria-current', 'page')
      expect(screen.getByRole('link', { name: 'Ad library' })).not.toHaveAttribute('aria-current')
      unmount()
    }
    pathname = '/w/w1/library'
  })

  it('hides Ad review from non-staff and external logins (ENG-1891)', () => {
    const { unmount } = renderNav()
    expect(screen.queryByRole('link', { name: 'Ad review' })).toBeNull()
    unmount()
    renderNav({ isStaff: true, isExternal: true })
    expect(screen.queryByRole('link', { name: 'Ad review' })).toBeNull()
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
