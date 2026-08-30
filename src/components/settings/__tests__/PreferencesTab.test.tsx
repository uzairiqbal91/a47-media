import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { User } from '@supabase/supabase-js'

const { upsert, update, eq } = vi.hoisted(() => ({ upsert: vi.fn(), update: vi.fn(), eq: vi.fn() }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ from: (table: string) => table === 'user_preferences' ? ({ upsert }) : ({ update }) }) }))

import { PreferencesTab } from '../PreferencesTab'

beforeEach(() => {
  vi.clearAllMocks()
  upsert.mockResolvedValue({ error: null })
  update.mockReturnValue({ eq })
  eq.mockResolvedValue({ error: null })
})

describe('PreferencesTab', () => {
  it('keeps notification controls and reports successful persistence', async () => {
    const userEventInstance = userEvent.setup()
    render(<PreferencesTab user={{ id: 'publisher-1' } as User} preferences={null} publisher={null} lenses={[]} formats={[]} />)
    await userEventInstance.click(screen.getByRole('switch', { name: 'Email notifications' }))
    await waitFor(() => expect(upsert).toHaveBeenCalled(), { timeout: 1200 })
    expect(screen.getByRole('status')).toHaveTextContent('Preferences saved')
  })

  it('reports a preference write failure without hiding the controls', async () => {
    upsert.mockResolvedValue({ error: new Error('Save refused') })
    const userEventInstance = userEvent.setup()
    render(<PreferencesTab user={{ id: 'publisher-1' } as User} preferences={null} publisher={null} lenses={[]} formats={[]} />)
    await userEventInstance.click(screen.getByRole('switch', { name: 'Content alerts' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to save preferences')
    expect(screen.getByRole('switch', { name: 'Content alerts' })).toBeInTheDocument()
  })
})
