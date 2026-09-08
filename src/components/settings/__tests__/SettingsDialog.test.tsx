import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { User } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SettingsDialog } from '../SettingsDialog'

const back = vi.fn()
const replace = vi.fn()

vi.mock('next/navigation', () => ({
  useRouter: () => ({ back, replace }),
  useSearchParams: () => new URLSearchParams(),
}))

vi.mock('../SettingsForm', () => ({
  SettingsForm: () => <div>Settings form</div>,
}))

const user = {
  id: '4ae1cba8-3b99-4cca-a8b6-11de2e2026ad',
  email: 'creator@example.com',
  identities: [],
} as unknown as User

describe('SettingsDialog', () => {
  beforeEach(() => {
    back.mockClear()
    replace.mockClear()
  })

  it('presents an accessible, inset mobile modal with safe-area clearance', () => {
    render(<SettingsDialog user={user} publisher={null} hasPassword={false} closeMode="dashboard" />)

    const dialog = screen.getByRole('dialog', { name: 'Settings' })
    expect(dialog).toHaveClass('left-1/2', 'top-1/2', 'w-[calc(100%-1.5rem)]', 'max-w-lg')
    expect(dialog).toHaveClass('h-[min(44rem,calc(100dvh-2rem))]', 'rounded-2xl')
    expect(dialog).not.toHaveClass('inset-0', 'min-h-dvh')
    expect(dialog).toHaveClass('theme-creator')
    expect(screen.getByRole('button', { name: 'Close' })).toHaveClass(
      'h-11',
      'w-11',
      'top-[max(0.5rem,var(--safe-top))]'
    )
  })

  it('uses the dashboard destination for Escape and the shared Close control', async () => {
    const userEventApi = userEvent.setup()
    render(<SettingsDialog user={user} publisher={null} hasPassword={false} closeMode="dashboard" />)

    await userEventApi.keyboard('{Escape}')
    expect(replace).toHaveBeenCalledWith('/dashboard')

    replace.mockClear()
    await userEventApi.click(screen.getByRole('button', { name: 'Close' }))
    expect(replace).toHaveBeenCalledWith('/dashboard')
  })

  it('returns through browser history when the intercepted route is closed', async () => {
    const userEventApi = userEvent.setup()
    const opener = document.createElement('button')
    const explicitOpener = document.createElement('button')
    explicitOpener.dataset.settingsReturnFocus = ''
    document.body.append(opener)
    document.body.append(explicitOpener)
    opener.focus()
    const { unmount } = render(<SettingsDialog user={user} publisher={null} hasPassword={false} closeMode="back" />)

    await userEventApi.click(screen.getByRole('button', { name: 'Close' }))
    expect(back).toHaveBeenCalledOnce()
    expect(replace).not.toHaveBeenCalled()
    unmount()
    await waitFor(() => expect(explicitOpener).toHaveFocus())
    expect(explicitOpener).not.toHaveAttribute('data-settings-return-focus')
  })
})
