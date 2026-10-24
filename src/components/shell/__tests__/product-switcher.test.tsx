/**
 * ENG-1486 — the Creator Suite / Mission Control switcher (Fish, 22 Oct, option B) and what each
 * product mode does to the sidebar's list.
 */
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Sidebar } from '../sidebar'

let pathname = '/mission-control'
vi.mock('next/navigation', () => ({ usePathname: () => pathname }))

const WEEK = { plan: 'creator' as const, weeklyLimitCents: 375, usedCents: 150, resetsAt: null, extraCents: 0, isStaff: true }

function renderSidebar(props: Partial<React.ComponentProps<typeof Sidebar>> = {}) {
  return render(
    <TooltipProvider>
      <Sidebar usage={WEEK} isStaff open onToggle={() => {}} {...props} />
    </TooltipProvider>,
  )
}

describe('product switcher (ENG-1486)', () => {
  it('without a product the static workspace row and every staff item stay as they were', () => {
    renderSidebar()
    expect(screen.getByText('Personal workspace')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Switch product/ })).toBeNull()
    expect(screen.getByRole('link', { name: 'Mission Control' })).toBeInTheDocument()
  })

  it('mission-control mode: the switcher says where you are and no creator item is listed', () => {
    renderSidebar({
      product: 'mission-control',
      productSubtitle: '5 clients',
      renderExtra: () => <a href="/mission-control/studio">Studio</a>,
    })
    expect(screen.getByRole('button', { name: 'Switch product, now Mission Control' })).toHaveTextContent('5 clients')
    expect(screen.queryByRole('link', { name: 'Home' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Create' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Library' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Studio' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'A47 Media, Home' })).toHaveAttribute('href', '/mission-control')
  })

  it('creator mode: the creator items stay and the Mission Control item is gone (the switcher covers it)', () => {
    pathname = '/dashboard'
    renderSidebar({ product: 'creator', productSubtitle: 'Personal workspace' })
    expect(screen.getByRole('button', { name: 'Switch product, now Creator Suite' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Home' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Library' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Mission Control' })).toBeNull()
  })

  it('the menu lists both products with the current one checked', async () => {
    renderSidebar({ product: 'creator' })
    await userEvent.click(screen.getByRole('button', { name: 'Switch product, now Creator Suite' }))
    const creator = await screen.findByRole('menuitem', { name: /Creator Suite/ })
    const mc = screen.getByRole('menuitem', { name: /Mission Control/ })
    expect(creator).toHaveAttribute('href', '/dashboard')
    expect(creator).toHaveAttribute('aria-current', 'true')
    expect(mc).toHaveAttribute('href', '/mission-control')
    expect(mc).not.toHaveAttribute('aria-current')
  })
})
