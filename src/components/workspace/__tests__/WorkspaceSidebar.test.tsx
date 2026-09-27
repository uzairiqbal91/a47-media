import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { WorkspaceSidebar } from '../WorkspaceSidebar'

let pathname = '/mission-control'
vi.mock('next/navigation', () => ({ usePathname: () => pathname }))

const WORKSPACES = [
  { id: 'ws-1', name: 'Acme Bank', slug: 'acme', status: 'active' as const, pendingReviewCount: 3 },
  { id: 'ws-2', name: 'Zed Telecom', slug: 'zed', status: 'idle' as const },
]

describe('WorkspaceSidebar — collapsible desktop rail', () => {
  beforeEach(() => {
    pathname = '/mission-control'
    window.localStorage.clear()
  })

  it('collapses to an icon rail and remembers the preference', async () => {
    render(<WorkspaceSidebar workspaces={WORKSPACES} />)

    await userEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))

    expect(screen.getByRole('complementary')).toHaveAttribute('data-collapsed', 'true')
    expect(screen.getByRole('complementary')).toHaveClass('w-20')
    expect(screen.getByRole('complementary')).not.toHaveClass('w-[260px]')
    expect(window.localStorage.getItem('a47-workspace-sidebar-collapsed')).toBe('true')
    expect(window.localStorage.getItem('a47-dashboard-sidebar-collapsed')).toBeNull()
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument()

    expect(screen.queryByText('Media Workbench')).not.toBeInTheDocument()
    expect(screen.queryByText('Home')).not.toBeInTheDocument()
    expect(screen.queryByText('Mission Control')).not.toBeInTheDocument()
    expect(screen.queryByText('Clients')).not.toBeInTheDocument()
    expect(screen.queryByText('Acme Bank')).not.toBeInTheDocument()
    expect(screen.queryByText('Add Client')).not.toBeInTheDocument()
    expect(screen.queryByText('Settings')).not.toBeInTheDocument()
    expect(screen.queryByText('Help Center')).not.toBeInTheDocument()

    expect(screen.getByRole('link', { name: 'Home' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Mission Control' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Acme Bank' })).toHaveTextContent('AB')
    expect(screen.getByRole('link', { name: 'Zed Telecom' })).toHaveTextContent('ZT')
    expect(screen.getByRole('link', { name: 'Add Client' })).toBeInTheDocument()
    expect(screen.getByRole('separator', { name: 'Clients' })).toBeInTheDocument()
  })

  it('restores a collapsed preference after mounting', async () => {
    window.localStorage.setItem('a47-workspace-sidebar-collapsed', 'true')

    render(<WorkspaceSidebar workspaces={WORKSPACES} />)

    await waitFor(() => {
      expect(screen.getByRole('complementary')).toHaveAttribute('data-collapsed', 'true')
    })
    expect(screen.getByRole('complementary')).toHaveClass('w-20')
    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeInTheDocument()
  })

  it('keeps the expanded rail at 260px without a min-width that would fight collapse', () => {
    const { container } = render(<WorkspaceSidebar workspaces={WORKSPACES} />)
    const aside = screen.getByRole('complementary')

    expect(aside).toHaveClass('w-[260px]')
    expect(aside).not.toHaveClass('w-20')
    expect(aside.className).not.toMatch(/min-w-\[260px\]/)
    expect(container.innerHTML).not.toContain('min-w-[260px]')
  })

  it('overlays a pending-review count on the initials circle when collapsed', async () => {
    render(<WorkspaceSidebar workspaces={WORKSPACES} />)

    await userEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))

    const acme = screen.getByRole('link', { name: 'Acme Bank' })
    expect(acme).toHaveTextContent('3')
    expect(acme.querySelector('.ml-auto')).toBeNull()
    expect(screen.getByRole('link', { name: 'Zed Telecom' })).not.toHaveTextContent('3')
  })

  it('marks the active client while collapsed', async () => {
    pathname = '/w/ws-1/config'
    render(<WorkspaceSidebar workspaces={WORKSPACES} />)

    await userEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))

    expect(screen.getByRole('link', { name: 'Acme Bank' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: 'Zed Telecom' })).not.toHaveAttribute('aria-current')
  })

  it('does not read the dashboard sidebar storage key', async () => {
    // Under Node 25 `window.localStorage` is the plain-object stub from vitest.setup.ts, which
    // owns its methods, so a spy on `Storage.prototype` never sees the call. Spy on the owner.
    const storage = window.localStorage
    const getItem = vi.spyOn(Object.hasOwn(storage, 'getItem') ? storage : Storage.prototype, 'getItem')
    storage.setItem('a47-dashboard-sidebar-collapsed', 'true')

    try {
      render(<WorkspaceSidebar workspaces={WORKSPACES} />)

      await waitFor(() => {
        expect(getItem).toHaveBeenCalledWith('a47-workspace-sidebar-collapsed')
      })
      expect(getItem).not.toHaveBeenCalledWith('a47-dashboard-sidebar-collapsed')
      expect(screen.getByRole('complementary')).toHaveAttribute('data-collapsed', 'false')
    } finally {
      getItem.mockRestore()
    }
  })
})
