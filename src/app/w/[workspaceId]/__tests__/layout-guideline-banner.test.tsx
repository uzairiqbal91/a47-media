/**
 * ENG-316 U3 — the workspace layout's half of the staff-only banner (R2 · KD4 · AE1, AE5).
 *
 * The rule itself is unit-tested in `src/lib/brand/__tests__/guideline-approval-banner.test.ts`.
 * What is pinned HERE is the input that rule is given, because that is the part with a documented
 * way to be wrong: the layout's pre-existing `is_staff` call runs only when the owner-bound
 * workspace query comes back empty, i.e. only for staff opening someone ELSE's workspace. Staff
 * frequently own the workspaces they created — the `New York Times` shell is one — and those
 * viewers take the owner fast path. A banner keyed on that fallback signal would be invisible to
 * exactly the operators it exists for, while every test of the rule stayed green.
 *
 * So both tests below give the layout an OWNER: one staff, one not.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'

const resolveBannerMock = vi.fn(async (_args: { isStaff: boolean }) => true)
const rpcCalls: Array<{ fn: string; args: unknown }> = []
let isStaffAnswer = true

vi.mock('next/navigation', () => ({ redirect: vi.fn(), notFound: vi.fn() }))
vi.mock('sonner', () => ({ Toaster: () => <div /> }))
vi.mock('@/components/workspace/WorkspaceSidebar', () => ({ WorkspaceSidebar: () => <div /> }))
vi.mock('@/components/mission-control/MissionControlHeader', () => ({ MissionControlHeader: () => <div /> }))
vi.mock('@/components/workspace/WorkspaceTabs', () => ({ WorkspaceTabs: () => <div /> }))
vi.mock('@/components/workspace/ChatPanelWrapper', () => ({ ChatPanelWrapper: () => <div /> }))
vi.mock('@/components/workspace/WorkspaceProvider', () => ({
  WorkspaceProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))
vi.mock('@/components/credits/CreditBalanceProvider', () => ({
  CreditBalanceProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))
vi.mock('@/components/credits/CreditBalanceErrorBoundary', () => ({
  CreditBalanceErrorBoundary: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}))
vi.mock('@/lib/workspace/init-credits', () => ({ getCreditsWithAutoInit: async () => 30 }))
vi.mock('@/lib/clients/staff-client-list', () => ({ listStaffClientWorkspaces: async () => [] }))
vi.mock('@/lib/brand/guideline-approval-banner', () => ({
  resolveGuidelineNeverApprovedBanner: (args: { isStaff: boolean }) => resolveBannerMock(args),
}))

const WS = 'ws-1'
const USER = 'user-1'

/** Owner fast path: the RLS-bound workspace query RETURNS the row, so the cross-staff fallback —
 *  and the `is_staff` call that used to live inside it — never runs. */
function makeSupabase() {
  function from() {
    const b: Record<string, unknown> = {}
    const chain = () => b
    b.select = chain
    b.eq = chain
    b.is = chain
    b.maybeSingle = async () => ({
      data: { id: WS, name: 'New York Times', onboarding_status: 'onboarded', workspace_content_stats: null },
    })
    return b
  }
  return {
    auth: { getUser: async () => ({ data: { user: { id: USER } } }) },
    from,
    rpc: async (fn: string, args: unknown) => {
      rpcCalls.push({ fn, args })
      return { data: isStaffAnswer, error: null }
    },
  }
}

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => makeSupabase(),
  createServiceClient: async () => ({}),
}))

import WorkspaceLayout from '../layout'

async function renderLayout() {
  const element = await WorkspaceLayout({
    children: <div data-testid="tab-content" />,
    params: Promise.resolve({ workspaceId: WS }),
  })
  render(element)
}

beforeEach(() => {
  rpcCalls.length = 0
  resolveBannerMock.mockClear()
  resolveBannerMock.mockResolvedValue(true)
  isStaffAnswer = true
})

describe('workspace layout — never-approved guideline banner (U3)', () => {
  it('asks is_staff for an OWNER too, and banners a staff owner (AE1)', async () => {
    await renderLayout()

    // The fallback never ran (the owner query returned a row), so this call can only be the
    // unconditional one added for the banner.
    expect(rpcCalls).toEqual([{ fn: 'is_staff', args: { uid: USER } }])
    expect(resolveBannerMock).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: WS, isStaff: true }),
    )
    expect(screen.getByText('Editorial guideline not approved')).toBeInTheDocument()
  })

  it('tells the rule the truth about a non-staff owner, and renders nothing (AE5)', async () => {
    isStaffAnswer = false
    resolveBannerMock.mockResolvedValue(false)

    await renderLayout()

    expect(resolveBannerMock).toHaveBeenCalledWith(expect.objectContaining({ isStaff: false }))
    expect(screen.queryByText('Editorial guideline not approved')).not.toBeInTheDocument()
  })
})
