/**
 * Tests for `/dashboard/clients/page.tsx` (U8).
 *
 * Server Component testing is awkward — most of the underlying logic
 * (`listClientWorkspaces`, `is_staff` SQL helper) is exhaustively covered in
 * `__tests__/lib/clients/client-crud.test.ts` and
 * `__tests__/lib/auth/is-staff.test.ts`. Here we assert the three guard rails
 * the page itself owns:
 *
 *   1. No authenticated user → redirect to `/auth/login`
 *   2. Authenticated but not staff → redirect to `/dashboard`
 *   3. Staff → renders the table
 *
 * Everything else is `it.todo` — adding more coverage means standing up a full
 * Next.js Server Component harness, which the unit tier shouldn't take on.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))

vi.mock('@/lib/clients/client-crud', () => ({
  listClientWorkspaces: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  redirect: vi.fn((path: string) => {
    // Mirror Next's behavior: redirect() throws to abort rendering. Tests
    // catch the thrown error and inspect the path it was called with.
    throw new Error(`__REDIRECT__:${path}`)
  }),
}))

// Avoid pulling the real component into the JSDOM tree — we only care about
// the gate behavior, not the rendered markup.
vi.mock('@/components/clients/ClientsIndexTable', () => ({
  ClientsIndexTable: () => null,
}))

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { listClientWorkspaces } from '@/lib/clients/client-crud'
import { redirect } from 'next/navigation'
import ClientsPage from '@/app/dashboard/clients/page'

const getUser = vi.fn()
const fromPublishersSingle = vi.fn()

const fromBuilder = {
  select: () => fromBuilder,
  eq: () => fromBuilder,
  single: () => fromPublishersSingle(),
}

const supabaseAuthClient = {
  auth: { getUser },
  from: () => fromBuilder,
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(createClient).mockResolvedValue(supabaseAuthClient as never)
  vi.mocked(createServiceClient).mockResolvedValue({} as never)
  vi.mocked(listClientWorkspaces).mockResolvedValue([])
})

describe('/dashboard/clients page (U8)', () => {
  it('redirects to /auth/login when there is no authenticated user', async () => {
    getUser.mockResolvedValue({ data: { user: null } })

    await expect(ClientsPage()).rejects.toThrow('__REDIRECT__:/auth/login')
    expect(redirect).toHaveBeenCalledWith('/auth/login')
    expect(listClientWorkspaces).not.toHaveBeenCalled()
  })

  it('redirects to /dashboard when the user is authenticated but not staff', async () => {
    getUser.mockResolvedValue({
      data: { user: { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' } },
    })
    fromPublishersSingle.mockResolvedValue({ data: { is_staff: false }, error: null })

    await expect(ClientsPage()).rejects.toThrow('__REDIRECT__:/dashboard')
    expect(redirect).toHaveBeenCalledWith('/dashboard')
    expect(listClientWorkspaces).not.toHaveBeenCalled()
  })

  it('redirects to /dashboard when publisher row is missing entirely', async () => {
    getUser.mockResolvedValue({
      data: { user: { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' } },
    })
    fromPublishersSingle.mockResolvedValue({ data: null, error: null })

    await expect(ClientsPage()).rejects.toThrow('__REDIRECT__:/dashboard')
    expect(redirect).toHaveBeenCalledWith('/dashboard')
    expect(listClientWorkspaces).not.toHaveBeenCalled()
  })

  it('renders for a staff user (no redirect, helper called once)', async () => {
    getUser.mockResolvedValue({
      data: { user: { id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' } },
    })
    fromPublishersSingle.mockResolvedValue({ data: { is_staff: true }, error: null })

    const element = await ClientsPage()
    expect(element).toBeTruthy()
    expect(redirect).not.toHaveBeenCalled()
    expect(listClientWorkspaces).toHaveBeenCalledOnce()
  })

  it.todo('renders the empty-state card when no clients are returned')
  it.todo('passes clients through to the table in the order received from the helper')
  it.todo('surfaces a helpful error when the service client fails to list')
})
