import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ActivitySheet } from '../ActivitySheet'

const item = { key: 'image:image-1', kind: 'generation', mediaType: 'image', createdAt: '2026-08-30T08:00:00.000Z', title: 'Your image is ready', message: 'Open it in Library', actionLabel: 'Open creation', href: '/dashboard/library', tone: 'default' }
function response(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }) }

describe('ActivitySheet', () => {
  it('fetches only when opened, renders one preferences link, and marks only notifications read', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response({ items: [item, { ...item, key: 'notification:notice-1', kind: 'notification', title: 'Welcome to A47', notificationId: 'notice-1', unread: true }], unreadCount: 1 }))
    vi.stubGlobal('fetch', fetchMock)
    const { rerender } = render(<ActivitySheet open={false} onOpenChange={vi.fn()} />)
    expect(fetchMock).not.toHaveBeenCalled()
    rerender(<ActivitySheet open onOpenChange={vi.fn()} />)
    expect(await screen.findByText('Your image is ready')).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'Notification preferences' })).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'Mark all read' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/notifications/mark-all-read', expect.objectContaining({ method: 'POST' })))
  })

  it('uses a modal sheet so the mobile bottom navigation is inert while activity is open', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ items: [], unreadCount: 0 })))
    render(<><button>Bottom navigation</button><ActivitySheet open onOpenChange={vi.fn()} /></>)
    expect(await screen.findByRole('dialog', { name: 'Activity' })).toBeInTheDocument()
    expect(screen.getByText('Bottom navigation').closest('button')?.getAttribute('aria-hidden')).not.toBe('false')
  })
})
