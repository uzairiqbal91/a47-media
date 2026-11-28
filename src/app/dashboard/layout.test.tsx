import { AuthError } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const USER_ID = '11111111-1111-4111-8111-111111111111'

let publisher: Record<string, unknown> | null
let rejectAuthenticatedReadAfterRepair = false
let publisherReadCount = 0
let profileGate: Promise<void> | null = null

function publisherQuery() {
  const builder = {
    select: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    single: vi.fn(async () => {
      if (profileGate) await profileGate
      publisherReadCount += 1
      if (rejectAuthenticatedReadAfterRepair && publisherReadCount > 1) {
        return { data: null, error: { code: '42501', message: 'permission denied' } }
      }
      return publisher
      ? { data: publisher, error: null }
      : { data: null, error: { code: 'PGRST116', message: 'The result contains 0 rows' } }
    }),
  }
  return builder
}

function creditsQuery() {
  const builder = {
    select: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    single: vi.fn(async () => ({ data: { balance: 100 }, error: null })),
  }
  return builder
}

vi.mock('@/lib/supabase/server', () => {
  const createClient = vi.fn(async () => ({
    auth: {
      getUser: vi.fn(async () => ({
        data: {
          user: {
            id: USER_ID,
            email: 'creator@example.com',
            user_metadata: { full_name: 'Creator Name' },
          },
        },
      })),
    },
    from: vi.fn((table: string) => table === 'publishers' ? publisherQuery() : creditsQuery()),
  }))
  return {
    createClient,
    getRequestUser: vi.fn(async () => (await createClient()).auth.getUser()),
    createServiceClient: vi.fn(async () => ({
      from: vi.fn(() => {
        const builder = {
          upsert: vi.fn(async (values: Record<string, unknown>) => {
            publisher = {
              ...values,
              full_platform_access: false,
              is_staff: false,
              creator_onboarding_completed_at: null,
              avatar_url: null,
              name: null,
              updated_at: null,
            }
            return { error: null }
          }),
          select: vi.fn(() => builder),
          eq: vi.fn(() => builder),
          single: vi.fn(async () => ({ data: publisher, error: null })),
        }
        return builder
      }),
    })),
  }
})

vi.mock('next/navigation', () => ({
  redirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`)
  }),
}))

vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/server', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/server')>()), after: vi.fn() }))
vi.mock('@/lib/workspace/mc-capabilities', () => ({
  getMcCapabilities: vi.fn(async () => ({ kind: 'none', workspaceIds: [] })),
}))
vi.mock('@/components/shell/AppToaster', () => ({ AppToaster: () => null }))
vi.mock('@/components/dashboard/DashboardNav', () => ({ DashboardNav: () => null }))
vi.mock('@/components/dashboard/MobileTabBar', () => ({ MobileTabBar: () => null }))
vi.mock('@/components/dashboard/DashboardHeader', () => ({ DashboardHeader: () => null }))
vi.mock('@/components/dashboard/DashboardRouteGuard', () => ({ DashboardRouteGuard: () => null }))
vi.mock('@/components/credits/CreditBalanceProvider', () => ({
  CreditBalanceProvider: ({ children }: { children: React.ReactNode }) => children,
}))
vi.mock('@/components/credits/CreditBalanceErrorBoundary', () => ({
  CreditBalanceErrorBoundary: ({ children }: { children: React.ReactNode }) => children,
}))

import DashboardLayout from './layout'
import { createServiceClient, getRequestUser } from '@/lib/supabase/server'
import { getMcCapabilities } from '@/lib/workspace/mc-capabilities'

describe('DashboardLayout publisher recovery', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    publisher = null
    rejectAuthenticatedReadAfterRepair = false
    publisherReadCount = 0
    profileGate = null
  })

  it('redirects an unauthenticated request before any service-role work', async () => {
    vi.mocked(getRequestUser).mockResolvedValueOnce({ data: { user: null }, error: new AuthError('unauthenticated') })
    await expect(DashboardLayout({ children: <div />, modal: <div /> }))
      .rejects.toThrow('NEXT_REDIRECT:/auth/login')
    expect(createServiceClient).not.toHaveBeenCalled()
    expect(publisherReadCount).toBe(0)
  })

  it('recreates a missing publisher profile before sending the creator through onboarding', async () => {
    await expect(DashboardLayout({ children: <div />, modal: <div /> }))
      .rejects.toThrow('NEXT_REDIRECT:/onboarding')

    expect(publisher).toMatchObject({
      id: USER_ID,
      display_name: 'Creator Name',
      creator_onboarding_completed_at: null,
    })
  })

  it('uses the service-role read after recovery when the authenticated reread is denied', async () => {
    rejectAuthenticatedReadAfterRepair = true

    await expect(DashboardLayout({ children: <div />, modal: <div /> }))
      .rejects.toThrow('NEXT_REDIRECT:/onboarding')
  })

  it('starts the capability lookup while the profile read is still running', async () => {
    publisher = {
      id: USER_ID,
      full_platform_access: false,
      is_staff: false,
      creator_onboarding_completed_at: '2026-11-01T00:00:00Z',
      avatar_url: null,
      name: null,
      display_name: 'Creator Name',
      updated_at: null,
    }
    let releaseProfile!: () => void
    profileGate = new Promise((resolve) => { releaseProfile = resolve })
    const rendering = DashboardLayout({ children: <div />, modal: <div /> })
    await vi.waitFor(() => expect(getMcCapabilities).toHaveBeenCalledTimes(1))
    expect(publisherReadCount).toBe(0)
    releaseProfile()
    await expect(rendering).resolves.toBeTruthy()
    expect(getMcCapabilities).toHaveBeenCalledWith(expect.anything(), USER_ID, expect.objectContaining({ id: USER_ID }))
  })

  it('still sends a creator to onboarding when the capability lookup fails', async () => {
    vi.mocked(getMcCapabilities).mockRejectedValueOnce(new Error('lookup down'))
    await expect(DashboardLayout({ children: <div />, modal: <div /> }))
      .rejects.toThrow('NEXT_REDIRECT:/onboarding')
  })

  it('still fails the page for an onboarded user when the capability lookup fails', async () => {
    publisher = {
      id: USER_ID,
      full_platform_access: false,
      is_staff: false,
      creator_onboarding_completed_at: '2026-11-01T00:00:00Z',
      avatar_url: null,
      name: null,
      display_name: 'Creator Name',
      updated_at: null,
    }
    vi.mocked(getMcCapabilities).mockRejectedValueOnce(new Error('lookup down'))
    await expect(DashboardLayout({ children: <div />, modal: <div /> })).rejects.toThrow('lookup down')
  })
})
