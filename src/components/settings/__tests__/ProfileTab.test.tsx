import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { User } from '@supabase/supabase-js'

const { update, eq } = vi.hoisted(() => ({ update: vi.fn(), eq: vi.fn() }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ from: () => ({ update }) }) }))

import { ProfileTab } from '../ProfileTab'

const user = { id: 'publisher-1', email: 'creator@example.com' } as unknown as User
const publisher = { id: 'publisher-1', name: 'Initial name', bio: 'Initial bio', phone: '+601234', timezone: 'Asia/Kuala_Lumpur', avatar_url: null, avatar_color_index: 0, interests: ['Technology'] } as any

beforeEach(() => {
  vi.clearAllMocks()
  update.mockReturnValue({ eq })
  eq.mockResolvedValue({ error: null })
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ avatar_url: 'https://example.test/avatar.png' }) }))
})

describe('ProfileTab', () => {
  it('keeps profile write fields, timezone selection, and success feedback in the flattened form', async () => {
    const userEventInstance = userEvent.setup()
    render(<ProfileTab user={user} publisher={publisher} />)
    await userEventInstance.clear(screen.getByLabelText('Display name'))
    await userEventInstance.type(screen.getByLabelText('Display name'), 'Updated name')
    await userEventInstance.click(screen.getByLabelText('Timezone'))
    await userEventInstance.type(screen.getByLabelText('Timezone'), 'Singapore')
    await userEventInstance.click(screen.getByRole('option', { name: 'Asia/Singapore' }))
    await userEventInstance.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(update).toHaveBeenCalledWith(expect.objectContaining({ name: 'Updated name', bio: 'Initial bio', phone: '+601234', timezone: 'Asia/Singapore', interests: ['Technology'] })))
    expect(await screen.findByRole('alert')).toHaveTextContent('Profile updated successfully')
  })

  it('visibly changes the semantic avatar preview and persists the selected colour index', async () => {
    const userEventInstance = userEvent.setup()
    render(<ProfileTab user={user} publisher={publisher} />)
    const preview = screen.getByTestId('avatar-preview')
    expect(preview).toHaveAttribute('data-avatar-color-index', '0')
    await userEventInstance.click(screen.getByRole('button', { name: 'Change default avatar colour' }))
    expect(preview).toHaveAttribute('data-avatar-color-index', '1')
    expect(preview.className).toContain('bg-editorial-teal')
    await userEventInstance.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(update).toHaveBeenCalledWith(expect.objectContaining({ avatar_color_index: 1 })))
  })

  it('shows profile save and avatar upload failures as feedback', async () => {
    const userEventInstance = userEvent.setup()
    eq.mockResolvedValueOnce({ error: new Error('Profile unavailable') })
    const fetchMock = vi.mocked(fetch)
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'Photo rejected' }) } as Response)
    render(<ProfileTab user={user} publisher={publisher} />)
    await userEventInstance.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to update profile')
    const file = new File(['avatar'], 'avatar.png', { type: 'image/png' })
    await userEventInstance.upload(screen.getByLabelText('Upload profile photo'), file)
    expect(await screen.findByRole('alert')).toHaveTextContent('Photo rejected')
  })

  it('retains avatar upload and remove controls with clear error feedback', async () => {
    const userEventInstance = userEvent.setup()
    const fetchMock = vi.mocked(fetch)
    render(<ProfileTab user={user} publisher={{ ...publisher, avatar_url: 'https://example.test/old.png' }} />)
    expect(screen.getByRole('button', { name: 'Remove photo' })).toBeInTheDocument()
    await userEventInstance.click(screen.getByRole('button', { name: 'Remove photo' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/settings/avatar', { method: 'DELETE' }))
    expect(screen.queryByRole('button', { name: 'Remove photo' })).not.toBeInTheDocument()
    const file = new File(['avatar'], 'avatar.png', { type: 'image/png' })
    await userEventInstance.upload(screen.getByLabelText('Upload profile photo'), file)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/settings/avatar', expect.objectContaining({ method: 'POST' })))
  })
})
