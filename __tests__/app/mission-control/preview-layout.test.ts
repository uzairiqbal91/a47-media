import { beforeEach, describe, expect, it, vi } from 'vitest'
import { isValidElement, type ReactNode } from 'react'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))
vi.mock('next/navigation', () => ({
  redirect: vi.fn((path: string) => {
    throw new Error(`__REDIRECT__:${path}`)
  }),
}))

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { CreditBalanceSnapshotProvider } from '@/components/credits/CreditBalanceProvider'
import { DashboardNav } from '@/components/dashboard/DashboardNav'
import { DashboardHeader } from '@/components/dashboard/DashboardHeader'
import { MobileTabBar } from '@/components/dashboard/MobileTabBar'
import { MissionControlPreviewShell } from '@/components/mission-control/preview/MissionControlPreviewShell'

const user = {
  id: 'preview-user',
  email: 'creator@example.com',
  user_metadata: { full_name: 'Metadata Name', avatar_url: '/metadata-avatar.png' },
}
const getUser = vi.fn()
const credits = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn() }
const publishers = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn() }
const from = vi.fn((table: string) => {
  if (table === 'credits') return credits
  if (table === 'publishers') return publishers
  throw new Error(`Unexpected preview read: ${table}`)
})

function findProps(node: ReactNode, type: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const result = findProps(child, type)
      if (result) return result
    }
  }
  if (isValidElement<{ children?: ReactNode }>(node)) {
    if (node.type === type) return node.props
    return findProps(node.props.children, type)
  }
}

async function renderLayout() {
  const { default: PreviewLayout } = await import('@/app/mission-control/preview/layout')
  return PreviewLayout({ children: 'preview content' })
}

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user }, error: null })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser }, from } as never)
  credits.maybeSingle.mockResolvedValue({ data: { balance: 37 }, error: null })
  publishers.maybeSingle.mockResolvedValue({
    data: { display_name: 'Publisher Name', name: 'Publisher', avatar_url: '/publisher.png', is_staff: true },
    error: null,
  })
})

describe('Mission Control preview layout', () => {
  it('hands route children to the landing-or-product boundary', async () => {
    const layout = await renderLayout()

    expect(findProps(layout, MissionControlPreviewShell)).toMatchObject({ children: 'preview content', initialStartedAt: expect.any(String) })
  })

  it('preserves the preview destination at login before reading account data', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: null })

    await expect(renderLayout()).rejects.toThrow('__REDIRECT__:/auth/login?next=%2Fmission-control%2Fpreview')
    expect(from).not.toHaveBeenCalled()
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it('reads the signed-in account and supplies shared creator chrome', async () => {
    const layout = await renderLayout()

    expect(credits.eq).toHaveBeenCalledWith('publisher_id', 'preview-user')
    expect(publishers.eq).toHaveBeenCalledWith('id', 'preview-user')
    expect(findProps(layout, CreditBalanceSnapshotProvider)).toMatchObject({ balance: 37 })
    for (const component of [DashboardNav, DashboardHeader]) {
      expect(findProps(layout, component)).toMatchObject({
        user, publisherName: 'Publisher Name', avatarUrl: '/publisher.png', isStaff: true,
      })
    }
    expect(findProps(layout, MobileTabBar)).toMatchObject({ isStaff: true })
    expect(createServiceClient).not.toHaveBeenCalled()
  })

  it.each([
    ['missing rows', null],
    ['unreadable rows', { code: 'PGRST116', message: 'No rows returned' }],
  ])('uses null credits and metadata for %s without provisioning records', async (_name, error) => {
    credits.maybeSingle.mockResolvedValue({ data: null, error })
    publishers.maybeSingle.mockResolvedValue({ data: null, error })

    const layout = await renderLayout()

    expect(findProps(layout, CreditBalanceSnapshotProvider)).toMatchObject({ balance: null })
    expect(findProps(layout, DashboardHeader)).toMatchObject({
      publisherName: 'Metadata Name', avatarUrl: '/metadata-avatar.png', isStaff: false,
    })
    expect(createServiceClient).not.toHaveBeenCalled()
  })
})
