/**
 * ENG-930 — Brand Setup is view-only for an allowlisted client. The tab already offered it;
 * the page used to 404 anyone who was not staff or the workspace owner.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ReactElement } from 'react'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
  isStaffActor: vi.fn(),
  loadBrandBook: vi.fn(),
  loadBrandSoundSummary: vi.fn(),
  loadVideoStyleNames: vi.fn(),
  deriveBrandSetupStatus: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND')
  },
  redirect: () => {
    throw new Error('REDIRECT')
  },
}))
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: mocks.resolveWorkspaceActor,
  isStaffActor: mocks.isStaffActor,
}))
vi.mock('@/lib/clients/brand-book', () => ({ loadBrandBook: mocks.loadBrandBook }))
vi.mock('@/lib/clients/brand-setup-summary', () => ({ loadBrandSoundSummary: mocks.loadBrandSoundSummary, loadVideoStyleNames: mocks.loadVideoStyleNames, brandStylesSummary: () => null }))
vi.mock('@/lib/clients/brand-setup-status', () => ({ deriveBrandSetupStatus: mocks.deriveBrandSetupStatus }))
vi.mock('@/lib/clients/publisher-display-name', () => ({ resolvePublisherDisplayName: vi.fn(async () => 'Client') }))
vi.mock('@/lib/clients/reonboarding-history', () => ({ loadUndoableReonboarding: vi.fn() }))
vi.mock('@/lib/clients/lens-review-open-findings', () => ({ lensReviewGateState: vi.fn() }))
vi.mock('@/components/workspace/brand/BrandSetupOverview', () => ({
  BrandSetupOverview: (props: { canEdit: boolean }) => props,
}))
vi.mock('@/components/workspace/brand/BrandScreen', () => ({ BrandScreen: () => null }))
vi.mock('@/components/workspace/DesktopOnly', () => ({ DesktopOnly: ({ children }: { children: unknown }) => children }))

import WorkspaceBrandPage from './page'

const WORKSPACE_ID = '04cc1ba2-822d-4435-91e5-c1bec04dcf87'
const EXTERNAL_ID = '33333333-3333-4333-8333-333333333333'
const props = {
  params: Promise.resolve({ workspaceId: WORKSPACE_ID }),
  searchParams: Promise.resolve({}),
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.createClient.mockResolvedValue({
    auth: { getUser: async () => ({ data: { user: { id: EXTERNAL_ID } } }) },
  })
  mocks.loadBrandBook.mockResolvedValue({ masterLens: null })
  mocks.loadBrandSoundSummary.mockResolvedValue(null)
  mocks.loadVideoStyleNames.mockResolvedValue(null)
  mocks.deriveBrandSetupStatus.mockReturnValue({})
  mocks.isStaffActor.mockResolvedValue(false)
})

describe('Brand Setup — allowlisted viewer', () => {
  it('opens the overview read-only for an allowlisted user', async () => {
    mocks.resolveWorkspaceActor.mockResolvedValue({
      ok: true,
      via: 'allowlist',
      workspace: {
        id: WORKSPACE_ID,
        name: 'Preview Smoke Test',
        created_by: 'someone-else',
        onboarding_status: 'onboarded',
      },
      client: {},
    })

    const page = await WorkspaceBrandPage(props) as ReactElement<{ canEdit: boolean }>

    expect(page.props.canEdit).toBe(false)
    expect(mocks.loadBrandBook).toHaveBeenCalled()
  })

  it('still 404s a user who is not allowlisted for this workspace', async () => {
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: false, reason: 'not_authorized' })

    await expect(WorkspaceBrandPage(props)).rejects.toThrow('NOT_FOUND')
    expect(mocks.loadBrandBook).not.toHaveBeenCalled()
  })
})
