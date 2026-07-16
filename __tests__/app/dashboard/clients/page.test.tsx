/**
 * Tests for `/dashboard/clients/page.tsx` — RETIRED into Mission Control (O6).
 *
 * The staff-only CRM index moved into the Mission Control roster (O4). This page is now a
 * redirect for bookmarked URLs, but it KEEPS the auth/staff guards it always owned: signed-out →
 * /auth/login, non-staff → /dashboard, staff → /mission-control.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }))
vi.mock('next/navigation', () => ({
  redirect: vi.fn((path: string) => {
    throw new Error(`__REDIRECT__:${path}`)
  }),
}))

import { createClient } from '@/lib/supabase/server'
import { redirect } from 'next/navigation'
import ClientsPage from '@/app/dashboard/clients/page'

const getUser = vi.fn()
const publisherSingle = vi.fn()

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(createClient).mockResolvedValue({
    auth: { getUser },
    from: () => ({ select: () => ({ eq: () => ({ single: publisherSingle }) }) }),
  } as never)
})

describe('/dashboard/clients page (RETIRED — O6)', () => {
  it('redirects a signed-out visitor to /auth/login', async () => {
    getUser.mockResolvedValue({ data: { user: null } })
    await expect(ClientsPage()).rejects.toThrow('__REDIRECT__:/auth/login')
    expect(redirect).toHaveBeenCalledWith('/auth/login')
  })

  it('redirects a non-staff visitor to /dashboard (not onto the staff Add-Client surface)', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
    publisherSingle.mockResolvedValue({ data: { is_staff: false }, error: null })
    await expect(ClientsPage()).rejects.toThrow('__REDIRECT__:/dashboard')
    expect(redirect).toHaveBeenCalledWith('/dashboard')
  })

  it('redirects a staff visitor to Mission Control', async () => {
    getUser.mockResolvedValue({ data: { user: { id: 'u1' } } })
    publisherSingle.mockResolvedValue({ data: { is_staff: true }, error: null })
    await expect(ClientsPage()).rejects.toThrow('__REDIRECT__:/mission-control')
    expect(redirect).toHaveBeenCalledWith('/mission-control')
  })
})
