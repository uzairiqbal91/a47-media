import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { User } from '@supabase/supabase-js'
import type { Publisher } from '@/types/database'

const { update, eq } = vi.hoisted(() => ({ update: vi.fn(), eq: vi.fn() }))
const refresh = vi.fn()
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ from: () => ({ update }) }) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

import { ProfileTab } from '../ProfileTab'

const user = { id: 'publisher-1', email: 'creator@example.com' } as unknown as User
const publisher = {
  id: 'publisher-1',
  publisher_id: 'publisher-1',
  name: 'Initial name',
  display_name: null,
  bio: 'Initial bio',
  phone: '+601234',
  timezone: 'Asia/Kuala_Lumpur',
  avatar_url: null,
  avatar_color_index: 0,
  default_lens_id: null,
  default_format: null,
  interests: ['Technology'],
  full_platform_access: false,
  is_staff: false,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
} satisfies Publisher

beforeEach(() => {
  vi.clearAllMocks()
  update.mockReturnValue({ eq })
  eq.mockResolvedValue({ error: null })
  vi.stubGlobal('fetch', vi.fn())
})

describe('ProfileTab', () => {
  it('shows an initials avatar preview and an accessible photo upload control', () => {
    render(<ProfileTab user={user} publisher={publisher} />)

    expect(screen.getByLabelText('Display name').closest('section')).toHaveClass(
      'rounded-xl',
      'border',
      'bg-card',
    )
    expect(screen.getByLabelText('Display name')).toHaveValue('Initial name')
    expect(screen.getByLabelText('Email')).toBeDisabled()
    expect(screen.getByLabelText('Email')).toHaveValue('creator@example.com')
    expect(screen.getByLabelText('Bio')).toHaveValue('Initial bio')

    expect(screen.queryByLabelText('Timezone')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Phone number')).not.toBeInTheDocument()
    expect(screen.getByTestId('avatar-preview')).toHaveTextContent('IN')
    expect(screen.getByTestId('profile-photo-input')).toHaveAttribute('accept', 'image/png,image/jpeg,image/webp')
    expect(screen.getByTestId('profile-photo-input')).toHaveAttribute('tabindex', '-1')
    expect(screen.getByRole('button', { name: 'Upload photo' })).toBeInTheDocument()
    expect(screen.queryByText('Interests')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Change default avatar colour' })).not.toBeInTheDocument()
  })

  it('previews and uploads a selected profile photo', async () => {
    const userEventInstance = userEvent.setup()
    const fetchMock = vi.mocked(fetch)
    let completeUpload!: (response: Response) => void
    fetchMock.mockReturnValueOnce(new Promise(resolve => { completeUpload = resolve }))
    render(<ProfileTab user={user} publisher={publisher} />)

    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:avatar-preview')
    const file = new File(['avatar'], 'avatar.png', { type: 'image/png' })
    await userEventInstance.upload(screen.getByTestId('profile-photo-input'), file)

    expect(screen.getByTestId('avatar-preview')).toHaveAttribute('data-avatar-url', 'blob:avatar-preview')
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/settings/avatar', expect.objectContaining({ method: 'POST', body: expect.any(FormData) })))
    completeUpload(new Response(JSON.stringify({ avatar_url: 'https://cdn.example/updated-avatar.png' }), { status: 200 }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Profile photo updated successfully')
    expect(screen.getByTestId('avatar-preview')).toHaveAttribute('data-avatar-url', expect.stringMatching(/^https:\/\/cdn\.example\/updated-avatar\.png\?v=\d+$/))
    expect(screen.getByRole('button', { name: 'Change photo' })).toBeInTheDocument()
    expect(refresh).toHaveBeenCalledOnce()
  })

  it('saves only the edited name, bio, and updated timestamp for the authenticated publisher', async () => {
    const userEventInstance = userEvent.setup()
    render(<ProfileTab user={user} publisher={publisher} />)

    await userEventInstance.clear(screen.getByLabelText('Display name'))
    await userEventInstance.type(screen.getByLabelText('Display name'), 'Updated name')
    await userEventInstance.clear(screen.getByLabelText('Bio'))
    await userEventInstance.type(screen.getByLabelText('Bio'), 'Updated bio')
    await userEventInstance.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(update).toHaveBeenCalledWith({
      name: 'Updated name',
      bio: 'Updated bio',
      updated_at: expect.any(String),
    }))
    expect(update).toHaveBeenCalledTimes(1)
    expect(eq).toHaveBeenCalledWith('id', user.id)
    expect(refresh).toHaveBeenCalledOnce()
  })

  it('shows profile save success and failure feedback', async () => {
    const userEventInstance = userEvent.setup()
    render(<ProfileTab user={user} publisher={publisher} />)

    await userEventInstance.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Profile updated successfully')

    eq.mockResolvedValueOnce({ error: new Error('Profile unavailable') })
    await userEventInstance.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to update profile')
  })
})
